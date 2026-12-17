import { expect, it, vi } from "vitest";
import { watchProgress } from "../db/schema";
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
