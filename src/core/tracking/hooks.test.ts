import { beforeEach, describe, expect, it, vi } from "vitest";
import type { Platform } from "../../platform/types";
import { installPlatform } from "../platform";
import type { PendingPush } from "./pendingSync";

const live = vi.hoisted(() => ({ onLibraryChanged: vi.fn(), onEpisodeWatched: vi.fn() }));
const pending = vi.hoisted(() => ({ pushDone: vi.fn(async () => undefined), retry: null as null | ((item: PendingPush) => void) }));
vi.mock("./liveSync", () => live);
vi.mock("./providers/anilist", () => ({ aniListService: { id: "anilist", configured: () => true } }));
vi.mock("./providers/myanimelist", () => ({ myAnimeListProvider: { id: "mal", configured: () => true } }));
vi.mock("./providers/shikimori", () => ({ shikimoriProvider: { id: "shikimori", configured: () => false } }));
vi.mock("./pendingSync", () => ({
  pushDone: pending.pushDone,
  startPendingRetries: (retry: (item: PendingPush) => void) => { pending.retry = retry; },
}));

let category: string | null = "dropped";
const chain = { select: () => chain, from: () => chain, where: () => chain, get: async () => (category ? { category } : undefined) };
installPlatform({ db: { get: () => chain } } as unknown as Platform);

const { startRetryingPushes } = await import("./hooks");
startRetryingPushes();

const item = (tracker: PendingPush["tracker"], wanted: PendingPush["category"]): PendingPush => ({ tracker, userId: 7, sourceId: "src", animeId: "1", category: wanted, failures: 1, nextAt: 0 });
const settle = () => new Promise((resolve) => setTimeout(resolve, 0));

beforeEach(() => {
  vi.clearAllMocks();
  category = "dropped";
});

describe("a push made again", () => {
  it("sends the category while the library still has it", async () => {
    pending.retry!(item("mal", "dropped"));
    await settle();
    expect(live.onLibraryChanged).toHaveBeenCalledWith(expect.objectContaining({ id: "mal" }), expect.objectContaining({ sourceId: "src", animeId: "1", category: "dropped" }), 7, item("mal", "dropped"));
    expect(pending.pushDone).not.toHaveBeenCalled();
  });

  it("drops a category the library has moved on from and sends the episodes only", async () => {
    category = "watching";
    pending.retry!(item("mal", "dropped"));
    await settle();
    expect(pending.pushDone).toHaveBeenCalledWith("mal", 7, "src", "1", "dropped", item("mal", "dropped"));
    expect(live.onLibraryChanged).not.toHaveBeenCalled();
    expect(live.onEpisodeWatched).toHaveBeenCalledWith(expect.objectContaining({ id: "mal" }), "src", "1", 7, undefined);
  });

  it("goes to AniList the same way", async () => {
    pending.retry!(item("anilist", "dropped"));
    pending.retry!(item("anilist", null));
    await settle();
    expect(live.onLibraryChanged).toHaveBeenCalledWith(expect.objectContaining({ id: "anilist" }), expect.objectContaining({ category: "dropped" }), 7, item("anilist", "dropped"));
    expect(live.onEpisodeWatched).toHaveBeenCalledWith(expect.objectContaining({ id: "anilist" }), "src", "1", 7, item("anilist", null));
  });

  it("forgets a push to a service this build has no key for", async () => {
    pending.retry!(item("shikimori", "dropped"));
    await settle();
    expect(pending.pushDone).toHaveBeenCalledWith("shikimori", 7, "src", "1", "dropped", item("shikimori", "dropped"));
    expect(live.onLibraryChanged).not.toHaveBeenCalled();
  });
});
