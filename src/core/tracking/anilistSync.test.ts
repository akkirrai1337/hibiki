// AniList's live sync and import from the library hooks and the tracking API down to the GraphQL requests, over
// a real migrated database and a small stand-in for AniList's server.
import { createHash } from "node:crypto";
import { readdirSync, readFileSync } from "node:fs";
import { DatabaseSync, type SQLInputValue } from "node:sqlite";
import { fileURLToPath } from "node:url";
import { drizzle } from "drizzle-orm/sqlite-proxy";
import { afterAll, beforeEach, describe, expect, it, vi } from "vitest";
import type { AnimeTitle, LibraryCategory } from "@shared/types";
import * as schema from "../db/schema";
import { library, trackerLinks, watchProgress } from "../db/schema";
import { applyMigrations, type MigrationJournal } from "../db/migrate";
import { installPlatform } from "../platform";
import type { Platform } from "../../platform/types";
import { createTrackingApi } from "../api/tracking";
import { onEpisodeWatched, onLibraryChanged } from "./hooks";
import { resetPendingForTests, takeDue } from "./pendingSync";
import { loadSession, saveSession, updateSession } from "./session";

vi.mock("../logger", () => ({ logger: { debug: vi.fn(), info: vi.fn(), warn: vi.fn(), error: vi.fn() } }));

// The client spaces its requests out by 700 ms; nothing here needs the wait.
const realSetTimeout = globalThis.setTimeout;
vi.spyOn(globalThis, "setTimeout").mockImplementation(((work: () => void) => realSetTimeout(work, 0)) as typeof setTimeout);
afterAll(() => vi.restoreAllMocks());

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
  return db;
}

const bebop = { id: 11, idMal: 1, title: { romaji: "Cowboy Bebop", english: "Cowboy Bebop" }, synonyms: [], seasonYear: 1998, format: "TV", episodes: 26, siteUrl: "https://anilist.co/anime/11" };

interface Server {
  entry: { id: number; status: string; progress: number; score?: number } | null;
  favourite: boolean;
  fail: null | "network" | "token";
  onRead: () => void;
  /** The account's lists and favourites, when a test needs more than the one title. */
  list: Array<{ status: string; media: object }> | null;
  favourites: object[] | null;
  /** Shikimori's public names, by MyAnimeList id. */
  russian: Record<number, string>;
  requests: Array<{ kind: string; token: string | undefined; variables: Record<string, unknown> }>;
}
let server: Server;

function answer(query: string, variables: Record<string, unknown>): { kind: string; data: unknown } {
  if (query.includes("SaveMediaListEntry")) {
    const set = Object.fromEntries(Object.entries({ status: variables.status, progress: variables.progress }).filter(([, value]) => value !== undefined));
    server.entry = { ...(server.entry ?? { id: 5, status: "CURRENT", progress: 0 }), ...set };
    return { kind: "save", data: { SaveMediaListEntry: server.entry } };
  }
  if (query.includes("DeleteMediaListEntry")) {
    server.entry = null;
    return { kind: "delete", data: { DeleteMediaListEntry: { deleted: true } } };
  }
  if (query.includes("ToggleFavourite")) {
    server.favourite = !server.favourite;
    return { kind: "favourite", data: { ToggleFavourite: {} } };
  }
  if (query.includes("search:")) return { kind: "search", data: { Page: { media: [bebop] } } };
  if (query.includes("MediaListCollection")) return { kind: "list", data: { MediaListCollection: { lists: [{ entries: server.list ?? [{ ...(server.entry ?? { status: "CURRENT", progress: 0 }), media: bebop }] }] } } };
  if (query.includes("favourites")) return { kind: "favourites", data: { User: { favourites: { anime: { nodes: server.favourites ?? (server.favourite ? [bebop] : []) } } } } };
  if (query.includes("Media(")) {
    server.onRead();
    return { kind: "read", data: { Media: { ...bebop, isFavourite: server.favourite, mediaListEntry: server.entry, description: "Space." } } };
  }
  throw new Error(`unexpected query: ${query}`);
}

type Db = Awaited<ReturnType<typeof freshDb>>;
let db: Db;
const files = new Map<string, string>();
const emitted: string[] = [];
// The source an import looks titles up on.
const source = { search: vi.fn(async (_query: string): Promise<AnimeTitle[]> => []), getById: vi.fn(async (_id: string): Promise<AnimeTitle> => anime) };

