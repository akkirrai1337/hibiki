// What other services already told the app about a title of an APK source, for the gaps its own answer
// leaves (shared/mergeTitle.ts). Nothing is asked here: a tracker's details are in the metadata cache
// because their card was opened, Kitsu's because the title's logo was looked up. Not there - no supplement.
//
// Supplements are never put into the title itself. The page lays them over the card it shows; the title
// cache, the library (which syncs) and a move to another source hold only what the source said.
import { and, eq, isNotNull } from "drizzle-orm";
import { isMissing, type TitleSupplement } from "@shared/mergeTitle";
import type { AnimeTitle, TrackerId, TrackerMediaDetails } from "@shared/types";
import { trackerLinks } from "./db/schema";
import { isApkSource } from "./extensions/apkIds";
import { cleanStory } from "./extensions/titleFacts";
import { clearMetadata, readMetadata, writeMetadata } from "./metadata";
import { getCachedAnime } from "./offlineCache";
import { getPlatform } from "./platform";
import { allNamesOf, anilistFormatToType, normalizeTitleForMatch } from "./tracking/matching";

/** Who is heard first among links of one kind. */
const TRACKER_ORDER: TrackerId[] = ["shikimori", "anilist", "mal"];

const ENTITIES: Record<string, string> = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'", nbsp: " ", mdash: "—", ndash: "–", hellip: "…" };

