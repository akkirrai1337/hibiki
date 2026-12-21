import { expect, it, vi } from "vitest";
import { dailyActivity, watchProgress } from "../db/schema";
import { on, openDevice } from "../sync/syncDevices.testkit";
import { createLibraryApi } from "./library";

vi.mock("../sync/client", () => ({ requestSync: vi.fn() }));

it("reads a light history and retrieves frames by full episode identity in one query", async () => {
  const queries: string[] = [];
  const db = on(await openDevice(sql => { queries.push(sql); }));
  const { progress } = createLibraryApi({
    list: () => [], getAccount: async () => null, isLibrarySyncEnabled: async () => false,
    listLibrary: async () => [], syncLibraryEntry: async () => {},
  });
  const key = { sourceId: "s", titleId: "a", episodeId: "1" };
  const other = { ...key, titleId: "b" };
  const base = { ...key, episodeNumber: 1, positionMs: 100, durationMs: 200, updatedAt: 1, thumbnailDataUrl: "first" };
  await db.insert(watchProgress).values([
    base, { ...base, ...other, updatedAt: 2, thumbnailDataUrl: "second" },
    { ...base, sourceId: "t", updatedAt: 3, thumbnailDataUrl: "unrelated" },
    { ...base, episodeId: "2", updatedAt: 4, thumbnailDataUrl: null },
  ]).run();

  const recent = await progress.listHistory(3);
  expect(recent.map(row => [row.updatedAt, row.hasThumbnail])).toEqual([[4, false], [3, true], [2, true]]);
  for (const row of [...recent, ...await progress.listForAnime("s", "a")]) {
    expect(row).not.toHaveProperty("thumbnailDataUrl");
  }
  expect((await progress.listRecent(2))[1].thumbnailDataUrl).toBe("unrelated");
  queries.length = 0;
  expect(await progress.listThumbnails([])).toEqual([]);
  expect(await progress.listThumbnails([key, other])).toEqual(expect.arrayContaining([
    { ...key, thumbnailDataUrl: "first" }, { ...other, thumbnailDataUrl: "second" },
  ]));
  expect(queries).toHaveLength(1);
  await progress.saveThumbnail("s", "a", "1", "replacement");
  await progress.removeEpisode("s", "b", "1");
  expect(await progress.listThumbnails([key, other])).toEqual([{ ...key, thumbnailDataUrl: "replacement" }]);
});

it("keeps unfinished activity only for titles with a watched episode from the same source", async () => {
  const db = on(await openDevice());
  const { progress } = createLibraryApi({
    list: () => [], getAccount: async () => null, isLibrarySyncEnabled: async () => false,
    listLibrary: async () => [], syncLibraryEntry: async () => {},
  });
  const base = { sourceId: "s", titleId: "a", episodeId: "1", episodeNumber: 1, positionMs: 1, durationMs: 2, updatedAt: 1 };
  await db.insert(watchProgress).values([
    { ...base, watched: true },
    { ...base, episodeId: "2", updatedAt: 2 },
    { ...base, episodeId: "3", updatedAt: 3, imported: true },
    { ...base, sourceId: "other", updatedAt: 4 },
    { ...base, titleId: "b", watched: true, imported: true, updatedAt: 5 },
    { ...base, titleId: "b", episodeId: "2", updatedAt: 6 },
  ]).run();
  expect((await progress.listForStats()).map(row => row.updatedAt).sort()).toEqual([1, 2]);
});

it("keeps an episode's known number when it is saved without one", async () => {
  const db = on(await openDevice());
  const { progress } = createLibraryApi({
    list: () => [], getAccount: async () => null, isLibrarySyncEnabled: async () => false,
    listLibrary: async () => [], syncLibraryEntry: async () => {},
  });
  const save = { sourceId: "s", titleId: "a", episodeId: "e", episodeNumber: 7, groupId: "g", positionMs: 1, durationMs: 100, watched: false, updatedAt: 1 };
  await progress.upsert(save);
  await progress.upsert({ ...save, episodeNumber: 0, positionMs: 50, updatedAt: 2 });
  expect(await db.select().from(watchProgress).get()).toMatchObject({ episodeNumber: 7, positionMs: 50 });
});

it("counts an episode finished twice at the same moment once", async () => {
  const db = on(await openDevice(async () => { await Promise.resolve(); }));
  const { progress } = createLibraryApi({
    list: () => [], getAccount: async () => null, isLibrarySyncEnabled: async () => false,
    listLibrary: async () => [], syncLibraryEntry: async () => {},
  });
  const save = { sourceId: "s", titleId: "a", episodeId: "e", episodeNumber: 1, groupId: "g", positionMs: 99, durationMs: 100, watched: true, updatedAt: 1, watchedDeltaMs: 0 };
  await Promise.all([progress.upsert(save), progress.upsert(save)]);
  expect((await db.select().from(dailyActivity).all()).map((row) => row.completedCount)).toEqual([1]);
});
