import { writeBatch } from "../metadata";
import { cachedNames, titleLifetime } from "./mediaCache";
// Bringing a tracker's list - AniList's, Shikimori's, MyAnimeList's - or an exported list file into
// the library, each title found on the chosen source. The rules:
// - a title is taken only on a confident match (matching.ts), the closest few opened for their
//   year when the source's search left it out;
// - the library is written directly, not through library.upsert: what came from outside has
//   nothing to send back;
// - nothing is ever written to the tracker here.
import { and, eq, ne } from "drizzle-orm";
import type { AnimeTitle, LibraryCategory, TrackerId, TrackerImportPlan, TrackerImportReport, TrackerListEntry, TrackerWatchTarget } from "@shared/types";
import { library, trackerLinks } from "../db/schema";
import { logger } from "../logger";
import { getPlatform } from "../platform";
import { aniListNames, aniListYear, getMediaByMalIds } from "./anilist";
import { importLinks, rememberMalId } from "./importLinks";
import { parseListFile } from "./fileImport";
import { allNamesOf, anilistFormatToType, normalizeTitleForMatch, pickConfident, scoreMatch, searchQueriesFor, type Comparable } from "./matching";
import { knownAnime } from "./liveSync";
import { emitTrackingChanged, withToken } from "./oauth";
import type { TrackerService } from "./provider";
import { shikimoriNamesByMalIds } from "./providers/shikimori";
import { sessionEpoch } from "./session";
import { importedCategory } from "./rules";

const getDb = () => getPlatform().db.get();

/** What the import needs of the extension runtime. */
export interface ImportRuntime {
  search(sourceId: string, request: { query: string }): Promise<AnimeTitle[]>;
  getById(sourceId: string, id: string): Promise<AnimeTitle>;
}

/** How many of the closest-named results are opened for their year when the search left it out. */
const DETAIL_LOOKUPS = 2;
/** Two at a time: each title is a handful of requests to the source. */
const IMPORT_CONCURRENCY = 2;

/** What other services' names are looked up for. */
type Named = {
  names: string[];
  year: number | null;
  format: string | null;
  /** For asking AniList and Shikimori what else the title is called. */
  malId?: number | null;
  /** The names are AniList's already, all of them: AniList is not asked again. */
  fromAniList?: boolean;
};

export interface ImportCandidate extends Named {
  knownId?: string;
  /** What the report calls it; its first name when left out. */
  label?: string;
  /** Asked of the source first, besides what its names give. */
  queries?: string[];
  category: LibraryCategory;
  /** Where it came from, kept as a link; absent for a file. */
  link?: { tracker: TrackerId; mediaId: number; title: string };
}

/** Russian names count too: Shikimori files titles under them, and so do many sources. */
const namesOf = allNamesOf;

function comparableOf(title: AnimeTitle): Comparable {
  return { names: namesOf(title), year: title.year ?? null, type: title.type ?? null };
}

async function findOnSource(runtime: ImportRuntime, sourceId: string, wanted: Comparable, queries: string[] = []): Promise<{ animeId: string; anime: AnimeTitle | null } | null> {
  const results = new Map<string, AnimeTitle>();
  for (const query of new Set([...queries, ...searchQueriesFor(wanted.names, 2)])) {
    for (const title of await runtime.search(sourceId, { query })) {
      if (!results.has(title.id)) results.set(title.id, title);
    }
  }
  // A name alone cannot tell a season from its sequel, and search results rarely say the year.
  const plausible = [...results.values()]
    .filter((title) => title.year == null && scoreMatch({ names: wanted.names }, { names: namesOf(title) }) >= 0.7)
    .slice(0, DETAIL_LOOKUPS);
  for (const title of plausible) {
    try {
      results.set(title.id, { ...title, ...(await runtime.getById(sourceId, title.id)) });
    } catch {
      // Judged on what the search said, then.
    }
  }
  const picked = pickConfident(wanted, [...results.values()].map((title) => ({ key: title.id, comparable: comparableOf(title) })));
  return picked ? { animeId: picked.key, anime: results.get(picked.key) ?? null } : null;
}

/** What AniList and Shikimori know of a title beyond what the list said. */
export interface OtherNames {
  /** Shikimori's: the Russian name first. */
  shikimori?: string[];
  /** AniList's: romaji, English, native, synonyms (Russian among them, often). */
  anilist?: { names: string[]; year: number | null; format: string | null };
}

