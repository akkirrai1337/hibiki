// MyAnimeList/Shikimori live sync over a real migrated database (node:sqlite, as repositories.test.ts).
import { createHash } from "node:crypto";
import { readdirSync, readFileSync } from "node:fs";
import { DatabaseSync, type SQLInputValue } from "node:sqlite";
import { fileURLToPath } from "node:url";
import { drizzle } from "drizzle-orm/sqlite-proxy";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { AnimeTitle, TrackerMediaDetails } from "@shared/types";
import * as schema from "../db/schema";
import { library, trackerLinks, watchProgress } from "../db/schema";
import { applyMigrations, type MigrationJournal } from "../db/migrate";
import { installPlatform } from "../platform";
import type { Platform } from "../../platform/types";
import { TrackerNotFoundError, type TrackerEntry, type TrackerProvider } from "./provider";
import { shikimoriProvider } from "./providers/shikimori";

const request = vi.hoisted(() => vi.fn());
vi.mock("./http", () => ({ createJsonClient: () => request }));

vi.mock("../logger", () => ({ logger: { debug: vi.fn(), info: vi.fn(), warn: vi.fn(), error: vi.fn() } }));
const session = { accessToken: "token", user: { id: 7, name: "someone", avatarUrl: null }, syncOff: false };
vi.mock("./session", () => ({ sessionEpoch: () => 0, updateSession: async () => session, loadSession: async () => session }));
const aniListSearch = vi.fn(async (): Promise<unknown[]> => []);
vi.mock("./anilist", () => ({
  malIdOfAniList: vi.fn(async () => 1),
  searchMedia: (...args: unknown[]) => aniListSearch(...(args as [])),
  aniListNames: (media: { title: { romaji: string } }) => [media.title.romaji, "Ковбой Бибоп"],
  aniListYear: () => 1998,
}));
vi.mock("./oauth", () => ({
  TrackerSignedOutError: class extends Error {},
  emitTrackingChanged: vi.fn(),
  withToken: (_tracker: string, _provider: unknown, work: (token: string, viewerId: number) => Promise<unknown>) => work("token", 7),
}));

const { confirmLink, getLink, onEpisodeWatched, onLibraryChanged } = await import("./liveSync");

const migrationsDir = fileURLToPath(new URL("../db/migrations", import.meta.url));
const journal = JSON.parse(readFileSync(`${migrationsDir}/meta/_journal.json`, "utf-8")) as MigrationJournal;
const sqlByTag = Object.fromEntries(
  readdirSync(migrationsDir).filter((name) => name.endsWith(".sql")).map((name) => [name.replace(/\.sql$/, ""), readFileSync(`${migrationsDir}/${name}`, "utf-8")]),
);

async function freshDb() {
  const sqlite = new DatabaseSync(":memory:");
  const values = (sql: string, params: unknown[]) => sqlite.prepare(sql).all(...(params as SQLInputValue[])).map((row) => Object.values(row));
  const db = drizzle(async (sql, params, method) => {
    if (method === "run") {
      sqlite.prepare(sql).run(...(params as SQLInputValue[]));
      return { rows: [] };
    }
    const rows = values(sql, params);
    return { rows: method === "get" ? (rows[0] as unknown as unknown[]) : rows };
  }, { schema });
  await applyMigrations(journal, sqlByTag, { exec: async (sql) => void sqlite.exec(sql), values: async (sql) => values(sql, []) }, async (text) => createHash("sha256").update(text).digest("hex"));
  installPlatform({ db: { get: () => db } } as unknown as Platform);
  return db;
}

const bebop: TrackerMediaDetails = { id: 1, malId: 1, title: "Cowboy Bebop", altTitle: null, names: ["Cowboy Bebop"], year: 1998, format: "TV", episodes: 26, coverUrl: null, url: "", description: null };