installPlatform({
  db: { get: () => db },
  paths: { userData: "data" },
  files: {
    join: (...parts: string[]) => parts.join("/"),
    exists: async (path: string) => files.has(path),
    readText: async (path: string) => files.get(path) ?? "",
    writeText: async (path: string, text: string) => void files.set(path, text),
    mkdir: async () => undefined,
    remove: async (path: string) => void files.delete(path),
  },
  secureStore: { isAvailable: async () => false },
  events: { emit: (channel: string) => void emitted.push(channel) },
  http: {
    request: async (request: { url: string; body: string; headers: Record<string, string> }) => {
      if (request.url.startsWith("https://shikimori.one/api/v1/animes?ids=")) {
        const ids = new URL(request.url).searchParams.get("ids")!.split(",").map(Number);
        const known = ids.filter((id) => server.russian[id]).map((id) => ({ id, name: "", russian: server.russian[id] }));
        return { status: 200, headers: {}, body: JSON.stringify(known) };
      }
      const { query, variables } = JSON.parse(request.body) as { query: string; variables: Record<string, unknown> };
      if (server.fail === "network") throw new Error("offline");
      if (server.fail === "token") return { status: 401, headers: {}, body: JSON.stringify({ errors: [{ message: "Invalid token", status: 401 }] }) };
      const { kind, data } = answer(query, variables);
      server.requests.push({ kind, token: request.headers.Authorization, variables });
      return { status: 200, headers: {}, body: JSON.stringify({ data }) };
    },
  },
} as unknown as Platform);

const api = createTrackingApi({ search: (_source, { query }) => source.search(query), getById: (_source, id) => source.getById(id) });

const anime = { id: "651", sourceId: "src", englishName: "Cowboy Bebop", year: 1998, type: "tv" } as unknown as AnimeTitle;
const settle = () => new Promise((resolve) => realSetTimeout(resolve, 80));
const kinds = () => server.requests.map((request) => request.kind);
const saved = () => server.requests.filter((request) => request.kind === "save").map(({ variables }) => variables);

async function addToLibrary(category: LibraryCategory = "watching", title: AnimeTitle = anime) {
  await db.insert(library).values({ sourceId: "src", animeId: "651", category, addedAt: 1, animeJson: JSON.stringify(title) }).run();
}
async function link(linkedBy: "auto" | "user" = "auto", remoteId: number | null = 11, checkedAt = 1) {
  await db.insert(trackerLinks).values({ tracker: "anilist", sourceId: "src", animeId: "651", remoteId, remoteTitle: "Cowboy Bebop", linkedBy, checkedAt }).run();
}
async function watched(episode: number) {
  await db.insert(watchProgress).values({ sourceId: "src", titleId: "651", episodeId: `e${episode}`, episodeNumber: episode, positionMs: 1, durationMs: 1, watched: true, updatedAt: 1 }).run();
}
const linkRow = async () => (await db.select().from(trackerLinks).all()).find((row) => row.tracker === "anilist");
const change = (previous: LibraryCategory | null, category: LibraryCategory | null, title: AnimeTitle | null = anime) =>
  onLibraryChanged({ sourceId: "src", animeId: "651", anime: title, previous, category });

beforeEach(async () => {
  db = await freshDb();
  files.clear();
  resetPendingForTests();
  server = { entry: null, favourite: false, fail: null, onRead: () => undefined, list: null, favourites: null, russian: {}, requests: [] };
  emitted.length = 0;
  source.search.mockReset().mockResolvedValue([]);
  source.getById.mockReset().mockResolvedValue(anime);
  await saveSession("anilist", { accessToken: "token", expiresAt: Date.now() + 86_400_000, user: { id: 7, name: "someone", avatarUrl: null } });
});