/**
 * A candidate with the other services' names added. The list's own name stays first and the Russian
 * one comes next: the first two are what the source is searched for, and many sources are Russian
 * (their titles often carry nothing else). A year or format the list left out is taken from AniList.
 */
export function withOtherNames<T extends Named>(candidate: T, other: OtherNames): T {
  const [first, ...rest] = candidate.names;
  const names = [first, ...(other.shikimori ?? []), ...rest, ...(other.anilist?.names ?? [])].filter((name): name is string => Boolean(name?.trim()));
  return {
    ...candidate,
    names: [...new Map(names.map((name) => [normalizeTitleForMatch(name), name])).values()],
    year: candidate.year ?? other.anilist?.year ?? null,
    format: candidate.format ?? other.anilist?.format ?? null,
  };
}

/**
 * Every candidate with a MyAnimeList id, with what AniList and Shikimori call it: a list from
 * MyAnimeList or a file has English and Japanese names only, and a Russian source has none of those.
 * Both are public data, asked in batches; whichever does not answer just adds nothing.
 */
async function addOtherNames<T extends Named>(candidates: T[]): Promise<T[]> {
  const malIds = [...new Set(candidates.map((candidate) => candidate.malId).filter((id): id is number => Boolean(id)))];
  if (malIds.length === 0) return candidates;
  const asked = [...new Set(candidates.filter((candidate) => !candidate.fromAniList).map((candidate) => candidate.malId).filter((id): id is number => Boolean(id)))];
  const fromAniList = await cachedNames("anilist", asked);
  const needed = asked.filter((id) => !fromAniList.has(id));
  const anilist = !needed.length ? [] : await getMediaByMalIds(needed).catch((error: unknown) => {
    logger.warn("tracking", `import: AniList names not had: ${error instanceof Error ? error.message : String(error)}`);
    return [];
  });
  const freshNames = [];
  for (const media of anilist) {
    if (!media.idMal) continue;
    const info = { names: aniListNames(media), year: aniListYear(media), format: media.format ?? null };
    fromAniList.set(media.idMal, info);
    freshNames.push({ id: String(media.idMal), value: info, ttl: titleLifetime(media.status === "FINISHED") });
  }
  await writeBatch("names:anilist", freshNames);
  // Russian sources file titles under Shikimori's Russian name. A Russian synonym on AniList is
  // user-entered and often differs, so only names the list itself carries (a Shikimori export)
  // stand in for asking Shikimori.
  const russian = new Map<number, string[]>();
  for (const candidate of candidates) {
    if (!candidate.malId || candidate.fromAniList) continue;
    const names = candidate.names.filter(name => /[а-яё]/i.test(name));
    if (names.length) russian.set(candidate.malId, names);
  }
  const missing = malIds.filter((id) => !russian.has(id));
  const saved = await cachedNames("shikimori", missing);
  const absent = missing.filter(id => !saved.has(id));
  const shikimori = absent.length ? await shikimoriNamesByMalIds(absent) : new Map<number, string[]>();
  await writeBatch("names:shikimori", [...shikimori].map(([id, names]) => ({
    id: String(id), value: { names, year: null, format: null }, ttl: titleLifetime(),
  })));
  for (const [id, info] of saved) shikimori.set(id, info.names);
  logger.info("tracking", `import: other names for ${malIds.length} titles - AniList ${fromAniList.size}, Shikimori ${shikimori.size}`);
  return candidates.map((candidate) =>
    candidate.malId ? withOtherNames(candidate, { anilist: fromAniList.get(candidate.malId), shikimori: russian.get(candidate.malId) ?? shikimori.get(candidate.malId) }) : candidate,
  );
}

async function prepareCandidates(sourceId: string, candidates: ImportCandidate[], linked = new Map<number, string>()) {
  const requested = new Set(candidates.flatMap((c) => c.malId && !(c.link && linked.has(c.link.mediaId)) ? [c.malId] : []));
  const byMal = requested.size ? await importLinks(sourceId, requested) : undefined;
  const known: ImportCandidate[] = [];
  const remaining: ImportCandidate[] = [];
  for (const c of candidates) {
    const knownId = (c.link && linked.get(c.link.mediaId)) ?? byMal?.(c.malId, c.year, c.format);
    if (knownId) known.push({ ...c, knownId });
    else remaining.push(c);
  }
  return [...known, ...await addOtherNames(remaining)];
}

