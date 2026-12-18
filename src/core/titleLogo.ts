// A title's logo (the stylised wordmark a streaming service puts where a plain heading would be), from
// the public metadata catalogs of Stremio's addons - no key, no account:
//   1. the Kitsu anime addon (anime-kitsu.strem.fun): knows an anime under all its names, so the title
//      is matched strictly, like AniSkip matches on AniList; and
//   2. Cinemeta (v3-cinemeta.strem.io), for everything that is not an anime (films and series of any
//      source) and for anime the first does not know.
// Both hand out the logo itself (a fanart.tv / metahub image) in the title's metadata. They are
// public infrastructure, not a documented API: if either changes or goes away the title page simply
// keeps its text heading, which is also what a title without a logo gets.
import type { AnimeTitle, AnimeType, TitleLogo } from "@shared/types";
import { clearMetadata, DAY, readMetadata, writeMetadata } from "./metadata";
import { rememberKitsu } from "./titleSupplements";
import { cacheHit } from "./traffic";
import { getPlatform } from "./platform";
import { anilistFormatToType, normalizeTitleForMatch, pickConfident, searchQueriesFor, trackerNamesOf } from "./tracking/matching";

const KITSU_ADDON = "https://anime-kitsu.strem.fun";
const CINEMETA = "https://v3-cinemeta.strem.io";
const REQUEST_TIMEOUT_MS = 8_000;
/** The bar for a name match on the Kitsu addon: the same as AniSkip's. */
const MATCH = 0.8;

interface Meta {
  id?: string;
  name?: string;
  aliases?: string[];
  releaseInfo?: string;
  year?: string | number;
  type?: string;
  animeType?: string;
  imdb_id?: string;
  logo?: string;
  background?: string;
  // Facts, of the Kitsu addon's entries only (titleSupplements.ts).
  description?: string;
  runtime?: string;
  imdbRating?: string | number;
  genres?: string[];
}

/** The four-digit year a catalog entry came out ("2023", "2023–", "2023-2024"), or null. */
export function metaYear(meta: Pick<Meta, "releaseInfo" | "year">): number | null {
  const year = Number(String(meta.releaseInfo ?? meta.year ?? "").slice(0, 4));
  return Number.isInteger(year) && year > 1800 ? year : null;
}

function parseMetas(body: string): Meta[] {
  const parsed = JSON.parse(body) as { metas?: Meta[] };
  if (!Array.isArray(parsed.metas)) throw new Error("Invalid art catalog");
  return parsed.metas;
}

const httpsUrl = (value: unknown): string | null =>
  typeof value === "string" && /^https?:\/\//.test(value) ? value.replace(/^http:\/\//, "https://") : null;

/** The logo and the wide background of a metadata answer, always https; null for either that is missing. */
export function parseArt(body: string): { logo: string | null; background: string | null } {
  try {
    const meta = (JSON.parse(body) as { meta?: Meta }).meta;
    return { logo: httpsUrl(meta?.logo), background: httpsUrl(meta?.background) };
  } catch {
    return { logo: null, background: null };
  }
}

/** A logo URL from a metadata answer, always https. */
export function parseLogo(body: string): string | null {
  return parseArt(body).logo;
}

/** The Kitsu addon's entry that is this title, by name, year and type, or null. */
export function pickKitsuMatch(anime: Pick<AnimeTitle, "englishName" | "originalName" | "synonyms" | "russianName" | "year" | "type">, metas: Meta[]): Meta | null {
  const names = [...trackerNamesOf(anime), ...(anime.russianName ? [anime.russianName] : [])];
  if (names.length === 0) return null;
  const candidates = metas
    .filter((meta) => typeof meta.id === "string")
    .map((meta) => ({
      key: meta,
      comparable: { names: [meta.name, ...(meta.aliases ?? [])].filter((name): name is string => typeof name === "string"), year: metaYear(meta), type: anilistFormatToType(meta.animeType?.toUpperCase()) },
    }));
  return pickConfident({ names, year: anime.year ?? null, type: anime.type ?? null }, candidates, MATCH)?.key ?? null;
}

/** What follows a show's own name in the name of a later part of it ("... 3", "... Season 2", "... Part 2"). */
const CONTINUATION = /^(?:\d|season\b|part\b|cour\b|final\b)/;

/** Whether `wanted` is the show `offered` or a later season or part of it - and not another show whose name merely starts alike. */
function sameShow(wanted: string, offered: string): boolean {
  const w = normalizeTitleForMatch(wanted);
  const o = normalizeTitleForMatch(offered);
  return w === o || (w.startsWith(`${o} `) && CONTINUATION.test(w.slice(o.length + 1)));
}

/**
 * The Cinemeta entry that is this title, or null. Cinemeta answers in English whatever the query was
 * written in, so a title known only by a Russian name cannot be checked by name: then the year decides
 * (a film within one of ours; a series not started after our season) and Cinemeta's own order of
 * relevance picks. With an English or original name the name must match as well.
 */
export function pickCinemetaMatch(anime: Pick<AnimeTitle, "englishName" | "originalName" | "synonyms" | "year" | "type">, metas: Meta[], kind: "movie" | "series"): Meta | null {
  const names = trackerNamesOf(anime);
  const year = anime.year ?? null;
  const fits = metas.filter((meta) => {
    if (typeof meta.imdb_id !== "string") return false;
    const started = metaYear(meta);
    if (year == null || started == null) return true;
    return kind === "movie" ? Math.abs(started - year) <= 1 : started <= year + 1;
  });
  if (names.length === 0) return year == null ? null : (fits[0] ?? null);
  return fits.find((meta) => typeof meta.name === "string" && names.some((name) => sameShow(name, meta.name as string))) ?? null;
}