describe("AniList live sync", () => {
  it("finds a title by name, links it and sends the category, with the account's token", async () => {
    await addToLibrary();
    change(null, "watching");
    await settle();
    expect(await linkRow()).toMatchObject({ remoteId: 11, remoteTitle: "Cowboy Bebop", linkedBy: "auto" });
    expect(saved()).toEqual([{ mediaId: 11, status: "CURRENT" }]);
    expect(server.requests.every((request) => request.token === "Bearer token")).toBe(true);
  });

  it("searches by name even when another service's link gives a shared id", async () => {
    await addToLibrary();
    await db.insert(trackerLinks).values({ tracker: "mal", sourceId: "src", animeId: "651", remoteId: 1, remoteTitle: "Cowboy Bebop", linkedBy: "auto", checkedAt: 1 }).run();
    change(null, "watching");
    await settle();
    expect(kinds()[0]).toBe("search");
    expect(await linkRow()).toMatchObject({ remoteId: 11 });
  });

  it("does not search by a Russian name alone", async () => {
    const russian = { id: "651", sourceId: "src", russianName: "Ковбой Бибоп" } as unknown as AnimeTitle;
    await addToLibrary("watching", russian);
    change(null, "watching", russian);
    await settle();
    expect(server.requests).toEqual([]);
    expect(await linkRow()).toBeUndefined();
  });

  it("does not search again soon after a search that found nothing, nor for a title unlinked by hand", async () => {
    await addToLibrary();
    await link("auto", null, Date.now());
    change(null, "watching");
    await settle();
    await db.delete(trackerLinks).run();
    await link("user", null);
    change(null, "watching");
    await settle();
    expect(server.requests).toEqual([]);
  });

  it("sends the category and the episodes behind in one write", async () => {
    await addToLibrary("dropped");
    await link();
    await watched(5);
    server.entry = { id: 5, status: "CURRENT", progress: 1 };
    change("watching", "dropped");
    await settle();
    expect(saved()).toEqual([{ mediaId: 11, status: "DROPPED", progress: 5 }]);
  });

  it("sends finished episodes forward only, for a title in the library or linked by hand", async () => {
    await link();
    await watched(3);
    onEpisodeWatched("src", "651");
    await settle();
    expect(server.requests).toEqual([]);

    await addToLibrary();
    server.entry = { id: 5, status: "CURRENT", progress: 4 };
    onEpisodeWatched("src", "651");
    await settle();
    expect(saved()).toEqual([]);

    server.entry = { id: 5, status: "CURRENT", progress: 1 };
    onEpisodeWatched("src", "651");
    await settle();
    expect(saved()).toEqual([{ mediaId: 11, progress: 3 }]);
  });

  it("puts a title moved to favourites among the favourites, with no status", async () => {
    await addToLibrary("favorite");
    await link();
    change("watching", "favorite");
    await settle();
    expect(kinds()).toEqual(["read", "favourite"]);
    expect(server.favourite).toBe(true);
    change(null, "favorite");
    await settle();
    expect(server.favourite).toBe(true);
  });

  it("takes a title leaving favourites out of them and sends its category", async () => {
    await addToLibrary("completed");
    await link();
    server.favourite = true;
    change("favorite", "completed");
    await settle();
    expect(kinds()).toEqual(["read", "favourite", "save"]);
    expect(server.favourite).toBe(false);
    expect(saved()).toEqual([{ mediaId: 11, status: "COMPLETED", progress: 26 }]);
  });

  it("leaves a favourite set on the site alone", async () => {
    await addToLibrary();
    await link();
    server.favourite = true;
    change("planned", "watching");
    await settle();
    expect(kinds()).toEqual(["read", "save"]);
  });

  it("writes nothing while syncing is off, signed out or the token ran out", async () => {
    await addToLibrary();
    await link();
    await updateSession("anilist", { syncOff: true });
    change(null, "watching");
    await settle();
    await saveSession("anilist", {});
    change(null, "watching");
    await settle();
    expect(server.requests).toEqual([]);
    await saveSession("anilist", { accessToken: "token", expiresAt: Date.now() - 1, user: { id: 7, name: "someone", avatarUrl: null } });
    change(null, "watching");
    await settle();
    expect(server.requests).toEqual([]);
    expect((await loadSession("anilist")).needsSignIn).toBe(true);
  });

  it("uses a token to its last minutes: there is nothing to renew it with", async () => {
    await addToLibrary();
    await link();
    await updateSession("anilist", { expiresAt: Date.now() + 60_000 });
    change(null, "watching");
    await settle();
    expect(saved()).toHaveLength(1);
  });

  it("keeps a push that failed for the network, and asks to sign in after a refused token", async () => {
    await addToLibrary();
    await link();
    server.fail = "network";
    change(null, "watching");
    await settle();
    expect(await takeDue(Date.now() + 3_600_000)).toMatchObject([{ tracker: "anilist", animeId: "651", category: "watching" }]);
    expect((await loadSession("anilist")).needsSignIn).toBeFalsy();

    resetPendingForTests();
    server.fail = "token";
    change(null, "watching");
    await settle();
    expect(await takeDue(Date.now() + 3_600_000)).toEqual([]);
    expect((await loadSession("anilist")).needsSignIn).toBe(true);
  });
});

