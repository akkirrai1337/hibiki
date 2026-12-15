// Bringing a tracker's list (or an exported file) into the library, one title at a time.
//
// Two rules from tracker.ts carry over: a title is matched on the source by the same confidence
// rules as before, and the import writes the library directly, not through library.upsert - what
// came from outside has nothing to send back. Writes to the tracker itself happen never here.
import { and, eq } from "drizzle-orm";
import type { AnimeTitle, AnimeType, LibraryCategory, TrackerId, TrackerImportReport } from "@shared/types";
import { library, trackerLinks } from "../db/schema";
import { logger } from "../logger";
import { getPlatform } from "../platform";
import { activeToken } from "./auth";
import { parseListFile } from "./fileImport";
import { importedCategory } from "./rules";
import { normalizeTitleForMatch, pickConfident, scoreMatch, searchQueriesFor, trackerNamesOf, type Comparable } from "./matching";
import type { TrackerProvider } from "./provider";
import { loadSession } from "./session";

const getDb = () => getPlatform().db.get();

/** What the import needs of the extension runtime - the same shape tracker.ts uses. */
export interface ImportRuntime {
  search(sourceId: string, request: { query: string }): Promise<AnimeTitle[]>;
  getById(sourceId: string, id: string): Promise<AnimeTitle>;
}

/** How many of the closest-named results are opened for their year when the search left it out. */
const DETAIL_LOOKUPS = 2;
const IMPORT_CONCURRENCY = 2;

interface ImportCandidate {
  names: string[];
  year: number | null;
  type: AnimeType | null;
  category: LibraryCategory;
  /** Where it came from, recorded as a link; absent for a file. */
  link?: { tracker: TrackerId; mediaId: number; malId: number | null; title: string };
}

function formatToType(format: string | null): AnimeType | null {
  if (!format) return null;
  const value = format.toLowerCase();
  if (value.startsWith("tv")) return "tv";
  if (value === "movie" || value === "ova" || value === "ona" || value === "special") return value;
  return null;
}

function comparableOf(title: AnimeTitle): Comparable {
  return { names: trackerNamesOf(title), year: title.year ?? null, type: title.type ?? null };
}

/** The source title `wanted` is, opening the closest few when the search results carry no year. */
async function findOnSource(runtime: ImportRuntime, sourceId: string, wanted: Comparable): Promise<{ animeId: string; anime: AnimeTitle | null } | null> {
  const results = new Map<string, AnimeTitle>();
  for (const query of searchQueriesFor(wanted.names, 2)) {
    for (const title of await runtime.search(sourceId, { query })) {
      if (!results.has(title.id)) results.set(title.id, title);
    }
  }
  const candidates = [...results.values()];
  const plausible = candidates
    .filter((title) => title.year == null && scoreMatch({ names: wanted.names }, { names: trackerNamesOf(title) }) >= 0.7)
    .slice(0, DETAIL_LOOKUPS);
  for (const title of plausible) {
    try {
      results.set(title.id, { ...title, ...(await runtime.getById(sourceId, title.id)) });
    } catch {
      // Judged on what the search said, then.
    }
  }
  const picked = pickConfident(wanted, [...results.values()].map((title) => ({ key: title.id, comparable: comparableOf(title) })));
  if (!picked) return null;
  return { animeId: picked.key, anime: results.get(picked.key) ?? null };
}

async function writeLink(candidate: ImportCandidate, sourceId: string, animeId: string): Promise<void> {
  if (!candidate.link) return;
  const db = getDb();
  const existing = await db
    .select()
    .from(trackerLinks)
    .where(and(eq(trackerLinks.tracker, candidate.link.tracker), eq(trackerLinks.sourceId, sourceId), eq(trackerLinks.animeId, animeId)))
    .get();
  // A pick by hand stays the person's.
  if (existing?.linkedBy === "user") return;
  const row = {
    tracker: candidate.link.tracker,
    sourceId,
    animeId,
    remoteId: candidate.link.mediaId,
    remoteTitle: candidate.link.title,
    malId: candidate.link.malId,
    tracking: 0,
    linkedBy: "auto",
    checkedAt: Date.now(),
  };
  await db
    .insert(trackerLinks)
    .values(row)
    .onConflictDoUpdate({
      target: [trackerLinks.tracker, trackerLinks.sourceId, trackerLinks.animeId],
      // `tracking` is the person's switch: a link update never changes it.
      set: { remoteId: row.remoteId, remoteTitle: row.remoteTitle, malId: row.malId, linkedBy: row.linkedBy, checkedAt: row.checkedAt },
    })
    .run();
}

