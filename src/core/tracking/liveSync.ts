// Live tracking for MyAnimeList and Shikimori: the library mirrored to the account as it changes,
// under the same rules as AniList's (tracker.ts) - they protect someone's account:
// - only forward: progress is raised, never lowered, and nothing is ever deleted there;
// - a status goes only when the category was actually changed here;
// - a title is linked on its own only on a near-certain match, and a link picked by hand (or a
//   title unlinked by hand) is never replaced;
// - only titles in the library, or linked by hand, get progress written;
// - nothing at all is written while the person has syncing turned off for that service.
//
// Linking looks for the MyAnimeList id first - the key the three services share (Shikimori's anime
// ids are MyAnimeList's) - from a link to another service; only without one is the service searched
// by name. Every push is fire-and-forget: the library change is local and succeeds either way, and
// opening the title page catches up a push that failed (getLink).
import { and, eq } from "drizzle-orm";
import type { AnimeTitle, LibraryCategory, TrackerId, TrackerLink, TrackerMediaDetails } from "@shared/types";
import { library, trackerLinks, watchProgress, cachedAnime } from "../db/schema";
import { logger } from "../logger";
import { getPlatform } from "../platform";
import { aniListNames, aniListYear, malIdOfAniList, searchMedia } from "./anilist";
import { anilistFormatToType, pickConfident, searchQueriesFor, trackerNamesOf, type Comparable } from "./matching";
import { TrackerSignedOutError, emitTrackingChanged, withToken } from "./oauth";
import type { TrackerEntry, TrackerProvider } from "./provider";
import { categoryChange, progressChange } from "./rules";
import { loadSession } from "./session";

const getDb = () => getPlatform().db.get();

/** A title searched for and not found is looked for again after this long - sites add titles. */
const RETRY_UNMATCHED_MS = 7 * 24 * 60 * 60 * 1000;

type LinkRow = typeof trackerLinks.$inferSelect;

async function getLinkRow(tracker: TrackerId, sourceId: string, animeId: string): Promise<LinkRow | null> {
  const row = await getDb()
    .select()
    .from(trackerLinks)
    .where(and(eq(trackerLinks.tracker, tracker), eq(trackerLinks.sourceId, sourceId), eq(trackerLinks.animeId, animeId)))
    .get();
  return row ?? null;
}

async function writeLinkRow(row: LinkRow): Promise<void> {
  await getDb()
    .insert(trackerLinks)
    .values(row)
    .onConflictDoUpdate({
      target: [trackerLinks.tracker, trackerLinks.sourceId, trackerLinks.animeId],
      set: { remoteId: row.remoteId, remoteTitle: row.remoteTitle, linkedBy: row.linkedBy, checkedAt: row.checkedAt },
    })
    .run();
}

async function inLibrary(sourceId: string, animeId: string): Promise<boolean> {
  return Boolean(await getDb().select({ id: library.animeId }).from(library).where(and(eq(library.sourceId, sourceId), eq(library.animeId, animeId))).get());
}

/** The names and year the app knows for a title, without asking the source again. */
async function knownAnime(sourceId: string, animeId: string): Promise<AnimeTitle | null> {
  const fromLibrary = await getDb().select().from(library).where(and(eq(library.sourceId, sourceId), eq(library.animeId, animeId))).get();
  const cached = await getDb().select().from(cachedAnime).where(and(eq(cachedAnime.sourceId, sourceId), eq(cachedAnime.animeId, animeId))).get();
  for (const json of [cached?.animeJson, fromLibrary?.animeJson]) {
    if (!json) continue;
    try {
      const anime = JSON.parse(json) as AnimeTitle;
      if (trackerNamesOf(anime).length > 0) return anime;
    } catch {
      // A damaged row is as good as none.
    }
  }
  return null;
}

/** The title's MyAnimeList id, from what it is linked to on another service; null when none says. */
async function sharedMalId(tracker: TrackerId, sourceId: string, animeId: string): Promise<number | null> {
  // MyAnimeList's ids are the shared id, and so are Shikimori's anime ids.
  for (const other of ["mal", "shikimori"] as const) {
    if (other === tracker) continue;
    const row = await getLinkRow(other, sourceId, animeId);
    if (row?.remoteId != null) return row.remoteId;
  }
  const aniList = await getLinkRow("anilist", sourceId, animeId);
  if (aniList?.remoteId == null) return null;
  try {
    return await malIdOfAniList(aniList.remoteId);
  } catch (error) {
    logger.debug("tracking", `${sourceId}/${animeId}: AniList ${aniList.remoteId}'s MyAnimeList id not had: ${error instanceof Error ? error.message : String(error)}`);
    return null;
  }
}

