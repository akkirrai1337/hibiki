import { eq } from "drizzle-orm";
import { expect, it, vi } from "vitest";
import { library, trackerLinks } from "../db/schema";
import { on, openDevice } from "../sync/syncDevices.testkit";
import { getMediaByMalIds, anilistQuery } from "./anilist";
import { shikimoriNamesByMalIds } from "./providers/shikimori";
import { writeMetadata } from "../metadata";
import { applyImport, describeImport, prepareFileImport } from "./import";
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
  const report = await applyImport(await prepareFileImport(runtime, "s", "list.json", JSON.stringify(rows), vi.fn()));
  expect(report).toMatchObject({ added: 3, unmatched: [], failed: 0 });
  for (const fn of [runtime.search, getMediaByMalIds, anilistQuery, shikimoriNamesByMalIds]) expect(fn).not.toHaveBeenCalled();
  const resolve = await importLinks("s", new Set([4]));
  expect(resolve(4, 2015)).toBeUndefined();
  expect(resolve(4, 2005, "MOVIE")).toBeUndefined();
  expect(resolve(30)).toBeUndefined();
  expect((await importLinks("another", new Set([4])))(4)).toBeUndefined();
});

it("still asks Shikimori when only AniList has a Russian synonym, and caches its answer", async () => {
  on(await openDevice());
  await writeMetadata("names:anilist", "9", { names: ["Title", "Other name", "Название"], year: 2005, format: "TV" }, 60_000);
  vi.mocked(shikimoriNamesByMalIds).mockResolvedValueOnce(new Map([[9, ["Шикимори"]]]));
  const search = vi.fn(async (_sourceId: string, _request: { query: string }) => []);
  const rows = [{ id: 9, title: "Title", status: "watching" }];
  await prepareFileImport({ search, getById: vi.fn() }, "s", "list.json", JSON.stringify(rows), vi.fn());
  expect(getMediaByMalIds).not.toHaveBeenCalled();
  expect(shikimoriNamesByMalIds).toHaveBeenCalledWith([9]);
  expect(search.mock.calls.map(([, request]) => request.query)).toContain("Шикимори");
  vi.mocked(shikimoriNamesByMalIds).mockClear();
  await prepareFileImport({ search, getById: vi.fn() }, "s", "list.json", JSON.stringify(rows), vi.fn());
  expect(shikimoriNamesByMalIds).not.toHaveBeenCalled();
});

it("does not ask Shikimori when the list itself carries the Russian name", async () => {
  on(await openDevice());
  await writeMetadata("names:anilist", "8", { names: ["Title"], year: 2005, format: "TV" }, 60_000);
  const search = vi.fn(async (_sourceId: string, _request: { query: string }) => []);
  const rows = [{ id: 8, title: "Название", status: "watching" }];
  await prepareFileImport({ search, getById: vi.fn() }, "s", "list.json", JSON.stringify(rows), vi.fn());
  expect(shikimoriNamesByMalIds).not.toHaveBeenCalled();
});

it("says what an import would do before doing any of it, and leaves alone what changed meanwhile", async () => {
  const db = on(await openDevice());
  const rows = ["new", "moved", "same", "touched", "gone"].map((title, id) => ({ id: id + 100, title: `Show ${title}`, year: 2005, format: "TV", status: "completed" }));
  const local = (animeId: string, category: string) => ({ sourceId: "s", animeId, category, addedAt: 1, animeJson: "{}" });
  await db.insert(library).values([local("moved", "watching"), local("same", "completed"), local("touched", "watching"), local("gone", "watching")]).run();
  const search = vi.fn(async (sourceId: string, { query }: { query: string }) => (query.includes("missing") ? [] : [{ id: query.split(" ")[1].toLowerCase(), sourceId, englishName: query, year: 2005, type: "tv" }]));
  const runtime = { search, getById: vi.fn() };
  const prepared = await prepareFileImport(runtime as never, "s", "list.json", JSON.stringify([...rows, { id: 9, title: "Show missing", status: "completed" }]), vi.fn());
  expect(describeImport(prepared)).toEqual({
    added: ["Show new"],
    changed: ["gone", "moved", "touched"].map((title) => ({ title: `Show ${title}`, from: "watching", to: "completed" })),
    unchanged: 1, unmatched: ["Show missing"], failed: 0,
  });
  const now = async () => Object.fromEntries((await db.select().from(library).all()).map((row) => [row.animeId, row.category]));
  expect(await now()).toEqual({ moved: "watching", same: "completed", touched: "watching", gone: "watching" });

  await db.update(library).set({ category: "dropped" }).where(eq(library.animeId, "touched")).run();
  await db.delete(library).where(eq(library.animeId, "gone")).run();
  expect(await applyImport(prepared)).toEqual({ added: 1, updated: 1, unmatched: ["Show missing"], failed: 0 });
  expect(await now()).toEqual({ new: "completed", moved: "completed", same: "completed", touched: "dropped" });
});
