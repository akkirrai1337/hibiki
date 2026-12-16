import { expect, it, vi } from "vitest";
import { library, trackerLinks } from "../db/schema";
import { on, openDevice } from "../sync/syncDevices.testkit";
import { getMediaByMalIds, anilistQuery } from "./anilist";
import { shikimoriNamesByMalIds } from "./providers/shikimori";
import { importFile } from "./import";
import { importLinks, rememberMalId } from "./importLinks";

vi.mock("./anilist", () => ({ getMediaByMalIds: vi.fn(async () => []), anilistQuery: vi.fn() }));
vi.mock("./providers/shikimori", () => ({ shikimoriNamesByMalIds: vi.fn(async () => new Map()) }));

it("imports linked MAL ids without requesting names or searching the source", async () => {
  const db = on(await openDevice());
  for (const [tracker, remoteId] of [["mal", 1], ["shikimori", 2], ["anilist", 30]] as const) {
    await db.insert(trackerLinks).values({ sourceId: "s", animeId: tracker, tracker, remoteId, checkedAt: 1, linkedBy: "user" }).run();
  }
  await rememberMalId("anilist", 30, 3);
  await db.insert(library).values({ sourceId: "s", animeId: "local", category: "watching", addedAt: 1,
    animeJson: JSON.stringify({ id: "local", malId: 4, type: "tv", year: 2005 }) }).run();
  const rows = [1, 2, 3, 4].map(id => ({ id, title: "Show " + id, year: 2005, format: "TV", status: "watching" }));
  const runtime = { search: vi.fn(), getById: vi.fn(async (sourceId: string, id: string) => ({ sourceId, id })) };
  const report = await importFile(runtime, "s", "list.json", JSON.stringify(rows), vi.fn());
  expect(report).toMatchObject({ added: 3, unmatched: [], failed: 0 });
  for (const fn of [runtime.search, getMediaByMalIds, anilistQuery, shikimoriNamesByMalIds]) expect(fn).not.toHaveBeenCalled();
  const resolve = await importLinks("s", new Set([4]));
  expect(resolve(4, 2015)).toBeUndefined();
  expect(resolve(4, 2005, "MOVIE")).toBeUndefined();
  expect(resolve(30)).toBeUndefined();
  expect((await importLinks("another", new Set([4])))(4)).toBeUndefined();
});