/**
 * The MyAnimeList id by way of AniList's public search, when nothing is linked yet: AniList files
 * titles under many names (Russian among them, often), where MyAnimeList's own search knows English
 * and Japanese only - and many sources name a title in Russian alone.
 */
async function malIdByAniListSearch(anime: AnimeTitle): Promise<number | null> {
  const wanted: Comparable = { names: trackerNamesOf(anime), year: anime.year ?? null, type: anime.type ?? null };
  try {
    const candidates: Array<{ key: number; comparable: Comparable; malId: number | null }> = [];
    for (const query of searchQueriesFor(wanted.names, 2)) {
      for (const media of await searchMedia(null, query, 8)) {
        candidates.push({ key: media.id, malId: media.idMal ?? null, comparable: { names: aniListNames(media), year: aniListYear(media), type: anilistFormatToType(media.format) } });
      }
    }
    const picked = pickConfident(wanted, candidates);
    return picked ? candidates.find((candidate) => candidate.key === picked.key)?.malId ?? null : null;
  } catch (error) {
    logger.debug("tracking", `AniList search for a MyAnimeList id failed: ${error instanceof Error ? error.message : String(error)}`);
    return null;
  }
}

/** The best match among the service's search results, when it is a sure one. */
async function matchByName(provider: TrackerProvider, token: string, anime: AnimeTitle): Promise<TrackerMediaDetails | null> {
  const wanted: Comparable = { names: trackerNamesOf(anime), year: anime.year ?? null, type: anime.type ?? null };
  const results = new Map<number, TrackerMediaDetails>();
  for (const query of searchQueriesFor(wanted.names, 2)) {
    for (const media of await provider.search(token, query, 8)) results.set(media.id, media);
  }
  const picked = pickConfident(wanted, [...results.values()].map((media) => ({
    key: media.id,
    comparable: { names: media.names, year: media.year, type: anilistFormatToType(media.format) },
  })));
  return picked ? results.get(picked.key) ?? null : null;
}

/**
 * The entry this title is on the service, linking it first when that is safe. Null when it is not
 * linked and cannot be matched for sure, was unlinked by hand, or there is nothing to match by.
 */
async function ensureLink(provider: TrackerProvider, token: string, sourceId: string, animeId: string, anime: AnimeTitle | null): Promise<LinkRow | null> {
  const tracker = provider.id;
  const existing = await getLinkRow(tracker, sourceId, animeId);
  if (existing?.remoteId != null) return existing;
  const key = `${sourceId}/${animeId}`;
  if (existing?.linkedBy === "user") return null;

  let media: TrackerMediaDetails | null = null;
  const known = anime && trackerNamesOf(anime).length > 0 ? anime : await knownAnime(sourceId, animeId);
  let malId = await sharedMalId(tracker, sourceId, animeId);
  // A name search is a few requests: not again for a while after one found nothing.
  const searchedLately = existing !== null && Date.now() - existing.checkedAt < RETRY_UNMATCHED_MS;
  if (malId == null && known && !searchedLately) malId = await malIdByAniListSearch(known);
  if (malId != null) {
    try {
      media = await provider.media(token, malId);
    } catch (error) {
      logger.debug("tracking", `${key}: ${provider.name} has no title ${malId}: ${error instanceof Error ? error.message : String(error)}`);
    }
  }
  if (!media) {
    if (searchedLately || !known) return null;
    media = await matchByName(provider, token, known);
  }
  const row: LinkRow = { tracker, sourceId, animeId, remoteId: media?.id ?? null, remoteTitle: media?.title ?? null, linkedBy: "auto", checkedAt: Date.now() };
  await writeLinkRow(row);
  logger.info("tracking", media ? `${key} linked to ${provider.name} ${media.id} "${media.title}"${malId != null ? " (shared id)" : ""}` : `${key}: no sure ${provider.name} match`);
  return media ? row : null;
}