async function linkedTitles(tracker: TrackerId, sourceId: string): Promise<Map<number, string>> {
  const rows = await getDb()
    .select()
    .from(trackerLinks)
    .where(and(eq(trackerLinks.tracker, tracker), eq(trackerLinks.sourceId, sourceId)))
    .all();
  return new Map(rows.filter((row) => row.remoteId != null).map((row) => [row.remoteId as number, row.animeId]));
}

/** Records which tracker title a library title is. A link picked by hand stays the person's - in
 * the same statement, so one picked while the import runs is not written over either. */
async function writeLink(link: NonNullable<ImportCandidate["link"]>, sourceId: string, animeId: string): Promise<void> {
  const row = { tracker: link.tracker, sourceId, animeId, remoteId: link.mediaId, remoteTitle: link.title, linkedBy: "auto", checkedAt: Date.now() };
  await getDb()
    .insert(trackerLinks)
    .values(row)
    .onConflictDoUpdate({
      target: [trackerLinks.tracker, trackerLinks.sourceId, trackerLinks.animeId],
      set: { remoteId: row.remoteId, remoteTitle: row.remoteTitle, linkedBy: row.linkedBy, checkedAt: row.checkedAt },
      setWhere: ne(trackerLinks.linkedBy, "user"),
    })
    .run();
}

/** What makes two entries of a list the same title: the service's id, else the MyAnimeList id, else
 * the name with the year and format - a remake under the old name is another title. */
export function candidateKey(candidate: ImportCandidate): string {
  if (candidate.link) return `${candidate.link.tracker}:${candidate.link.mediaId}`;
  if (candidate.malId) return `mal:${candidate.malId}`;
  const name = normalizeTitleForMatch(candidate.names[0] ?? "");
  return name ? `name:${name}|${candidate.year ?? ""}|${candidate.format ?? ""}` : "";
}

/** A list entry found on the source, and what the library had for it then. */
interface MatchedTitle {
  candidate: ImportCandidate;
  label: string;
  animeId: string;
  /** Its category in the library, null when it was not there. */
  before: LibraryCategory | null;
  /** What to add it with; only for one not in the library. */
  anime: AnimeTitle | null;
}

/** An import worked out but not carried out: nothing of it is in the library yet. */
export interface PreparedImport {
  name: string;
  tracker: TrackerId | null;
  sourceId: string;
  linked: Map<number, string>;
  matched: MatchedTitle[];
  unmatched: string[];
  failed: number;
  /** The list no longer is the signed-in account's: nothing more of it is brought in. */
  abandoned: () => boolean;
}

/** Finds each entry on the source. Reads only. */
async function matchCandidates(
  runtime: ImportRuntime,
  sourceId: string,
  candidates: ImportCandidate[],
  onProgress: (done: number, total: number) => void,
  abandoned: () => boolean,
): Promise<Pick<PreparedImport, "matched" | "unmatched" | "failed">> {
  const matched: MatchedTitle[] = [];
  const unmatched: string[] = [];
  let failed = 0;
  // A file may list a title twice; it is one import.
  const seen = new Set<string>();
  const wanted = candidates.filter((candidate) => {
    const key = candidateKey(candidate);
    if (!key || seen.has(key)) return false;
    seen.add(key);
    return true;
  });
  // A title of the source can be one entry of the list only: a source that has two seasons as one
  // title would otherwise take both, the later one overwriting the category and link of the first.
  // The first to land on it keeps it; the others are reported as not found, for a hand to sort out.
  const claimed = new Map<string, string>();

  let done = 0;
  let next = 0;
  onProgress(0, wanted.length);

  const worker = async () => {
    for (;;) {
      const current = wanted[next++];
      if (!current || abandoned()) return;
      const label = current.label ?? current.names[0] ?? "";
      try {
        const known = current.knownId;
        const found = known
          ? { animeId: known, anime: null }
          : await findOnSource(runtime, sourceId, { names: current.names, year: current.year, type: anilistFormatToType(current.format?.toUpperCase()) }, current.queries);
        const claimant = found ? claimed.get(found.animeId) : undefined;
        if (found && claimant === undefined) claimed.set(found.animeId, label);
        if (!found) {
          unmatched.push(label);
          logger.debug("tracking", `import: "${label}" not found on ${sourceId}`);
        } else if (claimant !== undefined) {
          unmatched.push(label);
          logger.info("tracking", `import: "${label}" is the same ${sourceId}/${found.animeId} as "${claimant}"; left out`);
        } else {
          const existing = await libraryCategory(sourceId, found.animeId);
          const anime = existing ? null : found.anime ?? (await knownAnime(sourceId, found.animeId, namesOf)) ?? (await runtime.getById(sourceId, found.animeId));
          matched.push({ candidate: current, label, animeId: found.animeId, before: existing, anime });
        }
      } catch (error) {
        failed++;
        logger.warn("tracking", `import of "${label}" failed: ${error instanceof Error ? error.message : String(error)}`);
      }
      onProgress(++done, wanted.length);
    }
  };

  await Promise.all(Array.from({ length: Math.min(IMPORT_CONCURRENCY, wanted.length) }, worker));
  const byName = (a: string, b: string) => a.localeCompare(b);
  return { matched: matched.sort((a, b) => byName(a.label, b.label)), unmatched: unmatched.sort(byName), failed };
}

