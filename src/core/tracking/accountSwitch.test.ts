// Work on a tracker that outlives what it was begun for: the account signs out or another signs in, or
// the title is unlinked, while the service is still answering. Over a real migrated database.
import { beforeEach, expect, it, vi } from "vitest";
import type { LibraryCategory } from "@shared/types";
import type { Platform } from "../../platform/types";
import { library, trackerLinks } from "../db/schema";
import { getPlatform, installPlatform } from "../platform";
import { openDevice } from "../sync/syncDevices.testkit";
import { onLibraryChanged, startRetryingPushes } from "./hooks";
import { applyImport, prepareTrackerImport } from "./import";
import { linkedMediaId, setLink } from "./liveSync";
import { signOut } from "./oauth";
import { resetPendingForTests, takeDue, type PendingPush } from "./pendingSync";
import type { TrackerService } from "./provider";
import { loadSession, newSessionEpoch, saveSession } from "./session";

const fake = vi.hoisted(() => ({
  id: "anilist", name: "Test tracker", configured: () => true, entry: vi.fn(), save: vi.fn(), toggleFavourite: vi.fn(), library: vi.fn(),
  retry: undefined as undefined | ((item: PendingPush) => void),
}));
vi.mock("./providers/anilist", () => ({ aniListService: fake }));
vi.mock("./providers/myanimelist", () => ({ myAnimeListProvider: { id: "mal", configured: () => false } }));
vi.mock("./providers/shikimori", () => ({ shikimoriProvider: { id: "shikimori", configured: () => false } }));
vi.mock("./pendingSync", async (original) => ({ ...(await original<object>()), startPendingRetries: (retry: (item: PendingPush) => void) => { fake.retry = retry; } }));
vi.mock("../logger", () => ({ logger: { debug: vi.fn(), info: vi.fn(), warn: vi.fn(), error: vi.fn() } }));

const service = fake as unknown as TrackerService;
const files = new Map<string, string>();
const LATER = 24 * 3_600_000;
const remote = (favourite = false) => ({ media: { id: 42, episodes: 12 }, entry: { status: "planned", progress: 0 }, favourite });

const signIn = async (id: number) => {
  newSessionEpoch("anilist");
  await saveSession("anilist", { accessToken: `token-${id}`, user: { id, name: "qa", avatarUrl: null } } as never);
};
const switchTo = async (id: number) => { await signOut("anilist", service); await signIn(id); };
const change = (previous: LibraryCategory = "planned") => onLibraryChanged({ sourceId: "s", animeId: "a", anime: null, previous, category: "watching" });
const settle = () => new Promise((resolve) => setTimeout(resolve, 35));
const due = () => takeDue(Date.now() + LATER);

beforeEach(async () => {
  const db = await openDevice();
  files.clear();
  installPlatform({
    db: { get: () => db }, events: { emit: vi.fn() }, paths: { userData: "qa" }, secureStore: { isAvailable: async () => false },
    files: {
      join: (...parts: string[]) => parts.join("/"), mkdir: async () => undefined, exists: async (path: string) => files.has(path),
      writeText: async (path: string, text: string) => void files.set(path, text), readText: async (path: string) => files.get(path), remove: async (path: string) => void files.delete(path),
    },
  } as unknown as Platform);
  resetPendingForTests();
  fake.save.mockReset().mockResolvedValue(undefined);
  fake.toggleFavourite.mockReset().mockResolvedValue(undefined);
  fake.entry.mockReset().mockResolvedValue(remote());
  await db.insert(library).values({ sourceId: "s", animeId: "a", category: "watching", addedAt: 1, animeJson: "{}" }).run();
  await db.insert(trackerLinks).values({ tracker: "anilist", sourceId: "s", animeId: "a", remoteId: 42, remoteTitle: "Test", linkedBy: "user", checkedAt: 1 }).run();
  await signIn(7);
  startRetryingPushes();
});

it("control: a change goes to the account", async () => {
  change();
  await settle();
  expect(fake.save).toHaveBeenCalledExactlyOnceWith("token-7", 7, 42, { status: "watching" });
  expect(await due()).toEqual([]);
});

it("a push that failed waits for the account it was made under", async () => {
  fake.entry.mockRejectedValueOnce(new Error("offline"));
  change();
  await settle();
  await switchTo(8);
  expect(await due()).toEqual([]);
  await switchTo(7);
  const [item] = await due();
  fake.retry!(item);
  await settle();
  expect(fake.save).toHaveBeenCalledExactlyOnceWith("token-7", 7, 42, { status: "watching" });
});

it("a retry handed out just before another account signed in is not sent to it", async () => {
  fake.entry.mockRejectedValueOnce(new Error("offline"));
  change();
  await settle();
  const [item] = await due();
  await switchTo(8);
  fake.retry!(item);
  await settle();
  expect(fake.save).not.toHaveBeenCalled();
});

it("a push begun under one account writes nothing once another has signed in, and is kept", async () => {
  fake.entry.mockImplementationOnce(async () => { await switchTo(8); return remote(); });
  change();
  await settle();
  expect(fake.save).not.toHaveBeenCalled();
  await switchTo(7);
  expect(await due()).toMatchObject([{ userId: 7, category: "watching" }]);
});

it("a retry still takes the title out of favourites", async () => {
  fake.entry.mockRejectedValueOnce(new Error("offline")).mockResolvedValue(remote(true));
  change("favorite");
  await settle();
  const [item] = await due();
  fake.retry!(item);
  await settle();
  expect(fake.toggleFavourite).toHaveBeenCalledOnce();
  expect(fake.save).toHaveBeenCalledOnce();
  expect(await due()).toEqual([]);
});

it("a title unlinked while the service answers is not written", async () => {
  fake.entry.mockImplementationOnce(async () => { await setLink(service, "s", "a", null); return remote(); });
  change();
  await settle();
  expect(fake.save).not.toHaveBeenCalled();
  expect(await linkedMediaId("anilist", "s", "a")).toBeNull();
});

it("a list that arrives after another account signed in changes nothing", async () => {
  fake.library.mockImplementationOnce(async () => {
    await switchTo(8);
    return [{ media: { id: 42, malId: null, title: "Test", names: ["Test"], year: 2001, format: "TV" }, entry: { status: "completed", progress: 12 } }];
  });
  await expect(prepareTrackerImport(service, {} as never, "s", () => undefined)).rejects.toThrow("account changed");
  expect((await getPlatform().db.get().select().from(library).get())?.category).toBe("watching");
});

it("remembers when something was last sent, for that sign-in only", async () => {
  expect((await loadSession("anilist")).lastSentAt).toBeUndefined();
  change();
  await settle();
  expect((await loadSession("anilist")).lastSentAt).toEqual(expect.any(Number));
  await switchTo(8);
  expect((await loadSession("anilist")).lastSentAt).toBeUndefined();
});

it("an import worked out for one account is not carried out under another", async () => {
  fake.library.mockResolvedValueOnce([{ media: { id: 42, malId: null, title: "Test", names: ["Test"], year: 2001, format: "TV" }, entry: { status: "completed", progress: 12 } }]);
  const prepared = await prepareTrackerImport(service, {} as never, "s", () => undefined);
  await switchTo(8);
  await expect(applyImport(prepared)).rejects.toThrow("account changed");
  expect((await getPlatform().db.get().select().from(library).get())?.category).toBe("watching");
});
