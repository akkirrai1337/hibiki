import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { DAY, readMetadata, trimMetadata, writeMetadata, writeBatch } from "./metadata";
import { on, openDevice } from "./sync/syncDevices.testkit";
import { cardDetails, cachedNames } from "./tracking/mediaCache";
import { dropListCache, isFresh, readListCache, writeListCache } from "./tracking/listCache";
import type { TrackerListEntry } from "@shared/types";

beforeEach(async () => {
  on(await openDevice());
  vi.useFakeTimers();
});
afterEach(() => { vi.useRealTimers(); });

it("evicts least recently used payloads across scopes, measuring UTF-8 bytes", async () => {
  const data = "я".repeat(100);
  await writeMetadata("title", "a", data, DAY);
  vi.advanceTimersByTime(120_000);
  await writeMetadata("skip", "b", data, DAY);
  vi.advanceTimersByTime(120_000);
  expect((await readMetadata("title", "a"))?.value).toBe(data);
  await trimMetadata(300);
  expect(await readMetadata("skip", "b")).toBeUndefined();
  expect((await readMetadata("title", "a"))?.value).toBe(data);
});

it("keeps a stale list for offline use, isolates accounts and clears on disconnect", async () => {
  const items = Array.from({ length: 500 }, (_, mediaId) => ({ mediaId } as TrackerListEntry));
  await writeListCache("mal", 7, items);
  expect((await readListCache("mal", 7))?.entries).toEqual(items);
  expect(await readListCache("mal", 8)).toBeNull();
  vi.advanceTimersByTime(DAY / 2);
  expect(isFresh(await readListCache("mal", 7), 7)).toBe(false);
  expect((await readListCache("mal", 7))?.entries).toHaveLength(500);
  await dropListCache("mal");
  expect(await readListCache("mal", 7)).toBeNull();
});

it.each([true, false])("shares names and expires descriptions separately, finished=%s", async finished => {
  const load = vi.fn(async () => ({ id: 8, malId: 2, finished, title: "Title", names: ["Title"], description: "text",
    episodes: 12, year: 2020, format: "TV", coverUrl: null, url: "", altTitle: null }));
  await cardDetails("anilist", 8, load);
  expect((await cardDetails("anilist", 8, load)).description).toBe("text");
  expect(load).toHaveBeenCalledTimes(1);
  expect((await cachedNames("anilist", [2])).get(2)?.names).toEqual(["Title"]);
  vi.advanceTimersByTime(DAY / 2);
  expect(!!await readMetadata("title", "anilist:8")).toBe(finished);
  vi.advanceTimersByTime(30 * DAY);
  expect(await readMetadata("description", "anilist:8")).toBeUndefined();
  expect(!!await readMetadata("title", "anilist:8")).toBe(finished);
  vi.advanceTimersByTime(60 * DAY);
  expect(await readMetadata("title", "anilist:8")).toBeUndefined();
});

it("keeps names from large batches separated by service and refreshes matching ids", async () => {
  const ids = Array.from({ length: 500 }, (_, i) => i + 1);
  const batch = ids.map(id => ({ id: String(id), ttl: DAY, value: { names: [String(id)] } }));
  expect(await writeBatch("names:anilist", batch)).toBe(true);
  await writeMetadata("names:anilist", "1", { names: ["new"] }, DAY);
  const names = await cachedNames("anilist", ids);
  expect(names.size).toBe(500);
  expect(names.get(1)?.names).toEqual(["new"]);
  expect((await cachedNames("shikimori", ids)).size).toBe(0);
});
