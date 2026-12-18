// The title card over the real cache tables: what is stored is the source's own answer, and what other
// services said reaches only the card that is shown.
import { beforeEach, describe, expect, it, vi } from "vitest";
import { mergeTitle, type TitleSupplement } from "@shared/mergeTitle";
import type { AnimeTitle, MigrationPair, TrackerId } from "@shared/types";
import type { Platform } from "../platform/types";
import { createSourceMigrationApi } from "./api/sourceMigration";
import { createSourcesApi } from "./api/sources";
import { cachedAnime, library, trackerLinks } from "./db/schema";
import type { ExtensionRuntime } from "./extensions/runtime";
import { withTitleFacts } from "./extensions/titleFacts";
import { DAY, writeMetadata } from "./metadata";
import { cacheAnime, getCachedAnime, getCachedAnimeMany } from "./offlineCache";
import { getPlatform, installPlatform } from "./platform";
import { collectChanges } from "./sync/changes";
import { openDevice } from "./sync/syncDevices.testkit";
import { titleLogoFor } from "./titleLogo";
import { kitsuFacts, titleSupplements, type KitsuEntry } from "./titleSupplements";

vi.mock("./sync/client", () => ({ requestSync: vi.fn() }));
vi.mock("./logger", () => ({ logger: { debug: vi.fn(), info: vi.fn(), warn: vi.fn(), error: vi.fn() } }));

const APK = "apk:1";
const request = vi.fn();
const raw = (fields: Partial<AnimeTitle> = {}): AnimeTitle => ({ id: "a", sourceId: APK, originalName: "Cowboy Bebop", description: null, genres: [], studios: [], status: null, ...fields });
const store = (fields?: Partial<AnimeTitle>) => cacheAnime(APK, "a", withTitleFacts(raw(fields)));
const storedJson = async () => JSON.parse((await getPlatform().db.get().select().from(cachedAnime).get())!.animeJson) as AnimeTitle;

beforeEach(async () => {
  request.mockReset();
  request.mockRejectedValue(new Error("no network here"));
  const db = await openDevice();
  installPlatform({ db: { get: () => db }, http: { request } } as unknown as Platform);
});

describe("the title cache of an APK source", () => {
  const text = { originalName: "Ковбой Бибоп / Cowboy Bebop [1-26 из 26]", description: "Год: 1998\nТип: ТВ\nОписание: Сюжет." };

  it("keeps the answer as it came and reads it on the way out", async () => {
    await store(text);
    expect(await storedJson()).toEqual(raw(text));
    const expected = { originalName: "Cowboy Bebop", russianName: "Ковбой Бибоп", year: 1998, type: "tv", episodeCount: 26, description: "Сюжет." };
    expect(await getCachedAnime(APK, "a")).toMatchObject(expected);
    expect((await getCachedAnimeMany([{ sourceId: APK, animeId: "a" }]))[`${APK}:a`].title).toMatchObject(expected);
  });

  it("keeps it through being read and stored again", async () => {
    await store(text);
    await cacheAnime(APK, "a", (await getCachedAnime(APK, "a"))!);
    expect(await storedJson()).toEqual(raw(text));
  });

  it("reads a row stored before, already read, as it is", async () => {
    const old = { id: "a", sourceId: APK, originalName: "Cowboy Bebop", russianName: "Ковбой Бибоп", year: 1998, description: "Сюжет.", status: "released" };
    await getPlatform().db.get().insert(cachedAnime).values({ sourceId: APK, animeId: "a", animeJson: JSON.stringify(old), cachedAt: 1 }).run();
    expect(await getCachedAnime(APK, "a")).toEqual(old);
  });

  it("leaves a title of any other source as stored", async () => {
    const other = { id: "a", sourceId: "yummy-anime", ...text };
    await cacheAnime("yummy-anime", "a", other);
    expect(await getCachedAnime("yummy-anime", "a")).toEqual(other);
  });
});

const media = (tracker: TrackerId, id: number, fields: Record<string, unknown> = {}, description: string | null = null) => Promise.all([
  writeMetadata("title", `${tracker}:${id}`, { id, malId: null, title: "Cowboy Bebop", altTitle: null, names: ["Cowboy Bebop", "COWBOY BEBOP: TV"], year: 1998, format: "TV", episodes: 26, coverUrl: "https://x/p.jpg", url: "", finished: true, ...fields }, DAY),
  writeMetadata("description", `${tracker}:${id}`, description, DAY),
]);
const link = (tracker: TrackerId, remoteId: number | null, linkedBy: "auto" | "user") =>
  getPlatform().db.get().insert(trackerLinks).values({ tracker, sourceId: APK, animeId: "a", remoteId, linkedBy, checkedAt: 1 }).run();
