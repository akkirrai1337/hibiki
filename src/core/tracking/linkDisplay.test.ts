import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type { Platform } from "../../platform/types";
import { createTrackingApi } from "../api/tracking";
import { trackerLinks } from "../db/schema";
import { readMetadata } from "../metadata";
import { installPlatform } from "../platform";
import { openDevice } from "../sync/syncDevices.testkit";
import { myAnimeListProvider } from "./providers/myanimelist";
import { readListCache } from "./listCache";
import { newSessionEpoch, saveSession } from "./session";

vi.mock("./hooks", () => ({ startRetryingPushes: vi.fn() }));
const api = createTrackingApi({ search: vi.fn(), getById: vi.fn() });
const user = (id: number) => ({ id, name: "test", avatarUrl: null });
const get = (find = false) => api.getLink("mal", "src", "title", find);
const media = { id: 1, malId: 1, title: "Bebop", names: ["Bebop"], year: 1998, episodes: 26, format: "TV", altTitle: null, coverUrl: null, description: null, url: "" };
const state = (progress: number) => ({ media, entry: { progress, status: "watching" as const, score: null, updatedAt: null } });
const emit = vi.fn();

beforeEach(async () => {
  const db = await openDevice();
  await db.insert(trackerLinks).values({ tracker: "mal", sourceId: "src", animeId: "title", remoteId: 1, linkedBy: "user", checkedAt: 1 }).run();
  installPlatform({ db: { get: () => db }, events: { emit }, paths: { userData: "." },
    files: { join: () => "mock", exists: async () => false, mkdir: vi.fn(), writeText: vi.fn(), remove: vi.fn() },
    secureStore: { isAvailable: () => true, encrypt: async () => "" },
  } as unknown as Platform);
  await saveSession("mal", { accessToken: "token", user: user(7) });
  emit.mockClear();
});
afterEach(() => { vi.restoreAllMocks(); vi.useRealTimers(); });

it("a cached 3 and a live 7 give 8 on +, including concurrent presses inside the lock", async () => {
  let remote = 3;
  const read = vi.spyOn(myAnimeListProvider, "entry").mockImplementation(async () => state(remote));
  const save = vi.spyOn(myAnimeListProvider, "save").mockImplementation(async (_, __, ___, change) => { remote = change.progress!; });
  await get();
  remote = 7;
  expect((await get())?.entry?.progress).toBe(3);
  expect(read).toHaveBeenCalledTimes(1);
  await Promise.all([1, 2].map(() => api.saveEntry("mal", 1, { progressDelta: 1, expectedUserId: 7 })));
  expect(save.mock.calls.map((call) => call[3])).toEqual([{ progress: 8 }, { progress: 9 }]);
  expect((await get())?.entry?.progress).toBe(9);
});

it("serves a stale snapshot during refresh and always rechecks an open dialog", async () => {
  vi.useFakeTimers();
  const read = vi.spyOn(myAnimeListProvider, "entry").mockResolvedValueOnce(state(3)).mockResolvedValue(state(7));
  await get();
  vi.advanceTimersByTime(15 * 60_000);
  expect((await get())?.entry?.progress).toBe(3);
  await vi.waitFor(() => expect(emit).toHaveBeenCalled());
  expect((await get())?.entry?.progress).toBe(7);
  await get(true);
  expect(read).toHaveBeenCalledTimes(3);
});

it("clears displayed entries on account replacement and rejects old delayed edits", async () => {
  vi.spyOn(myAnimeListProvider, "entry").mockResolvedValueOnce(state(3)).mockResolvedValue(state(9));
  await get();
  await saveSession("mal", { accessToken: "other", user: user(8) });
  expect(await readMetadata("link:mal", "1", "7")).toBeUndefined();
  expect((await get())?.entry?.progress).toBe(9);
  await expect(api.saveEntry("mal", 1, { progressDelta: 1, expectedUserId: 7 })).rejects.toThrow("account changed");
  await api.signOut("mal");
  expect(await readMetadata("link:mal", "1", "8")).toBeUndefined();
});

it("never writes a delta after a failed read or removal on the service", async () => {
  const save = vi.spyOn(myAnimeListProvider, "save");
  vi.spyOn(myAnimeListProvider, "entry").mockRejectedValueOnce(new Error("offline")).mockResolvedValue({ media, entry: null });
  await expect(api.saveEntry("mal", 1, { progressDelta: 1 })).rejects.toThrow("offline");
  await expect(api.saveEntry("mal", 1, { progressDelta: 1 })).rejects.toThrow("no longer");
  expect(save).not.toHaveBeenCalled();
});

it("discards a list response after switching accounts, even with the old request in flight", async () => {
  let release!: () => void;
  const pending = new Promise<void>(resolve => { release = resolve; });
  const library = vi.spyOn(myAnimeListProvider, "library")
    .mockImplementationOnce(async () => { await pending; return [state(3)]; })
    .mockResolvedValue([state(8)]);
  const first = api.list("mal");
  await vi.waitFor(() => expect(library).toHaveBeenCalledTimes(1));
  newSessionEpoch("mal");
  await saveSession("mal", { accessToken: "other", user: user(8) });
  expect((await api.list("mal"))[0].progress).toBe(8);
  release();
  expect(await first).toEqual([]);
  expect(await readListCache("mal", 7)).toBeNull();
  expect((await api.list("mal"))[0].progress).toBe(8);
  expect(library).toHaveBeenCalledTimes(2);
});