async function libraryCategory(sourceId: string, animeId: string): Promise<LibraryCategory | null> {
  const row = await getDb().select({ category: library.category }).from(library).where(and(eq(library.sourceId, sourceId), eq(library.animeId, animeId))).get();
  return (row?.category as LibraryCategory | undefined) ?? null;
}

/** What carrying the import out would do, for the person to see first. */
export function describeImport({ matched, unmatched, failed }: PreparedImport): Omit<TrackerImportPlan, "id"> {
  return {
    added: matched.filter((title) => title.before === null).map((title) => title.label),
    changed: matched.flatMap(({ label, before, candidate }) => (before !== null && before !== candidate.category ? [{ title: label, from: before, to: candidate.category }] : [])),
    unchanged: matched.filter((title) => title.before === title.candidate.category).length,
    unmatched,
    failed,
  };
}

/** Writes a prepared import into the library. A title changed there since it was prepared stays as
 * the person left it: that is not what they agreed to. */
export async function applyImport(prepared: PreparedImport): Promise<TrackerImportReport> {
  const { name, tracker, sourceId, linked, matched, unmatched, failed, abandoned } = prepared;
  const report: TrackerImportReport = { added: 0, updated: 0, unmatched, failed };
  for (const { candidate, label, animeId, before, anime } of matched) {
    try {
      const now = await libraryCategory(sourceId, animeId);
      if (abandoned()) break;
      if (now === null && before === null && anime) {
        await getDb()
          .insert(library)
          .values({ sourceId, animeId, category: candidate.category, addedAt: Date.now(), animeJson: JSON.stringify(candidate.malId && !anime.malId ? { ...anime, malId: candidate.malId } : anime) })
          .run();
        report.added++;
      } else if (now !== null && now === before && now !== candidate.category) {
        await getDb()
          .update(library)
          .set({ category: candidate.category })
          .where(and(eq(library.sourceId, sourceId), eq(library.animeId, animeId)))
          .run();
        report.updated++;
      }
      if (candidate.link) {
        if (!linked.has(candidate.link.mediaId)) await writeLink(candidate.link, sourceId, animeId);
        // MyAnimeList's own ids say it already.
        if (candidate.link.tracker !== "mal") await rememberMalId(candidate.link.tracker, candidate.link.mediaId, candidate.malId);
      }
    } catch (error) {
      report.failed++;
      logger.warn("tracking", `import of "${label}" failed: ${error instanceof Error ? error.message : String(error)}`);
    }
  }
  const outcome = `+${report.added} added, ~${report.updated} recategorised`;
  if (abandoned()) {
    logger.warn("tracking", `${name} import into ${sourceId} stopped, the account changed: ${outcome} before that`);
    throw accountChanged();
  }
  logger.info("tracking", `${name} import into ${sourceId} done: ${outcome}, ?${unmatched.length} not found, !${report.failed} failed`);
  // New links change what the title page says of the tracker.
  if (tracker) emitTrackingChanged(tracker);
  return report;
}

const accountChanged = () => new Error("Tracker account changed");

