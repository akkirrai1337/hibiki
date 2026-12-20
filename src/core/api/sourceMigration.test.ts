import { and, eq } from "drizzle-orm";
import { expect, it, vi } from "vitest";
import type { AnimeTitle, PlaybackGroup } from "@shared/types";
import { cachedAnime, cachedPlaybackGroups, downloadedEpisodes, episodeWatch, library, titleRatings, trackerLinks, watchProgress } from "../db/schema";
import type { ExtensionRuntime } from "../extensions/runtime";
import { on, openDevice } from "../sync/syncDevices.testkit";
import { getPlatform } from "../platform";
import { createSourceMigrationApi, isLegacySource } from "./sourceMigration";

vi.mock("../sync/client", () => ({ requestSync: vi.fn() }));
vi.mock("../logger", () => ({ logger: { debug: vi.fn(), info: vi.fn(), warn: vi.fn(), error: vi.fn() } }));

const OLD = "animego";
const NEW = "apk:123";

const groups: PlaybackGroup[] = [
  { id: "g-anilibria", title: "AniLibria", episodes: [{ id: "e1", number: 1 }, { id: "e2", number: 2 }] },
  { id: "g-dream", title: "Dream Cast", episodes: [{ id: "d1", number: 1 }, { id: "d2", number: 2 }, { id: "d3", number: 3 }] },
];

function fakeRuntime(found: AnimeTitle[] = []): ExtensionRuntime {
  return {
    list: () => [],
    search: async () => found,
    getById: async (_source: string, id: string) => ({ id, russianName: `full ${id}` }) as AnimeTitle,
    getPlaybackGroups: async () => groups,
  } as unknown as ExtensionRuntime;
}

it("tells old JS sources from APK and built-in ones", () => {
  expect(isLegacySource("animego")).toBe(true);
  expect(isLegacySource("apk:42")).toBe(false);
  expect(isLegacySource("yummy-anime")).toBe(false);
});

it("moves a title's entry, progress, rating, links, bell and downloads, pairing episodes by number", async () => {
  const db = on(await openDevice());
  const progress = { sourceId: OLD, titleId: "a", positionMs: 5, durationMs: 10, updatedAt: 1 };
  await db.insert(library).values({ sourceId: OLD, animeId: "a", category: "watching", addedAt: 7, animeJson: "{}" }).run();
  await db.insert(watchProgress).values([
    { ...progress, episodeId: "o1", episodeNumber: 1, watched: true, translation: "Dream Cast" },
    { ...progress, episodeId: "o2", episodeNumber: 2, groupId: "old-lib" },
    { ...progress, episodeId: "o9", episodeNumber: 9 },
  ]).run();
  await db.insert(cachedPlaybackGroups).values({ sourceId: OLD, animeId: "a", groupsJson: JSON.stringify([{ id: "old-lib", title: "AniLibria", episodes: [] }]), cachedAt: 1 }).run();
  await db.insert(titleRatings).values({ sourceId: OLD, animeId: "a", rating: 8, ratedAt: 3 }).run();
  await db.insert(trackerLinks).values({ tracker: "anilist", sourceId: OLD, animeId: "a", remoteId: 99, linkedBy: "user", checkedAt: 1 }).run();
  await db.insert(episodeWatch).values({ sourceId: OLD, animeId: "a", bell: "on", knownCount: 12 }).run();
  const download = { sourceId: OLD, animeId: "a", episodeLabel: "x", filePath: "f", fileSizeBytes: 1, downloadedAt: 1 };
  await db.insert(downloadedEpisodes).values([
    { ...download, groupId: "old-lib", episodeId: "o2", episodeNumber: 2 },
    { ...download, groupId: "old-lib", episodeId: "o7", episodeNumber: 7 },
  ]).run();

  const report = await createSourceMigrationApi(fakeRuntime()).apply(OLD, NEW, [{ animeId: "a", target: { id: "n" } as AnimeTitle }]);
  expect(report).toEqual({ moved: 1, failed: [], episodesUnmatched: 2 });

  const entry = await db.select().from(library).where(eq(library.sourceId, NEW)).get();
  expect(entry).toMatchObject({ animeId: "n", category: "watching", addedAt: 7 });
  expect(JSON.parse(entry!.animeJson).russianName).toBe("full n");
  expect(await db.select().from(library).where(eq(library.sourceId, OLD)).all()).toEqual([]);

  const moved = await db.select().from(watchProgress).where(eq(watchProgress.sourceId, NEW)).all();
  // Episode 1 follows its dub, episode 2 the old group's name; episode 9 has no counterpart.
  expect(moved.map((row) => [row.episodeNumber, row.groupId, row.episodeId, row.watched]).sort()).toEqual([[1, "g-dream", "d1", true], [2, "g-anilibria", "e2", false]]);
  expect(await db.select().from(watchProgress).where(eq(watchProgress.sourceId, OLD)).all()).toEqual([]);

  expect(await db.select().from(titleRatings).where(eq(titleRatings.sourceId, NEW)).get()).toMatchObject({ animeId: "n", rating: 8 });
  expect(await db.select().from(trackerLinks).all()).toEqual([expect.objectContaining({ sourceId: NEW, animeId: "n", remoteId: 99, linkedBy: "user" })]);
  expect(await db.select().from(episodeWatch).all()).toEqual([expect.objectContaining({ sourceId: NEW, animeId: "n", bell: "on", knownCount: null })]);

  const downloads = await db.select().from(downloadedEpisodes).all();
  expect(downloads.map((row) => [row.sourceId, row.episodeNumber, row.episodeId]).sort()).toEqual([[OLD, 7, "o7"], [NEW, 2, "e2"]].sort());
  // The new title has its offline copy; the old one keeps its own for the download left behind.
  expect(await db.select().from(cachedAnime).where(and(eq(cachedAnime.sourceId, NEW), eq(cachedAnime.animeId, "n"))).get()).toBeTruthy();
  expect(await db.select().from(cachedPlaybackGroups).where(eq(cachedPlaybackGroups.sourceId, OLD)).get()).toBeTruthy();
});