/** A service's synopsis as plain text: AniList's holds HTML, Shikimori's its own markup. */
function plainText(text: string | null | undefined): string | null {
  if (!text) return null;
  const plain = text
    .replace(/\r\n?/g, "\n")
    .replace(/<br\s*\/?>\n?/gi, "\n")
    .replace(/<\/?[a-z][^>]*>/gi, "")
    .replace(/&#(\d{1,6});/g, (_, code: string) => String.fromCodePoint(Math.min(Number(code), 0x10ffff)))
    .replace(/&([a-z]+);/gi, (whole, name: string) => ENTITIES[name.toLowerCase()] ?? whole)
    .replace(/\n{3,}/g, "\n\n");
  return cleanStory(plain);
}

/** Two known values that differ; a type in a word of the source's own is not one to compare by. */
const COMPARABLE_TYPES = new Set(["tv", "movie", "ova", "ona", "special"]);
function typesDiffer(a: string | null | undefined, b: string | null | undefined): boolean {
  const [one, other] = [a?.trim().toLowerCase() ?? "", b?.trim().toLowerCase() ?? ""];
  return COMPARABLE_TYPES.has(one) && COMPARABLE_TYPES.has(other) && one !== other;
}
const yearsDiffer = (a: number | null | undefined, b: number | null | undefined): boolean =>
  !isMissing("year", a) && !isMissing("year", b) && a !== b;

type TrackerTitle = Omit<TrackerMediaDetails, "description"> & { description: string | null };

function fromTracker(media: TrackerTitle, card: AnimeTitle): TitleSupplement {
  const own = new Set(allNamesOf(card).map(normalizeTitleForMatch));
  return {
    year: media.year,
    type: anilistFormatToType(media.format),
    episodeCount: media.episodes,
    // "Not finished" may be airing or not out yet: only the end is certain.
    status: media.finished ? "released" : null,
    description: plainText(media.description),
    synonyms: [...new Set(media.names ?? [])].filter((name) => !own.has(normalizeTitleForMatch(name))),
  };
}

/** The facts two services cannot both be right about; names and synopses merely differ in wording. */
const DISPUTED = ["year", "type", "episodeCount"] as const;

/** Where two services contradict each other neither is believed. */
function withoutDisputes(supplements: TitleSupplement[]): TitleSupplement[] {
  const disputed = DISPUTED.filter((field) => new Set(supplements.map((item) => item[field]).filter((value) => !isMissing(field, value))).size > 1);
  if (disputed.length === 0) return supplements;
  return supplements.map((item) => ({ ...item, ...Object.fromEntries(disputed.map((field) => [field, null])) }));
}

async function trackerSupplements(sourceId: string, animeId: string, card: AnimeTitle): Promise<TitleSupplement[]> {
  const links = await getPlatform().db.get().select().from(trackerLinks)
    .where(and(eq(trackerLinks.sourceId, sourceId), eq(trackerLinks.animeId, animeId), isNotNull(trackerLinks.remoteId))).all();
  const rank = (link: (typeof links)[number]) => (link.linkedBy === "user" ? 0 : TRACKER_ORDER.length) + TRACKER_ORDER.indexOf(link.tracker as TrackerId);
  const supplements: TitleSupplement[] = [];
  for (const link of links.filter((item) => TRACKER_ORDER.includes(item.tracker as TrackerId)).sort((a, b) => rank(a) - rank(b))) {
    const key = `${link.tracker}:${link.remoteId}`;
    // Past their date too: there is nothing to refresh them with here, and a year does not go stale.
    const title = await readMetadata<Omit<TrackerMediaDetails, "description">>("title", key, "", true);
    if (!title) continue;
    const description = await readMetadata<string | null>("description", key, "", true);
    const media: TrackerTitle = { ...title.value, description: description?.value ?? null };
    // The app's own match has to agree with what the source says of the title; a hand-made one is taken at its word.
    if (link.linkedBy !== "user" && (yearsDiffer(card.year, media.year) || typesDiffer(card.type, anilistFormatToType(media.format)))) continue;
    supplements.push(fromTracker(media, card));
  }
  return withoutDisputes(supplements);
}

// --- Kitsu --------------------------------------------------------------------------------------------

/** An entry of the Kitsu addon's catalog, the parts with facts in them. */
export interface KitsuEntry {
  id?: string;
  name?: string;
  aliases?: string[];
  releaseInfo?: string;
  year?: string | number;
  animeType?: string;
  description?: string;
  runtime?: string;
  /** Kitsu's own score, under the name Stremio has for one. */
  imdbRating?: string | number;
  genres?: string[];
}

const SCOPE = "kitsu-facts";

/** What a match was made by. Another release under the same id has another key, so it never gets these facts. */
const matchKey = (sourceId: string, animeId: string, card: AnimeTitle): string =>
  JSON.stringify([sourceId, animeId, card.year ?? null, card.type ?? null, card.englishName ?? null, card.originalName ?? null, card.russianName ?? null]);

const kitsuYear = (entry: KitsuEntry): number | null => {
  const year = Number(String(entry.releaseInfo ?? entry.year ?? "").slice(0, 4));
  return Number.isInteger(year) && !isMissing("year", year) ? year : null;
};

/**
 * Kitsu's facts about this title, or null. Stricter than the logo's match, which a franchise's other
 * part serves as well: the name and the part must be the same, the year and the type as far as both
 * sides know them, and no second entry may fit.
 */
export function kitsuFacts(card: AnimeTitle, entries: KitsuEntry[]): TitleSupplement | null {
  const names = new Set(allNamesOf(card).map(normalizeTitleForMatch).filter(Boolean));
  const fitting = new Map<string, KitsuEntry>();
  for (const entry of entries) {
    if (typeof entry.id !== "string") continue;
    const offered = [entry.name, ...(Array.isArray(entry.aliases) ? entry.aliases : [])].filter((name): name is string => typeof name === "string");
    if (!offered.some((name) => names.has(normalizeTitleForMatch(name)))) continue;
    if (yearsDiffer(card.year, kitsuYear(entry)) || typesDiffer(card.type, anilistFormatToType(entry.animeType?.toUpperCase()))) continue;
    fitting.set(entry.id, entry);
  }
  if (fitting.size !== 1) return null;
  const [entry] = fitting.values();
  const score = Number(entry.imdbRating);
  const minutes = Number(/^(\d{1,3}) min$/.exec(entry.runtime ?? "")?.[1]);
  return {
    year: kitsuYear(entry),
    type: anilistFormatToType(entry.animeType?.toUpperCase()),
    genres: Array.isArray(entry.genres) ? entry.genres.filter((genre) => typeof genre === "string") : [],
    description: typeof entry.description === "string" ? plainText(entry.description) : null,
    durationMinutes: minutes > 0 ? minutes : null,
    ratings: score > 0 && score <= 10 ? [{ source: "Kitsu", value: score }] : [],
  };
}

/** Keeps the facts of a catalog answer the logo's lookup received anyway. */
export async function rememberKitsu(sourceId: string, animeId: string, card: AnimeTitle, entries: KitsuEntry[]): Promise<void> {
  if (!isApkSource(sourceId)) return;
  const key = matchKey(sourceId, animeId, card);
  const facts = kitsuFacts(card, entries);
  // The match itself is remembered for good (titleLogo's "art-id"), so the answer does not come again.
  if (facts) await writeMetadata(SCOPE, key, facts, Infinity);
  else await clearMetadata(SCOPE, key);
}

/** Everything known about the title besides its source, the most trusted first. */
export async function titleSupplements(sourceId: string, animeId: string): Promise<TitleSupplement[]> {
  if (!isApkSource(sourceId)) return [];
  const card = await getCachedAnime(sourceId, animeId);
  if (!card) return [];
  const trackers = await trackerSupplements(sourceId, animeId, card);
  const kitsu = await readMetadata<TitleSupplement>(SCOPE, matchKey(sourceId, animeId, card), "", true);
  return kitsu ? [...trackers, kitsu.value] : trackers;
}