/** The highest episode watched to the end - what the services count as progress. */
async function watchedEpisodes(sourceId: string, animeId: string): Promise<number> {
  const rows = await getDb()
    .select({ episodeNumber: watchProgress.episodeNumber, watched: watchProgress.watched })
    .from(watchProgress)
    .where(and(eq(watchProgress.sourceId, sourceId), eq(watchProgress.titleId, animeId)))
    .all();
  return rows.filter((row) => row.watched).reduce((max, row) => Math.max(max, Math.floor(row.episodeNumber)), 0);
}

async function pushProgress(provider: TrackerProvider, token: string, viewerId: number, row: LinkRow): Promise<void> {
  if (row.remoteId == null) return;
  const watched = await watchedEpisodes(row.sourceId, row.animeId);
  if (watched <= 0) return;
  const { media, entry } = await provider.entry(token, viewerId, row.remoteId);
  const change = progressChange(watched, entry, media.episodes);
  if (!change) return;
  await provider.save(token, viewerId, row.remoteId, change);
  logger.info("tracking", `${row.sourceId}/${row.animeId} -> ${provider.name} ${row.remoteId} ep ${change.progress}${change.status ? ` (${change.status})` : ""}`);
}

async function pushCategory(provider: TrackerProvider, token: string, viewerId: number, row: LinkRow, category: LibraryCategory): Promise<void> {
  if (row.remoteId == null) return;
  const { media, entry } = await provider.entry(token, viewerId, row.remoteId);
  const change = categoryChange(category, entry, media.episodes);
  if (!change) return;
  await provider.save(token, viewerId, row.remoteId, change);
  logger.info("tracking", `${row.sourceId}/${row.animeId} -> ${provider.name} ${row.remoteId} ${change.status}`);
}

/** Progress is written for a title in the library, or linked by hand. */
async function tracksProgress(row: LinkRow): Promise<boolean> {
  if (row.remoteId == null) return false;
  return row.linkedBy === "user" || (await inLibrary(row.sourceId, row.animeId));
}

async function syncing(tracker: TrackerId): Promise<boolean> {
  const session = await loadSession(tracker);
  return Boolean(session.accessToken && session.user && !session.needsSignIn && !session.syncOff);
}

// One title's pushes to one service run one after another, so two never read the same old entry.
const queues = new Map<string, Promise<void>>();

function serialize(provider: TrackerProvider, key: string, work: (token: string, viewerId: number) => Promise<void>): void {
  const queueKey = `${provider.id}:${key}`;
  const next = (queues.get(queueKey) ?? Promise.resolve())
    .then(async () => {
      if (!(await syncing(provider.id))) return;
      await withToken(provider.id, provider, work);
    })
    .catch((error: unknown) => {
      if (error instanceof TrackerSignedOutError) return;
      logger.warn("tracking", `${key} not synced to ${provider.name}: ${error instanceof Error ? error.message : String(error)}`);
    });
  queues.set(queueKey, next);
  void next.finally(() => {
    if (queues.get(queueKey) === next) queues.delete(queueKey);
  });
}

/** The library changed: a changed category goes as a status, with progress made before the link. */
export function onLibraryChanged(provider: TrackerProvider, change: { sourceId: string; animeId: string; anime: AnimeTitle | null; previous: LibraryCategory | null; category: LibraryCategory | null }): void {
  if (change.category === null || change.category === change.previous) return;
  const category = change.category;
  serialize(provider, `${change.sourceId}/${change.animeId}`, async (token, viewerId) => {
    const row = await ensureLink(provider, token, change.sourceId, change.animeId, change.anime);
    if (!row) return;
    await pushCategory(provider, token, viewerId, row, category);
    await pushProgress(provider, token, viewerId, row);
    emitTrackingChanged(provider.id);
  });
}

/** An episode was just watched to the end. */
export function onEpisodeWatched(provider: TrackerProvider, sourceId: string, animeId: string): void {
  serialize(provider, `${sourceId}/${animeId}`, async (token, viewerId) => {
    const row = await getLinkRow(provider.id, sourceId, animeId);
    if (!row || !(await tracksProgress(row))) return;
    await pushProgress(provider, token, viewerId, row);
    emitTrackingChanged(provider.id);
  });
}