async function getJson(url: string): Promise<string> {
  // Persist only public GET responses with validators. The query itself isn't a cache key.
  const hash = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(url));
  const key = Array.from(new Uint8Array(hash), b => b.toString(16).padStart(2, "0")).join("");
  const saved = await readMetadata<{ body: string; etag?: string; modified?: string }>("art-http", key);
  const headers: Record<string, string> = { Accept: "application/json" };
  if (saved?.value.etag) headers["If-None-Match"] = saved.value.etag;
  if (saved?.value.modified) headers["If-Modified-Since"] = saved.value.modified;
  const response = await getPlatform().http.request({ url, method: "GET", headers, timeoutMs: REQUEST_TIMEOUT_MS });
  if (response.status === 304 && saved) return saved.value.body;
  if (response.status !== 200) throw new Error(`${new URL(url).host}: http ${response.status}`);
  const etag = response.headers?.etag?.[0];
  const modified = response.headers?.["last-modified"]?.[0];
  if ((etag || modified) && response.body.length <= 256_000 && !/no-store|private/i.test(response.headers["cache-control"]?.join() ?? "")) {
    JSON.parse(response.body);
    await writeMetadata("art-http", key, { body: response.body, etag, modified }, 90 * DAY);
  } else if (saved) await clearMetadata("art-http", key);
  return response.body;
}

const encode = (query: string) => encodeURIComponent(query);

type Art = ReturnType<typeof parseArt>;

function kindsFor(type: AnimeType | null | undefined): Array<"movie" | "series"> {
  const normalized = type?.trim().toLowerCase();
  if (normalized === "movie") return ["movie"];
  if (normalized === "tv" || normalized === "ova" || normalized === "ona" || normalized === "special") return ["series"];
  return ["series", "movie"];
}

type Reference = { catalog: "kitsu" | "cinemeta"; kind: "series" | "movie"; id: string };
type SavedArt = { logo: TitleLogo | null; failed?: boolean };
const pending = new Map<string, Promise<TitleLogo | null>>();

async function details(ref: Reference, match?: Meta): Promise<Art> {
  const logo = httpsUrl(match?.logo);
  const background = httpsUrl(match?.background);
  if (logo && background) return { logo, background };
  const base = ref.catalog === "kitsu" ? KITSU_ADDON : CINEMETA;
  const body = await getJson(`${base}/meta/${ref.kind}/${encode(ref.id)}.json`);
  if (!JSON.parse(body)?.meta) throw new Error("Invalid art metadata");
  const art = parseArt(body);
  return { logo: art.logo ?? logo, background: art.background ?? background };
}

async function lookup(title: AnimeTitle, key: string, catalog: Reference["catalog"], found?: (metas: Meta[]) => Promise<void>): Promise<Art | null> {
  const refKey = JSON.stringify([key, catalog]);
  const saved = await readMetadata<Reference>("art-id", refKey);
  if (saved) return details(saved.value);
  const names = [...trackerNamesOf(title), ...(title.russianName ? [title.russianName] : [])];
  const kitsu = catalog === "kitsu";
  const seen: Meta[] = [];
  const kinds: Reference["kind"][] = kitsu ? ["series"] : kindsFor(title.type);
  for (const query of searchQueriesFor(names, 2)) {
    for (const kind of kinds) {
      const path = kitsu ? `${KITSU_ADDON}/catalog/anime/kitsu-anime-list` : `${CINEMETA}/catalog/${kind}/top`;
      const metas = parseMetas(await getJson(`${path}/search=${encode(query)}.json`));
      if (found) {
        seen.push(...metas);
        await found(seen);
      }
      const match = kitsu ? pickKitsuMatch(title, metas) : pickCinemetaMatch(title, metas, kind);
      const id = kitsu ? match?.id : match?.imdb_id;
      if (!match || !id) continue;
      const ref = { catalog, kind, id };
      await writeMetadata("art-id", refKey, ref, Infinity);
      return details(ref, match);
    }
  }
  return null;
}

async function loadArt(key: string, title: AnimeTitle, sourceId: string, animeId: string): Promise<TitleLogo | null> {
  const cached = await readMetadata<SavedArt>("art", key);
  if (cached) {
    if (cached.value.failed) throw new Error("Artwork lookup cooling down");
    cacheHit("https://local.invalid", "art");
    return cached.value.logo;
  }
  try {
    const kitsu = await lookup(title, key, "kitsu", (metas) => rememberKitsu(sourceId, animeId, title, metas));
    const art = kitsu?.logo || kitsu?.background ? kitsu : await lookup(title, key, "cinemeta");
    const logo = art?.logo || art?.background ? { url: art.logo, aspect: null, background: art.background } : null;
    await writeMetadata("art", key, { logo }, (logo ? 30 : 7) * DAY);
    return logo;
  } catch (error) {
    await writeMetadata("art", key, { failed: true, logo: null }, 10 * 60_000);
    throw error;
  }
}

export function titleLogoFor(sourceId: string, animeId: string, anime: () => Promise<AnimeTitle | null>): Promise<TitleLogo | null> {
  const id = JSON.stringify([sourceId, animeId]);
  const running = pending.get(id);
  if (running) return running;
  const task = Promise.resolve().then(anime).then((title) => {
    if (!title) return null;
    // Source ids can be reused. Never reuse a match across releases or seasons.
    const key = JSON.stringify([id, title.year, title.type, title.englishName, title.originalName, title.russianName]);
    return loadArt(key, title, sourceId, animeId);
  }).finally(() => pending.delete(id));
  pending.set(id, task);
  return task;
}