function fakeProvider(entry: TrackerEntry | null = null) {
  const save = vi.fn(async () => undefined);
  const search = vi.fn(async () => [bebop]);
  const provider: TrackerProvider = {
    id: "mal",
    name: "MyAnimeList",
    idsAreMal: true,
    redirectUri: "hibiki://mal-auth",
    configured: () => true,
    authorizeUrl: () => "",
    parseRedirect: () => null,
    exchangeCode: vi.fn(),
    refreshTokens: vi.fn(),
    viewer: vi.fn(),
    media: vi.fn(async () => bebop),
    search,
    entry: vi.fn(async () => ({ media: bebop, entry })),
    save,
    library: vi.fn(),
  };
  return { provider, save, search };
}

const anime = { id: "651", sourceId: "src", russianName: "Ковбой Бибоп", englishName: "Cowboy Bebop", year: 1998, type: "tv" } as unknown as AnimeTitle;
const settle = () => new Promise((resolve) => setTimeout(resolve, 30));
type Db = Awaited<ReturnType<typeof freshDb>>;

async function addToLibrary(db: Db, category = "watching") {
  await db.insert(library).values({ sourceId: "src", animeId: "651", category, addedAt: 1, animeJson: JSON.stringify(anime) }).run();
}

async function watched(db: Db, episode: number) {
  await db.insert(watchProgress).values({ sourceId: "src", titleId: "651", episodeId: `e${episode}`, episodeNumber: episode, positionMs: 1, durationMs: 1, watched: true, updatedAt: 1 }).run();
}

let db: Db;
beforeEach(async () => {
  db = await freshDb();
  session.syncOff = false;
});