const shown = async () => mergeTitle((await getCachedAnime(APK, "a"))!, await titleSupplements(APK, "a"));

describe("what trackers add", () => {
  it("fills the gaps from the details of the linked title, asking no one", async () => {
    await store({ genres: ["Драма"] });
    await link("anilist", 1, "auto");
    await media("anilist", 1, {}, "Space.<br><br>\n<i>Jazz</i> &amp; more.");
    expect(await shown()).toEqual({ ...raw({ genres: ["Драма"] }), year: 1998, type: "tv", episodeCount: 26, status: "released", description: "Space.\n\nJazz & more.", synonyms: ["COWBOY BEBOP: TV"] });
    expect(request).not.toHaveBeenCalled();
  });

  it("has nothing for a title with no link, an empty link or no details kept", async () => {
    await store();
    expect(await titleSupplements(APK, "a")).toEqual([]);
    await link("mal", null, "auto");
    await link("anilist", 1, "user");
    expect(await titleSupplements(APK, "a")).toEqual([]);
    expect(request).not.toHaveBeenCalled();
  });

  it.each<[string, Partial<AnimeTitle>]>([["year", { year: 2023 }], ["format", { type: "movie" }]])("does not believe the app's own link when the %s says otherwise", async (_what, fields) => {
    await store(fields);
    await link("anilist", 1, "auto");
    await media("anilist", 1);
    expect(await titleSupplements(APK, "a")).toEqual([]);
  });

  it("believes a link made by hand, and still changes nothing the source said", async () => {
    await store({ year: 2023 });
    await link("anilist", 1, "user");
    await media("anilist", 1);
    expect(await shown()).toMatchObject({ year: 2023, type: "tv" });
  });

  it("puts a hand-made link first, then Shikimori, AniList, MAL", async () => {
    await store();
    for (const [tracker, by] of [["mal", "auto"], ["anilist", "user"], ["shikimori", "auto"]] as const) {
      await link(tracker, 1, by);
      await media(tracker, 1, {}, tracker);
    }
    expect((await titleSupplements(APK, "a")).map((item) => item.description)).toEqual(["anilist", "shikimori", "mal"]);
  });

  it("leaves a field two trackers disagree on", async () => {
    await store();
    await link("anilist", 1, "auto");
    await link("shikimori", 1, "auto");
    await media("anilist", 1, { episodes: 26 });
    await media("shikimori", 1, { episodes: 25 });
    const card = await shown();
    expect(card.episodeCount).toBeUndefined();
    expect(card).toMatchObject({ year: 1998, type: "tv" });
  });

  it("does not call a title out or over when the tracker only says it is not finished", async () => {
    await store();
    await link("anilist", 1, "user");
    await media("anilist", 1, { finished: false });
    expect((await shown()).status).toBeNull();
  });

  it("is for APK sources only", async () => {
    await cacheAnime("yummy-anime", "a", { ...raw(), sourceId: "yummy-anime" });
    await getPlatform().db.get().insert(trackerLinks).values({ tracker: "anilist", sourceId: "yummy-anime", animeId: "a", remoteId: 1, linkedBy: "user", checkedAt: 1 }).run();
    await media("anilist", 1);
    expect(await titleSupplements("yummy-anime", "a")).toEqual([]);
  });
});

const bebop: KitsuEntry = { id: "kitsu:1", name: "Cowboy Bebop", aliases: ["Cowboy Bebop"], animeType: "TV", releaseInfo: "1998-1999", runtime: "25 min", imdbRating: "8.2", genres: ["Space"], description: "In 2071." };

