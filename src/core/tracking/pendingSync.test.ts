import { beforeEach, describe, expect, it, vi } from "vitest";
import type { Platform } from "../../platform/types";
import { installPlatform } from "../platform";
import { pushDone, pushFailed, resetPendingForTests, takeDue } from "./pendingSync";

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
  files.clear();
  resetPendingForTests();
});

describe("pending pushes", () => {
  it("keeps a failed push on disk and hands it out once it is due", async () => {
    await pushFailed("mal", "src", "1", "dropped");
    expect(await takeDue(Date.now())).toEqual([]);
    const due = await takeDue(LATER);
    expect(due).toMatchObject([{ tracker: "mal", sourceId: "src", animeId: "1", category: "dropped", failures: 1 }]);
    expect(JSON.parse(files.get("data/tracking/pending.json") ?? "[]")).toHaveLength(1);
    // Handed out once: not again until the push says how it went.
    expect(await takeDue(LATER)).toEqual([]);
  });

  it("keeps a waiting category when a later push of episodes only fails", async () => {
    await pushFailed("mal", "src", "1", "dropped");
    await pushFailed("mal", "src", "1", null);
    expect((await takeDue(LATER))[0]).toMatchObject({ category: "dropped", failures: 2 });
  });

  it("is not cleared by episodes going through while a category still waits", async () => {
    await pushFailed("mal", "src", "1", "dropped");
    await pushDone("mal", "src", "1", null);
    expect(await takeDue(LATER)).toHaveLength(1);
  });

  it("is cleared once the push goes through", async () => {
    await pushFailed("anilist", "src", "1", "watching");
    await pushDone("anilist", "src", "1", "watching");
    expect(await takeDue(LATER)).toEqual([]);
    expect(JSON.parse(files.get("data/tracking/pending.json") ?? "[]")).toEqual([]);
  });

  it("keeps trackers apart", async () => {
    await pushFailed("mal", "src", "1", "watching");
    await pushFailed("shikimori", "src", "1", "watching");
    await pushDone("mal", "src", "1", "watching");
    expect((await takeDue(LATER)).map((item) => item.tracker)).toEqual(["shikimori"]);
  });

  it("keeps what the file held when a push fails while it is still being read", async () => {
    files.set("data/tracking/pending.json", JSON.stringify([{ tracker: "mal", sourceId: "src", animeId: "old", category: null, failures: 1, nextAt: LATER * 2 }]));
    resetPendingForTests({ unread: true });
    // Nothing due, so this one writes nothing itself: only the failed push below writes the file.
    const first = takeDue(Date.now());
    await pushFailed("mal", "src", "new", null);
    await first;
    expect(JSON.parse(files.get("data/tracking/pending.json") ?? "[]").map((item: { animeId: string }) => item.animeId).sort()).toEqual(["new", "old"]);
  });
});
