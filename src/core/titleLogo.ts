// A title's logo (the stylised wordmark a streaming service puts where a plain heading would be), from
// the public metadata catalogs of Stremio's addons - no key, no account:
//   1. the Kitsu anime addon (anime-kitsu.strem.fun): knows an anime under all its names, so the title
//      is matched strictly, like AniSkip matches on AniList; and
//   2. Cinemeta (v3-cinemeta.strem.io), for everything that is not an anime (films and series of any
//      source) and for anime the first does not know.
// Both hand out the logo itself (a fanart.tv / metahub image) in the title's metadata. They are
// public infrastructure, not a documented API: if either changes or goes away the title page simply
// keeps its text heading, which is also what a title without a logo gets. Nothing here is kept on
// disk; the renderer remembers the answer per device (renderer/lib/titleLogo.ts).
import type { AnimeTitle, AnimeType, TitleLogo } from "@shared/types";
import { logger } from "./logger";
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
}

/** The four-digit year a catalog entry came out ("2023", "2023–", "2023-2024"), or null. */
export function metaYear(meta: Pick<Meta, "releaseInfo" | "year">): number | null {
  const year = Number(String(meta.releaseInfo ?? meta.year ?? "").slice(0, 4));
  return Number.isInteger(year) && year > 1800 ? year : null;
}

function parseMetas(body: string): Meta[] {
  try {
    const parsed = JSON.parse(body) as { metas?: Meta[] };
    return Array.isArray(parsed.metas) ? parsed.metas : [];
  } catch {
    return [];
  }
}

/** A logo URL from a metadata answer, always https. */
export function parseLogo(body: string): string | null {
  try {
    const logo = (JSON.parse(body) as { meta?: Meta }).meta?.logo;
    return typeof logo === "string" && /^https?:\/\//.test(logo) ? logo.replace(/^http:\/\//, "https://") : null;
  } catch {
    return null;
  }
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
  const response = await getPlatform().http.request({ url, method: "GET", headers: { Accept: "application/json" }, timeoutMs: REQUEST_TIMEOUT_MS });
  if (response.status !== 200) throw new Error(`${new URL(url).host}: http ${response.status}`);
  return response.body;
}

const encode = (query: string) => encodeURIComponent(query);

async function fromKitsu(anime: AnimeTitle): Promise<string | null> {
  const names = [...trackerNamesOf(anime), ...(anime.russianName ? [anime.russianName] : [])];
  for (const query of searchQueriesFor(names, 2)) {
    const metas = parseMetas(await getJson(`${KITSU_ADDON}/catalog/anime/kitsu-anime-list/search=${encode(query)}.json`));
    const match = pickKitsuMatch(anime, metas);
    if (match?.id) return parseLogo(await getJson(`${KITSU_ADDON}/meta/series/${encode(match.id)}.json`));
  }
  return null;
}

/** The kinds worth searching on Cinemeta for a title of this type. */
function kindsFor(type: AnimeType | null | undefined): Array<"movie" | "series"> {
  const normalized = type?.trim().toLowerCase();
  if (normalized === "movie") return ["movie"];
  if (normalized === "tv" || normalized === "ova" || normalized === "ona" || normalized === "special") return ["series"];
  return ["series", "movie"];
}

async function fromCinemeta(anime: AnimeTitle): Promise<string | null> {
  const names = [...trackerNamesOf(anime), ...(anime.russianName ? [anime.russianName] : [])];
  for (const query of searchQueriesFor(names, 2)) {
    for (const kind of kindsFor(anime.type)) {
      const metas = parseMetas(await getJson(`${CINEMETA}/catalog/${kind}/top/search=${encode(query)}.json`));
      const match = pickCinemetaMatch(anime, metas, kind);
      if (match?.imdb_id) return parseLogo(await getJson(`${CINEMETA}/meta/${kind}/${encode(match.imdb_id)}.json`));
    }
  }
  return null;
}

/** Logo by "sourceId\nanimeId" for the session; null once looked for and not found. A failed lookup is not kept. */
const cache = new Map<string, TitleLogo | null>();

/**
 * The logo of one title, or null when there is none to show. A lookup that failed (a catalog
 * unreachable) throws instead: that says nothing about the title, so the renderer must not remember
 * it as "has no logo".
 */
export async function titleLogoFor(sourceId: string, animeId: string, anime: () => Promise<AnimeTitle | null>): Promise<TitleLogo | null> {
  const key = `${sourceId}\n${animeId}`;
  if (cache.has(key)) return cache.get(key) ?? null;
  try {
    const title = await anime();
    const url = title ? ((await fromKitsu(title)) ?? (await fromCinemeta(title))) : null;
    const logo = url ? { url, aspect: null } : null;
    cache.set(key, logo);
    logger.info("logo", `${sourceId}/${animeId}: ${logo ? logo.url : "none"}`);
    return logo;
  } catch (error) {
    logger.warn("logo", `${sourceId}/${animeId}: ${error instanceof Error ? error.message : String(error)}`);
    throw error;
  }
}