it("leaves a title untouched when the new source lists no episodes for it", async () => {
  const db = on(await openDevice());
  await db.insert(library).values({ sourceId: OLD, animeId: "a", category: "watching", addedAt: 7, animeJson: "{}" }).run();
  await db.insert(watchProgress).values({ sourceId: OLD, titleId: "a", episodeId: "o1", episodeNumber: 1, positionMs: 5, durationMs: 10, updatedAt: 1, watched: true }).run();
  const runtime = { ...fakeRuntime(), getPlaybackGroups: async () => [] } as unknown as ExtensionRuntime;

  const report = await createSourceMigrationApi(runtime).apply(OLD, NEW, [{ animeId: "a", target: { id: "n" } as AnimeTitle }]);
  expect(report).toEqual({ moved: 0, failed: ["a"], episodesUnmatched: 0 });
  expect(await db.select().from(library).all()).toEqual([expect.objectContaining({ sourceId: OLD, animeId: "a" })]);
  expect(await db.select().from(watchProgress).all()).toEqual([expect.objectContaining({ sourceId: OLD, episodeId: "o1" })]);
});

it("keeps a download with the old title when the new title has that episode downloaded already", async () => {
  const db = on(await openDevice());
  const download = { episodeLabel: "x", fileSizeBytes: 1, downloadedAt: 1 };
  await db.insert(cachedPlaybackGroups).values({ sourceId: OLD, animeId: "a", groupsJson: JSON.stringify([{ id: "old-lib", title: "AniLibria", episodes: [] }]), cachedAt: 1 }).run();
  await db.insert(downloadedEpisodes).values([
    { ...download, sourceId: OLD, animeId: "a", groupId: "old-lib", episodeId: "o2", episodeNumber: 2, filePath: "old" },
    { ...download, sourceId: NEW, animeId: "n", groupId: "g-anilibria", episodeId: "e2", episodeNumber: 2, filePath: "new" },
  ]).run();

  await createSourceMigrationApi(fakeRuntime()).apply(OLD, NEW, [{ animeId: "a", target: { id: "n" } as AnimeTitle }]);
  const rows = await db.select().from(downloadedEpisodes).all();
  expect(rows.map((row) => [row.sourceId, row.filePath]).sort()).toEqual([[OLD, "old"], [NEW, "new"]]);
  // The old title's offline copy stays for the download it still has.
  expect(await db.select().from(cachedPlaybackGroups).where(eq(cachedPlaybackGroups.sourceId, OLD)).get()).toBeTruthy();
});

