import { expect, it, vi } from "vitest";
import { activityDate } from "@shared/activityDate";
import { resumePositionOptions } from "@shared/resumePositions";
import { dailyActivity, watchProgress } from "../db/schema";
import { on, openDevice, push } from "../sync/syncDevices.testkit";
import { createLibraryApi } from "./library";

vi.mock("../sync/client", () => ({ requestSync: vi.fn() }));

it("counts a completion once after retrying a failed activity write", async () => {
  let interrupt = true;
  const db = on(await openDevice(sql => {
    if (interrupt && /insert into .daily_activity/i.test(sql)) {
      interrupt = false;
      throw new Error("activity write failed");
    }
  }));
  const { progress } = createLibraryApi({
    list: () => [], getAccount: async () => null, isLibrarySyncEnabled: async () => false,
    listLibrary: async () => [], syncLibraryEntry: async () => {},
  });
  const save = { sourceId: "s", titleId: "a", episodeId: "e", episodeNumber: 1, groupId: "g", positionMs: 99, durationMs: 100, watched: true, updatedAt: 1, watchedDeltaMs: 90 };
  await expect(progress.upsert(save)).rejects.toThrow();
  await progress.upsert(save);
  expect(await db.select().from(dailyActivity).all()).toMatchObject([{ completedCount: 1, watchedMs: 90 }]);
});

it("counts one episode per day across devices while adding watch time and preserving earlier totals", async () => {
  const computer = on(await openDevice());
  const phone = await openDevice();
  const { progress } = createLibraryApi({
    list: () => [], getAccount: async () => null, isLibrarySyncEnabled: async () => false,
    listLibrary: async () => [], syncLibraryEntry: async () => {},
  });
  const updatedAt = Date.now();
  const date = activityDate(updatedAt);
  const save = { sourceId: "s", titleId: "a", episodeId: "e", episodeNumber: 1, groupId: "g", positionMs: 99, durationMs: 100, watched: true, updatedAt, watchedDeltaMs: 90 };
  await progress.upsert(save);
  await progress.removeEpisode(save.sourceId, save.titleId, save.episodeId);
  await progress.upsert(save);
  await computer.insert(dailyActivity).values({ date, deviceId: "legacy", watchedMs: 40, completedCount: 3 }).run();
  on(phone);
  await progress.upsert(save);
  await push(phone, computer);
  await push(computer, phone);
  await push(phone, computer);
  for (const db of [computer, phone]) {
    on(db);
    expect(await progress.listDailyActivity(7)).toEqual([{ date, completedCount: 4, watchedMs: 310 }]);
  }
});

it("keeps concurrent resume positions despite skew and honors a rewind after resolving them", async () => {
  const computer = on(await openDevice());
  const phone = await openDevice();
  const { progress } = createLibraryApi({
    list: () => [], getAccount: async () => null, isLibrarySyncEnabled: async () => false,
    listLibrary: async () => [], syncLibraryEntry: async () => {},
  });
  const key = ["s", "a", "e"] as const;
  const save = { sourceId: key[0], titleId: key[1], episodeId: key[2], episodeNumber: 1, groupId: "g", durationMs: 1_000_000, watched: false, watchedDeltaMs: 0 };
  await progress.upsert({ ...save, positionMs: 60_000, updatedAt: 600_000 });
  on(phone);
  await progress.upsert({ ...save, positionMs: 700_000, updatedAt: 300_000 });
  await push(computer, phone);
  await push(phone, computer);
  for (const db of [computer, phone]) {
    on(db);
    expect(resumePositionOptions((await progress.get(...key))?.resumeState)).toEqual([60_000, 700_000]);
  }
  const observed = await progress.get(...key);
  await progress.upsert({ ...save, positionMs: 30_000, updatedAt: 320_000, resumeBasis: observed?.resumeState ?? null });
  await push(phone, computer);
  await push(computer, phone);
  for (const db of [computer, phone]) {
    on(db);
    expect((await progress.get(...key))?.positionMs).toEqual(30_000);
    expect(resumePositionOptions((await progress.get(...key))?.resumeState)).toEqual([30_000]);
  }
});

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

it("drops a thumbnail after rewinding and rejects a late frame from the old position", async () => {
  on(await openDevice());
  const { progress } = createLibraryApi({
    list: () => [], getAccount: async () => null, isLibrarySyncEnabled: async () => false,
    listLibrary: async () => [], syncLibraryEntry: async () => {},
  });
  const save = { sourceId: "s", titleId: "a", episodeId: "e", episodeNumber: 1, groupId: "g", durationMs: 100_000, watched: false, watchedDeltaMs: 0 };
  await progress.upsert({ ...save, positionMs: 50_000, updatedAt: 1, thumbnailDataUrl: "old", thumbnailPositionMs: 50_000 });
  await progress.upsert({ ...save, positionMs: 0, updatedAt: 2 });
  await progress.saveThumbnail("s", "a", "e", "late", 50_000);
  expect(await progress.get("s", "a", "e")).toMatchObject({ positionMs: 0, thumbnailDataUrl: null, thumbnailPositionMs: null });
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

it("lists every completed episode of a day once, without JSON functions in the query", async () => {
  const queries: string[] = [];
  const db = on(await openDevice((sql) => { queries.push(sql); }));
  const { progress } = createLibraryApi({
    list: () => [], getAccount: async () => null, isLibrarySyncEnabled: async () => false,
    listLibrary: async () => [], syncLibraryEntry: async () => {},
  });
  const save = (episodeId: string) => progress.upsert({ sourceId: "s", titleId: 'a "quoted", title', episodeId, episodeNumber: 1, groupId: "g", positionMs: 99, durationMs: 100, watched: true, updatedAt: 1, watchedDeltaMs: 5 });
  const key = (episodeId: string) => JSON.stringify(["s", 'a "quoted", title', episodeId]);
  await save("1");
  await save("11");
  await db.delete(watchProgress).run();
  await save("1");
  const [day] = await db.select().from(dailyActivity).all();
  expect(JSON.parse(day!.completedEpisodeKeys!)).toEqual([key("1"), key("11")]);
  expect(day).toMatchObject({ completedCount: 2, watchedMs: 15 });
  expect(queries.filter((sql) => /\bjson_\w+\s*\(/i.test(sql))).toEqual([]);
});