describe("what Kitsu adds", () => {
  const card = (fields: Partial<AnimeTitle>) => raw({ originalName: "Cowboy Bebop", ...fields });

  it("takes the one entry with the same name, year and type", () => {
    expect(kitsuFacts(card({ year: 1998, type: "tv" }), [bebop, { ...bebop, id: "kitsu:2", name: "Cowboy Bebop: The Movie", aliases: [] }])).toEqual({
      year: 1998, type: "tv", genres: ["Space"], description: "In 2071.", durationMinutes: 25, ratings: [{ source: "Kitsu", value: 8.2 }],
    });
    // The same entry in the answers to two searches is one entry.
    expect(kitsuFacts(card({}), [bebop, bebop])).not.toBeNull();
  });

  it.each<[string, Partial<AnimeTitle>, KitsuEntry[]]>([
    ["two entries fit", {}, [bebop, { ...bebop, id: "kitsu:2", animeType: "movie", releaseInfo: "2001" }]],
    ["a remake of another year", { year: 2021 }, [bebop]],
    ["a film of the same name", { type: "movie" }, [bebop]],
    ["another season", { originalName: "Cowboy Bebop Season 2" }, [bebop]],
    ["the franchise alone", { originalName: "Cowboy Bebop: The Real Folk Blues" }, [bebop]],
    ["nothing found", {}, []],
  ])("takes nothing: %s", (_why, fields, entries) => {
    expect(kitsuFacts(card(fields), entries)).toBeNull();
  });

  it("keeps the facts of the logo's own lookup, with no request more than it makes", async () => {
    await store({ year: 1998 });
    request.mockReset();
    request.mockResolvedValue({ status: 200, headers: {}, body: JSON.stringify({ metas: [{ ...bebop, logo: "https://a/l", background: "https://a/b" }] }) });
    await titleLogoFor(APK, "a", () => getCachedAnime(APK, "a"));
    expect(request).toHaveBeenCalledTimes(1);
    expect(await shown()).toMatchObject({ year: 1998, type: "tv", genres: ["Space"], durationMinutes: 25 });
    expect(request).toHaveBeenCalledTimes(1);
    // The source says another year now: the match was made for what it was before.
    await store({ year: 2021 });
    expect(await titleSupplements(APK, "a")).toEqual([]);
  });

  it("takes no facts from Cinemeta", async () => {
    await store();
    request.mockReset();
    request.mockImplementation(async ({ url }: { url: string }) => ({
      status: 200, headers: {},
      body: JSON.stringify({ metas: url.includes("cinemeta") ? [{ ...bebop, id: "tt1", imdb_id: "tt1", logo: "https://a/l", background: "https://a/b" }] : [] }),
    }));
    expect((await titleLogoFor(APK, "a", () => getCachedAnime(APK, "a")))?.url).toBe("https://a/l");
    expect(await titleSupplements(APK, "a")).toEqual([]);
  });

  it("comes after the trackers, and gives way once the source says it itself", async () => {
    await store();
    await link("shikimori", 1, "user");
    await media("shikimori", 1, {}, "Космос.");
    request.mockReset();
    request.mockResolvedValue({ status: 200, headers: {}, body: JSON.stringify({ metas: [{ ...bebop, logo: "https://a/l", background: "https://a/b" }] }) });
    await titleLogoFor(APK, "a", () => getCachedAnime(APK, "a"));
    expect(await shown()).toMatchObject({ description: "Космос.", genres: ["Space"] });
    await store({ description: "От источника.", genres: ["Драма"] });
    expect(await shown()).toMatchObject({ description: "От источника.", genres: ["Драма"], year: 1998 });
  });
});

it("keeps supplements out of the page's data, the cache, the library, syncing and a move to another source", async () => {
  await store();
  await link("anilist", 1, "user");
  await media("anilist", 1, {}, "FROM THE TRACKER");
  const runtime = {
    list: () => [],
    getById: async (sourceId: string, id: string) => withTitleFacts(raw({ id, sourceId })),
    getTitleCore: async () => withTitleFacts(raw()),
    getPlaybackGroups: async () => [],
  } as unknown as ExtensionRuntime;
  const api = createSourcesApi(runtime);
  const title = await api.getById(APK, "a", { extras: false });
  const supplements: TitleSupplement[] = await api.titleSupplements(APK, "a");
  expect(supplements[0].description).toBe("FROM THE TRACKER");
  expect(title).toEqual(raw());

  const db = getPlatform().db.get();
  await db.insert(library).values({ sourceId: APK, animeId: "a", category: "watching", addedAt: 1, animeJson: JSON.stringify(title) }).run();
  expect(JSON.stringify(await collectChanges(0))).not.toContain("FROM THE TRACKER");
  const pair: MigrationPair = { animeId: "a", target: raw({ id: "n", sourceId: "apk:2" }) };
  expect(await createSourceMigrationApi(runtime).apply(APK, "apk:2", [pair])).toMatchObject({ moved: 1 });
  const moved = await db.select().from(library).get();
  expect(moved).toMatchObject({ sourceId: "apk:2", animeId: "n" });
  expect(JSON.parse(moved!.animeJson)).toEqual(raw({ id: "n", sourceId: "apk:2" }));
  expect(JSON.stringify(await db.select().from(cachedAnime).all())).not.toContain("FROM THE TRACKER");
});