it("leaves an entry already on the new source as it is", async () => {
  const db = on(await openDevice());
  await db.insert(library).values([
    { sourceId: OLD, animeId: "a", category: "dropped", addedAt: 1, animeJson: "{}" },
    { sourceId: NEW, animeId: "n", category: "completed", addedAt: 2, animeJson: "{}" },
  ]).run();
  await createSourceMigrationApi(fakeRuntime()).apply(OLD, NEW, [{ animeId: "a", target: { id: "n" } as AnimeTitle }]);
  expect(await db.select({ s: library.sourceId, c: library.category }).from(library).all()).toEqual([{ s: NEW, c: "completed" }]);
});

it("lists old sources with their titles, and finds a confident match", async () => {
  const db = on(await openDevice());
  await db.insert(library).values([
    { sourceId: OLD, animeId: "a", category: "watching", addedAt: 1, animeJson: JSON.stringify({ id: "a", russianName: "Магическая битва", year: 2020 }) },
    { sourceId: NEW, animeId: "x", category: "watching", addedAt: 1, animeJson: "{}" },
  ]).run();
  await db.insert(titleRatings).values({ sourceId: "yummy-anime", animeId: "y", rating: 5, ratedAt: 1 }).run();
  const runtime = fakeRuntime([
    { id: "n", russianName: "Магическая битва", year: 2020 } as AnimeTitle,
    { id: "m", russianName: "Магическая битва 2", year: 2023 } as AnimeTitle,
  ]);
  const api = createSourceMigrationApi(runtime);
  const titles = await api.legacyTitles(OLD);
  expect(titles).toEqual([expect.objectContaining({ animeId: "a", category: "watching" })]);
  const found = await api.find(NEW, titles[0].anime);
  expect(found.match?.id).toBe("n");
  expect(found.sure).toBe(true);
  expect(found.candidates.map((title) => title.id)).toContain("m");
});

it("picks the very same name in advance, to be checked, when the source says no year", async () => {
  on(await openDevice());
  const api = createSourceMigrationApi(fakeRuntime([
    { id: "n", originalName: "Магическая битва" } as AnimeTitle,
    { id: "m", originalName: "Магическая битва 3" } as AnimeTitle,
  ]));
  const found = await api.find(NEW, { id: "a", russianName: "Магическая битва", year: 2020 } as AnimeTitle);
  expect(found.match?.id).toBe("n");
  expect(found.sure).toBe(false);
  const other = await api.find(NEW, { id: "b", russianName: "Клинок, рассекающий демонов", year: 2019 } as AnimeTitle);
  expect(other.match).toBeNull();
});

it("reads a result's name without the source's own tag", async () => {
  on(await openDevice());
  const api = createSourceMigrationApi(fakeRuntime([
    { id: "tv", originalName: "Jujutsu Kaisen (TV)" } as AnimeTitle,
    { id: "movie", originalName: "Jujutsu Kaisen 0 Movie" } as AnimeTitle,
    { id: "s2", originalName: "Jujutsu Kaisen 2nd Season" } as AnimeTitle,
  ]));
  const found = await api.find(NEW, { id: "a", englishName: "Jujutsu Kaisen", year: 2020 } as AnimeTitle);
  expect(found.match?.id).toBe("tv");
});

it("names an old source by hibiki-sources' listing, and suggests an installed source of the same site", async () => {
  on(await openDevice());
  const db = getPlatform().db.get();
  await db.insert(library).values({ sourceId: OLD, animeId: "a", category: "watching", addedAt: 1, animeJson: "{}" }).run();
  const listing = { id: OLD, name: "AnimeGo", version: "1.0.0", website: "https://animego.me", lang: "ru", capabilities: [], isNsfw: false, type: "source", manifestUrl: "https://x/animego.manifest.json" };
  (getPlatform() as unknown as Record<string, unknown>).http = {
    request: async ({ url }: { url: string }) => (url.includes("/hibiki-sources/") ? { status: 200, url, headers: {}, body: JSON.stringify({ extensions: [listing] }) } : { status: 404, url, headers: {}, body: "" }),
  };
  const runtime = {
    ...fakeRuntime(),
    list: () => [{ id: NEW, name: "AnimeGO.studio", website: "https://animego.me", lang: "ru", version: "1", iconUrl: null }],
  } as unknown as ExtensionRuntime;

  const [old] = await createSourceMigrationApi(runtime).legacySources();

  expect(old).toMatchObject({ id: OLD, name: "AnimeGo", lang: "ru", titleCount: 1, suggested: NEW });
});