function linkView(provider: TrackerProvider, row: LinkRow, media: TrackerMediaDetails, entry: TrackerEntry | null): TrackerLink {
  return {
    tracker: provider.id,
    sourceId: row.sourceId,
    animeId: row.animeId,
    linkedBy: row.linkedBy === "user" ? "user" : "auto",
    media,
    entry: entry ? { status: entry.status, progress: entry.progress, favourite: false, score: entry.score } : null,
  };
}

/** Signed out (or refused): the title page shows nothing for the service rather than an error. */
async function guarded<T>(provider: TrackerProvider, work: (token: string, viewerId: number) => Promise<T>, signedOut: T): Promise<T> {
  try {
    return await withToken(provider.id, provider, work);
  } catch (error) {
    if (error instanceof TrackerSignedOutError) return signedOut;
    throw error;
  }
}

/** The title's link and the account's entry for it; a title in the library is linked on the way,
 * and progress that did not get through before is sent now. */
export function getLink(provider: TrackerProvider, sourceId: string, animeId: string, find = false): Promise<TrackerLink | null> {
  return guarded(provider, async (token, viewerId) => {
    // `find`: the title page's trackers dialog looks for a title outside the library too.
    const row = find || (await inLibrary(sourceId, animeId))
      ? await ensureLink(provider, token, sourceId, animeId, null)
      : await getLinkRow(provider.id, sourceId, animeId);
    if (!row || row.remoteId == null) return null;
    const { media, entry } = await provider.entry(token, viewerId, row.remoteId);
    if ((await tracksProgress(row)) && (await watchedEpisodes(sourceId, animeId)) > (entry?.progress ?? 0)) {
      onEpisodeWatched(provider, sourceId, animeId);
    }
    return linkView(provider, row, media, entry);
  }, null);
}

export function search(provider: TrackerProvider, query: string): Promise<TrackerMediaDetails[]> {
  return guarded(provider, (token) => provider.search(token, query, 12), []);
}

/** A link picked by hand (or removed: null). The title's state goes there right away, unless
 * syncing is off. */
export function setLink(provider: TrackerProvider, sourceId: string, animeId: string, mediaId: number | null): Promise<TrackerLink | null> {
  return guarded(provider, async (token, viewerId) => {
    if (mediaId == null) {
      await writeLinkRow({ tracker: provider.id, sourceId, animeId, remoteId: null, remoteTitle: null, linkedBy: "user", checkedAt: Date.now() });
      logger.info("tracking", `${sourceId}/${animeId}: unlinked from ${provider.name} by hand`);
      emitTrackingChanged(provider.id);
      return null;
    }
    const media = await provider.media(token, mediaId);
    const row: LinkRow = { tracker: provider.id, sourceId, animeId, remoteId: media.id, remoteTitle: media.title, linkedBy: "user", checkedAt: Date.now() };
    await writeLinkRow(row);
    logger.info("tracking", `${sourceId}/${animeId}: linked by hand to ${provider.name} ${media.id} "${media.title}"`);
    if (await syncing(provider.id)) {
      const local = await getDb().select().from(library).where(and(eq(library.sourceId, sourceId), eq(library.animeId, animeId))).get();
      if (local) await pushCategory(provider, token, viewerId, row, local.category as LibraryCategory);
      await pushProgress(provider, token, viewerId, row);
    }
    emitTrackingChanged(provider.id);
    const current = await provider.entry(token, viewerId, media.id);
    return linkView(provider, row, current.media, current.entry);
  }, null);
}

/** The tracker title a source title is linked to, for any tracker; null when it is not. */
export async function linkedMediaId(tracker: TrackerId, sourceId: string, animeId: string): Promise<number | null> {
  return (await getLinkRow(tracker, sourceId, animeId))?.remoteId ?? null;
}

/**
 * The person edited the entry from the title page: they keep this title on that list, so its link
 * counts as theirs - progress follows it even outside the library, and it is never re-matched.
 */
export async function confirmLink(tracker: TrackerId, sourceId: string, animeId: string): Promise<void> {
  const row = await getLinkRow(tracker, sourceId, animeId);
  if (row?.remoteId == null || row.linkedBy === "user") return;
  await writeLinkRow({ ...row, linkedBy: "user", checkedAt: Date.now() });
  logger.info("tracking", `${sourceId}/${animeId}: ${tracker} link ${row.remoteId} kept by hand (edited from the title page)`);
}