/** An account's whole list, found on the source. */
export async function prepareTrackerImport(
  provider: TrackerService,
  runtime: ImportRuntime,
  sourceId: string,
  onProgress: (done: number, total: number) => void,
): Promise<PreparedImport> {
  // The sign-in this import is for: a list that arrives, or a title found, after another one is not
  // that account's to bring in.
  const epoch = sessionEpoch(provider.id);
  const abandoned = () => epoch !== sessionEpoch(provider.id);
  const stopIfAbandoned = () => {
    if (abandoned()) throw accountChanged();
  };
  const items = await withToken(provider.id, provider, (token, viewerId) => provider.library(token, viewerId));
  stopIfAbandoned();
  const fromAniList = provider.id === "anilist";
  const candidates: ImportCandidate[] = [];
  for (const item of items) {
    const category = importedCategory(item.entry.status, item.favourite ?? false);
    if (!category) continue;
    candidates.push({
      names: item.media.names,
      year: item.media.year,
      format: item.media.format,
      category,
      malId: item.media.malId,
      link: { tracker: provider.id, mediaId: item.media.id, title: item.media.title },
      // Shikimori's Russian name is asked for beside AniList's romaji and English ones, not instead.
      ...(fromAniList ? { fromAniList, label: item.media.title, queries: searchQueriesFor(item.media.names, 2) } : {}),
    });
  }
  const linked = await linkedTitles(provider.id, sourceId);
  logger.info("tracking", `${provider.name} import into ${sourceId} started: ${items.length} list entries, ${candidates.length} to bring in, ${linked.size} already linked here`);
  const startedAt = Date.now();
  const wanted = await prepareCandidates(sourceId, candidates, linked);
  const found = await matchCandidates(runtime, sourceId, wanted, onProgress, abandoned);
  stopIfAbandoned();
  logger.info("tracking", `${provider.name} import into ${sourceId} worked out in ${Math.round((Date.now() - startedAt) / 1000)}s: ${found.matched.length} found`);
  return { name: provider.name, tracker: provider.id, sourceId, linked, abandoned, ...found };
}

/** A MyAnimeList XML export or a JSON list export, found on the source. */
export async function prepareFileImport(
  runtime: ImportRuntime,
  sourceId: string,
  fileName: string,
  content: string,
  onProgress: (done: number, total: number) => void,
): Promise<PreparedImport> {
  const entries = parseListFile(fileName, content);
  const candidates: ImportCandidate[] = [];
  for (const entry of entries) {
    const category = importedCategory(entry.status, false);
    if (category) candidates.push({ names: [entry.title], year: entry.year, format: entry.format, category, malId: entry.malId });
  }
  logger.info("tracking", `file import into ${sourceId} started: ${entries.length} entries in the file, ${candidates.length} with a status`);
  const startedAt = Date.now();
  const found = await matchCandidates(runtime, sourceId, await prepareCandidates(sourceId, candidates), onProgress, () => false);
  logger.info("tracking", `file import into ${sourceId} worked out in ${Math.round((Date.now() - startedAt) / 1000)}s: ${found.matched.length} found`);
  return { name: "file", tracker: null, sourceId, linked: new Map(), abandoned: () => false, ...found };
}

/**
 * Where a list entry is on `sourceId`, to watch it: the title linked to it before, or one found for
 * sure - linked then, so the next time needs no search (and nothing is added to the library). Found
 * as an import finds a title, with AniList's and Shikimori's names; when it is not, every name the
 * entry goes by, for a search by hand.
 */
export async function watchTarget(runtime: ImportRuntime, entry: TrackerListEntry, sourceId: string): Promise<TrackerWatchTarget> {
  const linked = (await linkedTitles(entry.tracker, sourceId)).get(entry.mediaId);
  if (linked) return { kind: "found", animeId: linked };
  const [wanted] = await addOtherNames([
    { names: [entry.title, entry.altTitle].filter((name): name is string => Boolean(name?.trim())), year: entry.year, format: entry.format, malId: entry.malId },
  ]);
  const found = await findOnSource(runtime, sourceId, { names: wanted.names, year: wanted.year, type: anilistFormatToType(wanted.format?.toUpperCase()) });
  if (!found) {
    logger.info("tracking", `watch: ${entry.tracker} ${entry.mediaId} not found for sure on ${sourceId}`);
    return { kind: "search", names: wanted.names };
  }
  await writeLink({ tracker: entry.tracker, mediaId: entry.mediaId, title: entry.title }, sourceId, found.animeId);
  logger.info("tracking", `watch: ${entry.tracker} ${entry.mediaId} found on ${sourceId} as ${found.animeId}, linked`);
  return { kind: "found", animeId: found.animeId };
}