export async function importCandidates(
  runtime: ImportRuntime,
  sourceId: string,
  candidates: ImportCandidate[],
  onProgress: (done: number, total: number) => void,
): Promise<TrackerImportReport> {
  const report: TrackerImportReport = { added: 0, updated: 0, unmatched: [], failed: 0 };
  // The same title twice (a MAL export and its Shikimori copy) is one import.
  const seen = new Set<string>();
  const wanted = candidates.filter((candidate) => {
    const key = normalizeTitleForMatch(candidate.names[0] ?? "");
    if (!key || seen.has(key)) return false;
    seen.add(key);
    return true;
  });

  let done = 0;
  let next = 0;
  onProgress(0, wanted.length);

  const worker = async () => {
    for (;;) {
      const current = wanted[next++];
      if (!current) return;
      try {
        const found = await findOnSource(runtime, sourceId, { names: current.names, year: current.year, type: current.type });
        if (!found) {
          report.unmatched.push(current.names[0] ?? "");
          logger.debug("tracking", `import: "${current.names[0]}" not found on ${sourceId}`);
        } else {
          const anime = found.anime ?? (await runtime.getById(sourceId, found.animeId));
          const existing = await getDb()
            .select()
            .from(library)
            .where(and(eq(library.sourceId, sourceId), eq(library.animeId, found.animeId)))
            .get();
          if (!existing) {
            await getDb()
              .insert(library)
              .values({ sourceId, animeId: found.animeId, category: current.category, addedAt: Date.now(), animeJson: JSON.stringify(anime) })
              .run();
            report.added++;
          } else if (existing.category !== current.category) {
            await getDb()
              .update(library)
              .set({ category: current.category })
              .where(and(eq(library.sourceId, sourceId), eq(library.animeId, found.animeId)))
              .run();
            report.updated++;
          }
          await writeLink(current, sourceId, found.animeId);
        }
      } catch (error) {
        report.failed++;
        logger.warn("tracking", `import of "${current.names[0]}" failed: ${error instanceof Error ? error.message : String(error)}`);
      }
      onProgress(++done, wanted.length);
    }
  };

  await Promise.all(Array.from({ length: Math.min(IMPORT_CONCURRENCY, wanted.length) }, worker));
  report.unmatched.sort((a, b) => a.localeCompare(b));
  return report;
}

/** One tracker's whole list into the library. Throws when signed out, so the UI can say why. */
export async function importTracker(
  tracker: TrackerId,
  provider: TrackerProvider,
  runtime: ImportRuntime,
  sourceId: string,
  onProgress: (done: number, total: number) => void,
): Promise<TrackerImportReport> {
  const token = await activeToken(tracker, provider);
  if (!token) throw new Error(`Not signed in to ${provider.name}`);
  const session = await loadSession(tracker);
  if (!session.user) throw new Error(`Not signed in to ${provider.name}`);
  const items = await provider.library(token, session.user.id);

  const candidates: ImportCandidate[] = [];
  for (const item of items) {
    const category = importedCategory(item.entry?.status ?? null, item.entry?.favourite ?? false);
    if (!category) continue;
    candidates.push({
      names: item.media.names,
      year: item.media.year,
      type: formatToType(item.media.format),
      category,
      link: { tracker, mediaId: item.media.id, malId: item.media.malId, title: item.media.title },
    });
  }
  logger.info("tracking", `${provider.name} import into ${sourceId} started: ${items.length} entries, ${candidates.length} to bring in`);
  const report = await importCandidates(runtime, sourceId, candidates, onProgress);
  logger.info("tracking", `${provider.name} import into ${sourceId} done: +${report.added}, ~${report.updated}, ?${report.unmatched.length}, !${report.failed}`);
  return report;
}

/** A MAL XML export or a JSON list export into the library. */
export async function importFile(
  runtime: ImportRuntime,
  sourceId: string,
  fileName: string,
  content: string,
  onProgress: (done: number, total: number) => void,
): Promise<TrackerImportReport> {
  const entries = parseListFile(fileName, content);
  const candidates: ImportCandidate[] = [];
  for (const entry of entries) {
    const category = importedCategory(entry.status, false) ?? (entry.progress > 0 ? "watching" : null);
    if (!category) continue;
    candidates.push({ names: [entry.title], year: null, type: null, category });
  }
  logger.info("tracking", `file import into ${sourceId} started: ${entries.length} entries in ${fileName}, ${candidates.length} to bring in`);
  const report = await importCandidates(runtime, sourceId, candidates, onProgress);
  logger.info("tracking", `file import into ${sourceId} done: +${report.added}, ~${report.updated}, ?${report.unmatched.length}, !${report.failed}`);
  return report;
}