describe("AniList through the tracking API", () => {
  it("shows the link with the favourite and catches up the episodes behind", async () => {
    await addToLibrary();
    await link();
    await watched(3);
    server.entry = { id: 5, status: "CURRENT", progress: 1, score: 8 };
    server.favourite = true;
    expect(await api.getLink("anilist", "src", "651")).toMatchObject({
      tracker: "anilist", linkedBy: "auto", media: { id: 11, title: "Cowboy Bebop", episodes: 26 }, entry: { status: "watching", progress: 1, favourite: true, score: 8 },
    });
    await settle();
    expect(saved()).toEqual([{ mediaId: 11, progress: 3 }]);
  });

  it("shows a favourite that is on no list", async () => {
    await link("user");
    server.favourite = true;
    expect((await api.getLink("anilist", "src", "651"))?.entry).toEqual({ status: null, progress: 0, favourite: true, score: null });
  });

  it("links by hand, sending what the library has, and unlinks for good", async () => {
    await addToLibrary("planned");
    expect(await api.setLink("anilist", "src", "651", 11)).toMatchObject({ linkedBy: "user", media: { id: 11 }, entry: { status: "planned" } });
    expect(saved()).toEqual([{ mediaId: 11, status: "PLANNING" }]);
    expect(await api.setLink("anilist", "src", "651", null)).toBeNull();
    expect(await linkRow()).toMatchObject({ remoteId: null, linkedBy: "user" });
  });

  it("sets a favourite once and takes a title off the list", async () => {
    await link();
    server.entry = { id: 5, status: "CURRENT", progress: 1 };
    expect((await api.setFavourite("anilist", "src", "651", true))?.entry).toMatchObject({ favourite: true, progress: 1 });
    await api.setFavourite("anilist", "src", "651", true);
    expect(kinds().filter((kind) => kind === "favourite")).toHaveLength(1);
    expect(await api.removeFromList("anilist", "src", "651")).toBeNull();
    expect(server.requests.find((request) => request.kind === "delete")?.variables).toEqual({ id: 5 });
    expect(await linkRow()).toMatchObject({ remoteId: null, linkedBy: "user" });
  });

  it("searches with the spaces around the words dropped", async () => {
    expect(await api.search("anilist", "  bebop ")).toMatchObject([{ id: 11, title: "Cowboy Bebop", year: 1998 }]);
    expect(server.requests[0].variables).toEqual({ q: "bebop", perPage: 12 });
  });

  it("reads the list with favourites, a title's card, and saves an edit by hand", async () => {
    server.entry = { id: 5, status: "CURRENT", progress: 2 };
    server.favourite = true;
    expect(await api.list("anilist")).toMatchObject([{ tracker: "anilist", mediaId: 11, malId: 1, status: "watching", progress: 2, favourite: true }]);
    expect(await api.media("anilist", 11)).toMatchObject({ id: 11, malId: 1, description: "Space." });
    await api.saveEntry("anilist", 11, { progressDelta: 1 });
    expect(saved()).toEqual([{ mediaId: 11, progress: 3 }]);
  });

  it("asks to sign in again when a refused token stops the list", async () => {
    server.fail = "token";
    await expect(api.list("anilist")).rejects.toThrow();
    expect((await loadSession("anilist")).needsSignIn).toBe(true);
    expect(await api.account("anilist")).toMatchObject({ needsSignIn: true, user: { name: "someone" } });
  });
});

