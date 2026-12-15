// The site's watch history folded into a real database (see sync/syncDevices.testkit.ts).
import { and, eq } from "drizzle-orm";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { SourceWatch } from "@shared/types";
import { dailyActivity, watchProgress } from "./db/schema";
import { on, openDevice, type Db } from "./sync/syncDevices.testkit";
import { syncWatchHistory } from "./watchHistory";

const DAY = 24 * 60 * 60_000;
const watch = (episode: number, watchedAt: number, positionMs = 100_000): SourceWatch => ({
  animeId: "t", episodeId: String(episode), episodeNumber: episode, groupId: episode === 2 ? "Dub" : null, positionMs, durationMs: 1_000_000, watchedAt,
});

let db: Db;
let entries: SourceWatch[];
let enabled: boolean;
const listWatched = vi.fn(async (_id: string, { offset, limit }: { offset: number; limit: number }) => entries.slice(offset, offset + limit));
const runtime = { isHistorySyncEnabled: async () => enabled, getAccount: async () => ({ id: "1", name: "me" }) as never, listWatched };
const sync = () => syncWatchHistory(runtime, "s", 0.85);
const row = (episode: number) => db.select().from(watchProgress).where(and(eq(watchProgress.titleId, "t"), eq(watchProgress.episodeId, String(episode)))).get();

beforeEach(async () => {
  db = await openDevice();
  on(db);
  enabled = true;
  entries = [watch(2, 5 * DAY), watch(1, 4 * DAY, 950_000)];
  listWatched.mockClear();
});

describe("the site's watch history", () => {
  it("comes in once, without counting as watching here", async () => {
    expect(await sync()).toBe(2);
    expect(await row(2)).toMatchObject({ groupId: "Dub", positionMs: 100_000, watched: false, imported: true, updatedAt: 5 * DAY });
    expect(await row(1)).toMatchObject({ watched: true, imported: true });
    expect(await db.select().from(dailyActivity).all()).toEqual([]);
    expect(await sync()).toBe(0);
  });

  it("does nothing while switched off", async () => {
    enabled = false;
    expect(await sync()).toBe(0);
    expect(listWatched).not.toHaveBeenCalled();
  });

  it("keeps the fresher of the two, and an episode watched here stays this app's", async () => {
    const own = { sourceId: "s", titleId: "t", episodeNumber: 1, positionMs: 500_000, durationMs: 1_000_000, watched: true };
    await db.insert(watchProgress).values([{ ...own, episodeId: "1", updatedAt: 3 * DAY, quality: "1080p" }, { ...own, episodeId: "2", updatedAt: 6 * DAY }]).run();
    expect(await sync()).toBe(1);
    expect(await row(1)).toMatchObject({ positionMs: 950_000, updatedAt: 4 * DAY, quality: "1080p", imported: false });
    expect(await row(2)).toMatchObject({ positionMs: 500_000, updatedAt: 6 * DAY });
  });

  it("does not bring back what was deleted here", async () => {
    await sync();
    await db.delete(watchProgress).run();
    expect(await sync()).toBe(0);
    entries = [watch(2, Date.now() + DAY), ...entries];
    expect(await sync()).toBe(1);
    expect(await row(1)).toBeUndefined();
  });

  it("reads page after page the first time", async () => {
    entries = Array.from({ length: 230 }, (_, index) => watch(230 - index, (300 - index) * DAY));
    expect(await sync()).toBe(230);
    expect(listWatched).toHaveBeenCalledTimes(3);
  });
});
