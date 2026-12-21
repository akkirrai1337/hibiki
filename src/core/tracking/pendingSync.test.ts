import { beforeEach, describe, expect, it, vi } from "vitest";
import type { Platform } from "../../platform/types";
import { installPlatform } from "../platform";
import { pendingStatus, pushDone, pushFailed, resetPendingForTests, takeDue } from "./pendingSync";

const account = vi.hoisted(() => ({ id: 7 as number | null }));
vi.mock("./session", () => ({ loadSession: async () => (account.id === null ? {} : { accessToken: "t", user: { id: account.id } }) }));
vi.mock("../logger", () => ({ logger: { debug: vi.fn(), info: vi.fn(), warn: vi.fn(), error: vi.fn() } }));

const files = new Map<string, string>();
installPlatform({
  paths: { userData: "data" },
  files: {
    join: (...parts: string[]) => parts.join("/"),
    exists: async (path: string) => files.has(path),
    readText: async (path: string) => files.get(path) ?? "",
    writeText: async (path: string, text: string) => void files.set(path, text),
    mkdir: async () => undefined,
  },
} as unknown as Platform);

const LATER = Date.now() + 24 * 3_600_000;

beforeEach(() => {
  account.id = 7;
  files.clear();
  resetPendingForTests();
});

describe("pending pushes", () => {
  it("keeps a failed push on disk and hands it out once it is due", async () => {
    await pushFailed("mal", 7, "src", "1", "dropped");
    expect(await takeDue(Date.now())).toEqual([]);
    const due = await takeDue(LATER);
    expect(due).toMatchObject([{ tracker: "mal", sourceId: "src", animeId: "1", category: "dropped", failures: 1 }]);
    expect(JSON.parse(files.get("data/tracking/pending.json") ?? "[]")).toHaveLength(1);
    // Handed out once: not again until the push says how it went.
    expect(await takeDue(LATER)).toEqual([]);
  });

  it("keeps a waiting category when a later push of episodes only fails", async () => {
    await pushFailed("mal", 7, "src", "1", "dropped");
    await pushFailed("mal", 7, "src", "1", null);
    expect((await takeDue(LATER))[0]).toMatchObject({ category: "dropped", failures: 2 });
  });

  it("is not cleared by episodes going through while a category still waits", async () => {
    await pushFailed("mal", 7, "src", "1", "dropped");
    await pushDone("mal", 7, "src", "1", null);
    expect(await takeDue(LATER)).toHaveLength(1);
  });

  it("is cleared once the push goes through", async () => {
    await pushFailed("anilist", 7, "src", "1", "watching");
    await pushDone("anilist", 7, "src", "1", "watching");
    expect(await takeDue(LATER)).toEqual([]);
    expect(JSON.parse(files.get("data/tracking/pending.json") ?? "[]")).toEqual([]);
  });

  it("keeps trackers apart", async () => {
    await pushFailed("mal", 7, "src", "1", "watching");
    await pushFailed("shikimori", 7, "src", "1", "watching");
    await pushDone("mal", 7, "src", "1", "watching");
    expect((await takeDue(LATER)).map((item) => item.tracker)).toEqual(["shikimori"]);
  });

  it("keeps what the file held when a push fails while it is still being read", async () => {
    files.set("data/tracking/pending.json", JSON.stringify([{ tracker: "mal", userId: 7, sourceId: "src", animeId: "old", category: null, failures: 1, nextAt: LATER * 2 }]));
    resetPendingForTests({ unread: true });
    // Nothing due, so this one writes nothing itself: only the failed push below writes the file.
    const first = takeDue(Date.now());
    await pushFailed("mal", 7, "src", "new", null);
    await first;
    expect(JSON.parse(files.get("data/tracking/pending.json") ?? "[]").map((item: { animeId: string }) => item.animeId).sort()).toEqual(["new", "old"]);
  });

  it("waits for its own account: another one signed in never gets it", async () => {
    await pushFailed("mal", 7, "src", "1", "dropped");
    account.id = 8;
    expect(await takeDue(LATER)).toEqual([]);
    account.id = null;
    expect(await takeDue(LATER)).toEqual([]);
    account.id = 7;
    expect(await takeDue(LATER)).toMatchObject([{ userId: 7, category: "dropped" }]);
  });

  it("drops what an older version kept without saying whose it was", async () => {
    files.set("data/tracking/pending.json", JSON.stringify([{ tracker: "mal", sourceId: "src", animeId: "1", category: null, failures: 1, nextAt: 1 }]));
    resetPendingForTests({ unread: true });
    expect(await takeDue(LATER)).toEqual([]);
  });

  it("says what of an account's waits, and why", async () => {
    expect(await pendingStatus("mal", 7)).toEqual({ pending: 0, nextAt: null, error: null });
    await pushFailed("mal", 7, "src", "1", "dropped", false, "fetch failed");
    await pushFailed("mal", 7, "src", "2", null);
    await pushFailed("mal", 8, "src", "3", null, false, "not theirs");
    expect(await pendingStatus("mal", 7)).toEqual({ pending: 2, nextAt: expect.any(Number), error: "fetch failed" });
  });
});