describe("AniList import", () => {
  const titan = { id: 22, idMal: 2, title: { romaji: "Shingeki no Kyojin", english: "Attack on Titan", userPreferred: "Attack on Titan" }, synonyms: [], seasonYear: 2013, format: "TV", episodes: 25 };
  const onSource = (id: string, names: Partial<AnimeTitle>) => ({ id, sourceId: "src", ...names }) as unknown as AnimeTitle;
  const rows = async () => (await db.select().from(library).all()).map(({ animeId, category }) => ({ animeId, category }));
  const run = () => api.importLibrary("anilist", "src");

  it("finds a title by its name and the year its page gives, adds it and links it", async () => {
    server.list = [{ status: "PAUSED", media: bebop }];
    source.search.mockResolvedValue([onSource("651", { englishName: "Cowboy Bebop" })]);
    expect(await run()).toEqual({ added: 1, updated: 0, unmatched: [], failed: 0 });
    expect(source.getById).toHaveBeenCalledWith("651");
    expect(await rows()).toEqual([{ animeId: "651", category: "on_hold" }]);
    expect(await linkRow()).toMatchObject({ animeId: "651", remoteId: 11, linkedBy: "auto" });
    expect(emitted).toContain("tracking:changed");
    expect(saved()).toEqual([]);
  });

  it("searches by the romaji name first, then by the English one", async () => {
    server.list = [{ status: "CURRENT", media: titan }];
    source.search.mockImplementation(async (query) => (query === "Attack on Titan" ? [onSource("7", { englishName: "Attack on Titan", year: 2013, type: "tv" })] : []));
    expect(await run()).toMatchObject({ added: 1 });
    expect(source.search.mock.calls.map(([query]) => query).slice(0, 2)).toEqual(["Shingeki no Kyojin", "Attack on Titan"]);
  });

  it("brings a favourite that is on no list into favourites, and a listed one by its status", async () => {
    server.list = [{ status: "COMPLETED", media: titan }];
    server.favourites = [titan, bebop];
    source.search.mockImplementation(async (query) =>
      query === "Cowboy Bebop" ? [onSource("651", { englishName: query, year: 1998 })] : query === "Attack on Titan" ? [onSource("7", { englishName: query, year: 2013 })] : []);
    await run();
    expect(await rows()).toEqual(expect.arrayContaining([{ animeId: "651", category: "favorite" }, { animeId: "7", category: "completed" }]));
  });

  it("moves a title linked before to the list's category, with no search", async () => {
    await addToLibrary("planned");
    await link();
    server.list = [{ status: "COMPLETED", media: bebop }];
    expect(await run()).toEqual({ added: 0, updated: 1, unmatched: [], failed: 0 });
    expect(await rows()).toEqual([{ animeId: "651", category: "completed" }]);
    expect(source.search).not.toHaveBeenCalled();
    expect(source.getById).not.toHaveBeenCalled();
  });

  it("puts back a linked title from what the app keeps of it, without asking the source", async () => {
    await link();
    await db.insert(schema.cachedAnime).values({ sourceId: "src", animeId: "651", animeJson: JSON.stringify(anime), cachedAt: 1 }).run();
    server.list = [{ status: "CURRENT", media: bebop }];
    expect(await run()).toMatchObject({ added: 1, failed: 0 });
    expect(source.getById).not.toHaveBeenCalled();
  });

  it("leaves a link picked by hand alone", async () => {
    await link("user", 99);
    server.list = [{ status: "CURRENT", media: bebop }];
    source.search.mockResolvedValue([onSource("651", { englishName: "Cowboy Bebop", year: 1998 })]);
    expect(await run()).toMatchObject({ added: 1 });
    expect(await linkRow()).toMatchObject({ remoteId: 99, linkedBy: "user" });
  });

  it("names what it did not find as AniList shows it, and counts what failed", async () => {
    server.list = [{ status: "CURRENT", media: titan }, { status: "CURRENT", media: bebop }];
    source.search.mockImplementation(async (query) => {
      if (query === "Cowboy Bebop") throw new Error("down");
      return [];
    });
    expect(await run()).toEqual({ added: 0, updated: 0, unmatched: ["Attack on Titan"], failed: 1 });
  });

  it("finds a title a source names in Russian only, by Shikimori's name", async () => {
    server.list = [{ status: "CURRENT", media: titan }];
    server.russian[2] = "Атака титанов";
    source.search.mockImplementation(async (query) => (query === "Атака титанов" ? [onSource("7", { russianName: query, year: 2013 })] : []));
    expect(await run()).toMatchObject({ added: 1, unmatched: [] });
  });

  it("does not let two entries of the list land on one title of the source", async () => {
    const again = { ...bebop, id: 12, idMal: 3 };
    server.list = [{ status: "COMPLETED", media: bebop }, { status: "PLANNING", media: again }];
    source.search.mockResolvedValue([onSource("651", { englishName: "Cowboy Bebop", year: 1998 })]);
    expect(await run()).toEqual({ added: 1, updated: 0, unmatched: ["Cowboy Bebop"], failed: 0 });
  });
});