describe("MyAnimeList/Shikimori live sync", () => {
  it("reads Shikimori once for a linked episode and uses the live total for completion", async () => {
    await db.insert(trackerLinks).values({ tracker: "shikimori", sourceId: "src", animeId: "651", remoteId: 1, remoteTitle: "Cowboy Bebop", linkedBy: "user", checkedAt: 1 }).run();
    await watched(db, 27);
    const userRate = { id: "9", status: "watching", episodes: 25, score: 8 };
    request.mockResolvedValueOnce({ status: 200, data: { data: { animes: [{ id: "1", episodes: 26, userRate }] } } });
    const save = vi.fn(async () => undefined);
    void onEpisodeWatched({ ...shikimoriProvider, save }, "src", "651");
    await vi.waitFor(() => expect(save).toHaveBeenCalledWith("token", 7, 1, { progress: 26, status: "completed" }));
    expect(request).toHaveBeenCalledTimes(1);
    const [input] = request.mock.calls[0];
    expect(input.url).toBe("https://shikimori.io/api/graphql");
    expect(input.headers.Authorization).toBe("Bearer token");
    expect(JSON.parse(input.body)).toEqual({ query: expect.stringContaining("id episodes userRate { id status episodes score }"), variables: { ids: "1" } });
    expect(input.body).not.toContain("description");
  });

  it("links by the id an AniList link gives, with no search, and sends the category", async () => {
    await addToLibrary(db);
    await db.insert(trackerLinks).values({ tracker: "anilist", sourceId: "src", animeId: "651", remoteId: 1, remoteTitle: "Cowboy Bebop", linkedBy: "auto", checkedAt: 1 }).run();
    const { provider, save, search } = fakeProvider();
    void onLibraryChanged(provider, { sourceId: "src", animeId: "651", anime, previous: null, category: "watching" });
    await settle();
    expect(search).not.toHaveBeenCalled();
    expect(save).toHaveBeenCalledWith("token", 7, 1, { status: "watching" });
  });

  it("sends a finished episode forward only, for a title in the library", async () => {
    await addToLibrary(db);
    await db.insert(trackerLinks).values({ tracker: "mal", sourceId: "src", animeId: "651", remoteId: 1, remoteTitle: "Cowboy Bebop", linkedBy: "auto", checkedAt: 1 }).run();
    await watched(db, 3);
    const { provider, save } = fakeProvider({ status: "watching", progress: 5, score: null, updatedAt: null });
    void onEpisodeWatched(provider, "src", "651");
    await settle();
    expect(save).not.toHaveBeenCalled();

    const behind = fakeProvider({ status: "watching", progress: 1, score: null, updatedAt: null });
    void onEpisodeWatched(behind.provider, "src", "651");
    await settle();
    expect(behind.save).toHaveBeenCalledWith("token", 7, 1, { progress: 3 });
  });

  it("writes nothing for a title outside the library linked on its own", async () => {
    await db.insert(trackerLinks).values({ tracker: "mal", sourceId: "src", animeId: "651", remoteId: 1, remoteTitle: "Cowboy Bebop", linkedBy: "auto", checkedAt: 1 }).run();
    await watched(db, 3);
    const { provider, save } = fakeProvider();
    void onEpisodeWatched(provider, "src", "651");
    await settle();
    expect(save).not.toHaveBeenCalled();
  });

  it("sends episodes for a title outside the library once its entry was edited from the title page", async () => {
    await db.insert(trackerLinks).values({ tracker: "mal", sourceId: "src", animeId: "651", remoteId: 1, remoteTitle: "Cowboy Bebop", linkedBy: "auto", checkedAt: 1 }).run();
    await confirmLink("mal", "src", "651");
    await watched(db, 3);
    const { provider, save } = fakeProvider();
    void onEpisodeWatched(provider, "src", "651");
    await settle();
    expect(save).toHaveBeenCalledWith("token", 7, 1, expect.objectContaining({ progress: 3 }));
  });

  it("looks for a title outside the library when the dialog asks", async () => {
    const { provider } = fakeProvider();
    expect(await getLink(provider, "src", "651")).toBeNull();
    // Nothing kept to read names from: no match without names, so it stays unlinked - asked, not skipped.
    expect(await getLink(provider, "src", "651", true)).toBeNull();
  });

  it("sends a picked category and the episodes behind in one write, the category kept", async () => {
    await addToLibrary(db);
    await db.insert(trackerLinks).values({ tracker: "mal", sourceId: "src", animeId: "651", remoteId: 1, remoteTitle: "Cowboy Bebop", linkedBy: "auto", checkedAt: 1 }).run();
    await watched(db, 5);
    const { provider, save } = fakeProvider({ status: "watching", progress: 1, score: null, updatedAt: null });
    void onLibraryChanged(provider, { sourceId: "src", animeId: "651", anime, previous: "watching", category: "dropped" });
    await settle();
    expect(save).toHaveBeenCalledTimes(1);
    expect(save).toHaveBeenCalledWith("token", 7, 1, { status: "dropped", progress: 5 });
  });

  it("does not search by name when the lookup by a known id failed for the network", async () => {
    await addToLibrary(db);
    await db.insert(trackerLinks).values({ tracker: "anilist", sourceId: "src", animeId: "651", remoteId: 1, remoteTitle: "Cowboy Bebop", linkedBy: "auto", checkedAt: 1 }).run();
    const { provider, search, save } = fakeProvider();
    provider.media = vi.fn(async () => { throw new Error("timeout"); });
    void onLibraryChanged(provider, { sourceId: "src", animeId: "651", anime, previous: null, category: "watching" });
    await settle();
    expect(search).not.toHaveBeenCalled();
    expect(save).not.toHaveBeenCalled();
    const row = await db.select().from(trackerLinks).all();
    expect(row.filter((item) => item.tracker === "mal")).toEqual([]);
  });

  it("searches by name when the service says there is no title under the id", async () => {
    await addToLibrary(db);
    await db.insert(trackerLinks).values({ tracker: "anilist", sourceId: "src", animeId: "651", remoteId: 1, remoteTitle: "Cowboy Bebop", linkedBy: "auto", checkedAt: 1 }).run();
    const { provider, search } = fakeProvider();
    provider.media = vi.fn(async () => { throw new TrackerNotFoundError("no such title"); });
    expect((await getLink(provider, "src", "651"))?.media.id).toBe(1);
    expect(search).toHaveBeenCalled();
  });

  it("keeps a link picked by hand while a search was running", async () => {
    await addToLibrary(db);
    const { provider, search } = fakeProvider();
    search.mockImplementationOnce(async () => {
      await db.insert(trackerLinks).values({ tracker: "mal", sourceId: "src", animeId: "651", remoteId: 2, remoteTitle: "Cowboy Bebop: The Movie", linkedBy: "user", checkedAt: 1 }).run();
      return [bebop];
    });
    await getLink(provider, "src", "651", true);
    const row = (await db.select().from(trackerLinks).all()).find((item) => item.tracker === "mal");
    expect(row).toMatchObject({ remoteId: 2, linkedBy: "user" });
  });

  it("does not ask again and again when the source counts more episodes than the service", async () => {
    await addToLibrary(db);
    await db.insert(trackerLinks).values({ tracker: "mal", sourceId: "src", animeId: "651", remoteId: 1, remoteTitle: "Cowboy Bebop", linkedBy: "auto", checkedAt: 1 }).run();
    await watched(db, 27);
    const { provider, save } = fakeProvider({ status: "completed", progress: 26, score: null, updatedAt: null });
    await getLink(provider, "src", "651");
    await settle();
    expect(provider.entry).toHaveBeenCalledTimes(1);
    expect(save).not.toHaveBeenCalled();
  });

  it("sends nothing when syncing is turned off while a push is on its way", async () => {
    await addToLibrary(db);
    await db.insert(trackerLinks).values({ tracker: "mal", sourceId: "src", animeId: "651", remoteId: 1, remoteTitle: "Cowboy Bebop", linkedBy: "auto", checkedAt: 1 }).run();
    await watched(db, 3);
    const { provider, save } = fakeProvider();
    provider.entry = vi.fn(async () => {
      session.syncOff = true;
      return { media: bebop, entry: null };
    });
    void onEpisodeWatched(provider, "src", "651");
    await settle();
    expect(save).not.toHaveBeenCalled();
  });

  it("writes nothing while syncing is off", async () => {
    session.syncOff = true;
    await addToLibrary(db);
    await watched(db, 3);
    const { provider, save } = fakeProvider();
    void onLibraryChanged(provider, { sourceId: "src", animeId: "651", anime, previous: null, category: "watching" });
    await settle();
    expect(save).not.toHaveBeenCalled();
  });

  it("does not link again a title unlinked by hand", async () => {
    await addToLibrary(db);
    await db.insert(trackerLinks).values({ tracker: "mal", sourceId: "src", animeId: "651", remoteId: null, remoteTitle: null, linkedBy: "user", checkedAt: 1 }).run();
    const { provider, search } = fakeProvider();
    expect(await getLink(provider, "src", "651")).toBeNull();
    expect(search).not.toHaveBeenCalled();
  });

  it("finds the shared id through AniList's search for a title a source names in Russian only", async () => {
    aniListSearch.mockResolvedValueOnce([{ id: 1, idMal: 1, title: { romaji: "Cowboy Bebop" }, format: "TV" }]);
    await db.insert(library).values({ sourceId: "src", animeId: "651", category: "watching", addedAt: 1, animeJson: JSON.stringify({ ...anime, englishName: "Ковбой Бибоп" }) }).run();
    const { provider, search } = fakeProvider();
    const link = await getLink(provider, "src", "651");
    expect(search).not.toHaveBeenCalled();
    expect(link?.media.id).toBe(1);
  });

  it("links by name on a sure match when nothing else knows the id", async () => {
    await addToLibrary(db);
    const { provider, search } = fakeProvider();
    const link = await getLink(provider, "src", "651");
    expect(search).toHaveBeenCalled();
    expect(link?.media.id).toBe(1);
  });
});
