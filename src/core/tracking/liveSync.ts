import { rememberMalId } from "./importLinks";
// Live tracking: the library mirrored to AniList, MyAnimeList and Shikimori as it changes, under
// rules that protect someone's account:
// - only forward: progress is raised, never lowered, and nothing is ever deleted there;
// - a status goes only when the category was actually changed here, so refreshing a title's stored
//   data can never overwrite something set on the website;
// - a title is linked on its own only on a near-certain match (matching.ts), and a link picked by
//   hand (or a title unlinked by hand) is never replaced;
// - only titles in the library, or linked by hand, get progress written;
// - nothing at all is written while the person has syncing turned off for that service.
//
// Where the service's ids are MyAnimeList's (Shikimori's are too), linking looks for that id first,
// from a link to another service; only without one is the service searched by name. AniList has ids of
// its own and is searched by name. Favourites are mirrored where the service has them (AniList).
// Every push is fire-and-forget: the library change is local and succeeds either way, a push that
// failed is made again (pendingSync.ts), and opening the title page catches up its progress (getLink).
import { and, eq, ne } from "drizzle-orm";
import type { AnimeTitle, LibraryCategory, TrackerId, TrackerLink, TrackerMediaDetails } from "@shared/types";
import { library, trackerLinks, watchProgress, cachedAnime } from "../db/schema";
import { logger } from "../logger";
import { parseCachedTitle } from "../offlineCache";
import { getPlatform } from "../platform";
import { aniListNames, aniListYear, malIdOfAniList, searchMedia } from "./anilist";
import { allNamesOf, anilistFormatToType, pickConfident, searchQueriesFor, type Comparable } from "./matching";
import { TrackerSignedOutError, emitTrackingChanged, withToken } from "./oauth";
import { withEntryLock } from "./entryLock";
import { dropListCache, recordEntryWrite } from "./listCache";
import { isCurrentPending, leavingFavourites, pendingPushesAllowed, pushDone, pushFailed, type PendingPush } from "./pendingSync";
import { TrackerNotFoundError, type TrackerEntry, type TrackerService } from "./provider";
import { favouriteChange, progressChange, syncChange } from "./rules";
import { loadSession, sessionEpoch, updateSession } from "./session";

const getDb = () => getPlatform().db.get();

/** A title searched for and not found is looked for again after this long - sites add titles. */
const RETRY_UNMATCHED_MS = 7 * 24 * 60 * 60 * 1000;

export type LinkRow = typeof trackerLinks.$inferSelect;

export async function getLinkRow(tracker: TrackerId, sourceId: string, animeId: string): Promise<LinkRow | null> {
  const row = await getDb()
    .select()
    .from(trackerLinks)
    .where(and(eq(trackerLinks.tracker, tracker), eq(trackerLinks.sourceId, sourceId), eq(trackerLinks.animeId, animeId)))
    .get();
  return row ?? null;
}

/**
 * Stores a link and returns the one stored. A link the app made on its own never replaces one the
 * person made (or an unlink by hand) - a search that began before they picked the title by hand and
 * ended after must not undo it; the row then stays as theirs, and that is what comes back.
 */
export async function writeLinkRow(row: LinkRow): Promise<LinkRow> {
  await getDb()
    .insert(trackerLinks)
    .values(row)
    .onConflictDoUpdate({
      target: [trackerLinks.tracker, trackerLinks.sourceId, trackerLinks.animeId],
      set: { remoteId: row.remoteId, remoteTitle: row.remoteTitle, linkedBy: row.linkedBy, checkedAt: row.checkedAt },
      ...(row.linkedBy === "user" ? {} : { setWhere: ne(trackerLinks.linkedBy, "user") }),
    })
    .run();
  return (await getLinkRow(row.tracker as TrackerId, row.sourceId, row.animeId)) ?? row;
}

async function inLibrary(sourceId: string, animeId: string): Promise<boolean> {
  return Boolean(await getDb().select({ id: library.animeId }).from(library).where(and(eq(library.sourceId, sourceId), eq(library.animeId, animeId))).get());
}

const namesFor = (provider: TrackerService) => (anime: AnimeTitle): string[] => provider.namesOf?.(anime) ?? allNamesOf(anime);

/** The names and year the app knows for a title, without asking the source again: from the stored
 * data that has a name by `namesOf`. */
export async function knownAnime(sourceId: string, animeId: string, namesOf: (anime: AnimeTitle) => string[]): Promise<AnimeTitle | null> {
  const fromLibrary = await getDb().select().from(library).where(and(eq(library.sourceId, sourceId), eq(library.animeId, animeId))).get();
  const cached = await getDb().select().from(cachedAnime).where(and(eq(cachedAnime.sourceId, sourceId), eq(cachedAnime.animeId, animeId))).get();
  for (const json of [cached?.animeJson, fromLibrary?.animeJson]) {
    if (!json) continue;
    try {
      const anime = parseCachedTitle(sourceId, json);
      if (namesOf(anime).length > 0) return anime;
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
  // Not caught: a lookup that failed is no answer, and searching by name instead could link the
  // wrong season. The push fails and is made again later.
  return malIdOfAniList(aniList.remoteId);
}

/** The title a shared id names on this service, checked against what the app knows of it: a link
 * is never made on an id alone when the year says it is another title. */
function sameTitle(media: TrackerMediaDetails, malId: number, known: AnimeTitle | null): boolean {
  if (media.malId != null && media.malId !== malId) return false;
  const year = known?.year ?? null;
  return year == null || media.year == null || Math.abs(media.year - year) <= 1;
}

/**
 * The MyAnimeList id by way of AniList's public search, when nothing is linked yet: AniList files
 * titles under many names (Russian among them, often), where MyAnimeList's own search knows English
 * and Japanese only - and many sources name a title in Russian alone.
 */
async function malIdByAniListSearch(anime: AnimeTitle): Promise<number | null> {
  const wanted: Comparable = { names: allNamesOf(anime), year: anime.year ?? null, type: anime.type ?? null };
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
async function matchByName(provider: TrackerService, token: string, anime: AnimeTitle): Promise<TrackerMediaDetails | null> {
  const wanted: Comparable = { names: namesFor(provider)(anime), year: anime.year ?? null, type: anime.type ?? null };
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

/** Which MyAnimeList title this is, for imports that meet it again; MyAnimeList's own say it already. */
async function keepMalId(tracker: TrackerId, media: TrackerMediaDetails): Promise<void> {
  if (tracker !== "mal") await rememberMalId(tracker, media.id, media.malId);
}

/**
 * The entry this title is on the service, linking it first when that is safe. Null when it is not
 * linked and cannot be matched for sure, was unlinked by hand, or there is nothing to match by.
 */
async function ensureLink(provider: TrackerService, token: string, sourceId: string, animeId: string, anime: AnimeTitle | null): Promise<LinkRow | null> {
  const tracker = provider.id;
  const existing = await getLinkRow(tracker, sourceId, animeId);
  if (existing?.remoteId != null) return existing;
  const key = `${sourceId}/${animeId}`;
  // Unlinked by hand: that is an answer, not a gap to fill.
  if (existing?.linkedBy === "user") return null;

  let media: TrackerMediaDetails | null = null;
  const namesOf = namesFor(provider);
  const known = anime && namesOf(anime).length > 0 ? anime : await knownAnime(sourceId, animeId, namesOf);
  let malId = provider.idsAreMal ? await sharedMalId(tracker, sourceId, animeId) : null;
  // A name search is a few requests: not again for a while after one found nothing.
  const searchedLately = existing !== null && Date.now() - existing.checkedAt < RETRY_UNMATCHED_MS;
  if (provider.idsAreMal && malId == null && known && !searchedLately) malId = await malIdByAniListSearch(known);
  if (malId != null) {
    try {
      media = await provider.media(token, malId);
    } catch (error) {
      // Only an answer that there is no such title moves on to a search by name; a timeout, a
      // refusal or the service being down says nothing, and is thrown (the push is made again later).
      if (!(error instanceof TrackerNotFoundError)) throw error;
      logger.debug("tracking", `${key}: ${provider.name} has no title ${malId}`);
    }
    if (media && !sameTitle(media, malId, known)) {
      logger.info("tracking", `${key}: ${provider.name} ${media.id} "${media.title}" (${media.year ?? "?"}) does not look like this title; not linked`);
      const stored = await writeLinkRow({ tracker, sourceId, animeId, remoteId: null, remoteTitle: null, linkedBy: "auto", checkedAt: Date.now() });
      return stored.remoteId != null ? stored : null;
    }
  }
  if (!media) {
    if (searchedLately || !known) return null;
    media = await matchByName(provider, token, known);
  }
  const stored = await writeLinkRow({ tracker, sourceId, animeId, remoteId: media?.id ?? null, remoteTitle: media?.title ?? null, linkedBy: "auto", checkedAt: Date.now() });
  if (media) await keepMalId(tracker, media);
  if (stored.linkedBy === "user") {
    logger.info("tracking", `${key}: linked by hand while ${provider.name} was searched; the pick by hand stays`);
  } else {
    logger.info("tracking", media ? `${key} linked to ${provider.name} ${media.id} "${media.title}"${malId != null ? " (shared id)" : ""}` : `${key}: no sure ${provider.name} match`);
  }
  return stored.remoteId != null ? stored : null;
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

/** Progress is written for a title in the library, or linked by hand. */
async function tracksProgress(row: LinkRow): Promise<boolean> {
  if (row.remoteId == null) return false;
  return row.linkedBy === "user" || (await inLibrary(row.sourceId, row.animeId));
}

async function syncing(tracker: TrackerId): Promise<boolean> {
  const session = await loadSession(tracker);
  return Boolean(session.accessToken && session.user && !session.needsSignIn && !session.syncOff);
}

/**
 * Sends what the app has for the title - the category just picked (if this push is for one, moved
 * from `previous`) and the episodes watched here - in one write, the favourite beside it, worked out
 * from one reading of the entry, inside the entry's lock (entryLock.ts). Checked again right before
 * each write: the same sign-in (`sameSignIn`), syncing still on, and the title still linked to that
 * entry. True when something was written.
 */
async function pushState(provider: TrackerService, token: string, viewerId: number, row: LinkRow, sameSignIn: () => boolean, category: LibraryCategory | null, previous: LibraryCategory | null = null): Promise<boolean> {
  if (row.remoteId == null) return false;
  const remoteId = row.remoteId;
  const key = `${row.sourceId}/${row.animeId}`;
  const stillWanted = async () => {
    const reason = !(await syncing(provider.id)) ? "syncing turned off"
      : (await getLinkRow(provider.id, row.sourceId, row.animeId))?.remoteId !== remoteId ? "link changed"
        // Last, with nothing awaited after it.
        : !sameSignIn() ? "account changed" : null;
    if (reason) logger.info("tracking", `${key}: ${provider.name} ${reason} meanwhile, nothing sent`);
    return reason === null;
  };
  return withEntryLock(provider.id, remoteId, async () => {
    const current = await getLinkRow(provider.id, row.sourceId, row.animeId);
    if (current?.remoteId !== remoteId) return false;
    const watched = (await tracksProgress(current)) ? await watchedEpisodes(row.sourceId, row.animeId) : 0;
    if (category === null && watched <= 0) return false;
    const { media, entry, favourite } = provider.syncEntry
      ? await provider.syncEntry(token, viewerId, remoteId)
      : await provider.entry(token, viewerId, remoteId);
    const change = syncChange(category, watched, entry, media.episodes);
    const favouriteNext = provider.toggleFavourite && category ? favouriteChange(previous, category, favourite ?? false) : null;
    if (!change && favouriteNext === null) {
      logger.debug("tracking", `${key}: ${provider.name} ${remoteId} left as it is (${entry?.status ?? "not listed"}, ep ${entry?.progress ?? 0}; watched here ${watched})`);
      return false;
    }
    if (!(await stillWanted())) return false;
    if (favouriteNext !== null) {
      await provider.toggleFavourite?.(token, remoteId);
      await dropListCache(provider.id);
      logger.info("tracking", `${key} -> ${provider.name} ${remoteId} favourite ${favouriteNext ? "on" : "off"}`);
    }
    if (favouriteNext !== null && sameSignIn()) await updateSession(provider.id, { lastSentAt: Date.now() });
    if (!change) return true;
    if (favouriteNext !== null && !(await stillWanted())) return true;
    await provider.save(token, viewerId, remoteId, change);
    // The stored list is the signed-in account's: a write that ended under another one is not in it.
    if (sameSignIn()) {
      await recordEntryWrite(provider.id, remoteId, change);
      if (sameSignIn()) await updateSession(provider.id, { lastSentAt: Date.now() });
    }
    logger.info("tracking", `${key} -> ${provider.name} ${remoteId}${change.status ? ` ${change.status}` : ""}${change.progress != null ? ` ep ${change.progress}` : ""}`);
    return true;
  });
}

// One title's pushes to one service run one after another, so two never read the same old entry.
const queues = new Map<string, Promise<void>>();

// A push that failed is kept and made again later (pendingSync.ts); `category` is what it was to send.
// It belongs to the account signed in when it was asked for (`owner`, when a retry says whose it is):
// if another one signs in before it is written, it waits for its own to come back.
function serialize(
  provider: TrackerService,
  sourceId: string,
  animeId: string,
  category: LibraryCategory | null,
  work: (token: string, viewerId: number, sameSignIn: () => boolean) => Promise<void>,
  { owner, leftFavourites = false, retry }: { owner?: number | undefined; leftFavourites?: boolean; retry?: PendingPush | undefined } = {},
): Promise<void> {
  const key = `${sourceId}/${animeId}`;
  const queueKey = `${provider.id}:${key}`;
  const epoch = sessionEpoch(provider.id);
  const signedIn = loadSession(provider.id).then((session) => (session.accessToken && session.user ? session.user.id : null));
  const push = async () => {
    const userId = await signedIn;
    if (!pendingPushesAllowed() || userId === null || (owner !== undefined && owner !== userId)) return;
    if (retry && !isCurrentPending(retry)) return;
    let sameAccount = true;
    let failure: string | undefined;
    const sameSignIn = () => pendingPushesAllowed() && sameAccount && epoch === sessionEpoch(provider.id);
    try {
      if (sameSignIn() && (await syncing(provider.id))) {
        await withToken(provider.id, provider, async (token, viewerId) => {
          sameAccount = viewerId === userId;
          if (sameSignIn()) await work(token, viewerId, sameSignIn);
        });
      }
      if (sameSignIn()) {
        await pushDone(provider.id, userId, sourceId, animeId, category, retry ?? "latest");
        return;
      }
      logger.info("tracking", `${key}: ${provider.name} account changed, the push waits for its own`);
    } catch (error) {
      // Signed out or refused: not a push to make again - the account asks to sign in instead.
      if (error instanceof TrackerSignedOutError && sameSignIn()) {
        await pushDone(provider.id, userId, sourceId, animeId, category, retry ?? "latest");
        return;
      }
      failure = error instanceof Error ? error.message : String(error);
      logger.warn("tracking", `${key} not synced to ${provider.name}, will try again: ${failure}`);
    }
    await pushFailed(provider.id, userId, sourceId, animeId, category, leftFavourites, failure, retry);
  };
  const next = (queues.get(queueKey) ?? Promise.resolve()).then(push).catch(() => undefined);
  queues.set(queueKey, next);
  void next.finally(() => {
    if (queues.get(queueKey) === next) queues.delete(queueKey);
  });
  return next;
}

/** Whether anything is on its way to the service right now. */
export function pushesRunning(tracker: TrackerId): boolean {
  return [...queues.keys()].some((key) => key.startsWith(`${tracker}:`));
}

/** The library changed: a changed category goes as a status, with progress made before the link. */
export async function onLibraryChanged(provider: TrackerService, change: { sourceId: string; animeId: string; anime: AnimeTitle | null; previous: LibraryCategory | null; category: LibraryCategory | null }, owner?: number, retry?: PendingPush): Promise<void> {
  if (change.category === null || change.category === change.previous) return;
  const category = change.category;
  return serialize(provider, change.sourceId, change.animeId, category, async (token, viewerId, sameSignIn) => {
    const row = await ensureLink(provider, token, change.sourceId, change.animeId, change.anime);
    if (!row) return;
    // Leaving favourites may still be owed from a push that did not get through.
    const previous = (await leavingFavourites(provider.id, viewerId, change.sourceId, change.animeId)) ? "favorite" : change.previous;
    if (await pushState(provider, token, viewerId, row, sameSignIn, category, previous)) emitTrackingChanged(provider.id);
  }, { owner, leftFavourites: change.previous === "favorite", retry });
}

/** An episode was just watched to the end. */
export function onEpisodeWatched(provider: TrackerService, sourceId: string, animeId: string, owner?: number, retry?: PendingPush): Promise<void> {
  return serialize(provider, sourceId, animeId, null, async (token, viewerId, sameSignIn) => {
    const row = await getLinkRow(provider.id, sourceId, animeId);
    if (!row || !(await tracksProgress(row))) return;
    if (await pushState(provider, token, viewerId, row, sameSignIn, null)) emitTrackingChanged(provider.id);
  }, { owner, retry });
}

export function linkView(provider: TrackerService, row: LinkRow, media: TrackerMediaDetails, entry: TrackerEntry | null, favourite = false): TrackerLink {
  return {
    tracker: provider.id,
    sourceId: row.sourceId,
    animeId: row.animeId,
    linkedBy: row.linkedBy === "user" ? "user" : "auto",
    media,
    entry: entry || favourite ? { status: entry?.status ?? null, progress: entry?.progress ?? 0, favourite, score: entry?.score ?? null } : null,
  };
}

/** Signed out (or refused): the title page shows nothing for the service rather than an error. */
export async function guarded<T>(provider: TrackerService, work: (token: string, viewerId: number) => Promise<T>, signedOut: T): Promise<T> {
  try {
    return await withToken(provider.id, provider, work);
  } catch (error) {
    if (error instanceof TrackerSignedOutError) return signedOut;
    throw error;
  }
}

/** The title's link and the account's entry for it; a title in the library is linked on the way,
 * and progress that did not get through before is sent now. */
export function getLink(provider: TrackerService, sourceId: string, animeId: string, find = false): Promise<TrackerLink | null> {
  return guarded(provider, async (token, viewerId) => {
    // `find`: the title page's trackers dialog looks for a title outside the library too.
    const row = find || (await inLibrary(sourceId, animeId))
      ? await ensureLink(provider, token, sourceId, animeId, null)
      : await getLinkRow(provider.id, sourceId, animeId);
    if (!row || row.remoteId == null) return null;
    const { media, entry, favourite } = await provider.entry(token, viewerId, row.remoteId);
    // Behind only by what a push would actually send: 27 episodes watched of a title the service
    // counts 26 is not behind, and asking again on every read would never end.
    if ((await tracksProgress(row)) && progressChange(await watchedEpisodes(sourceId, animeId), entry, media.episodes) !== null) {
      void onEpisodeWatched(provider, sourceId, animeId);
    }
    return linkView(provider, row, media, entry, favourite);
  }, null);
}

export function search(provider: TrackerService, query: string): Promise<TrackerMediaDetails[]> {
  return guarded(provider, (token) => provider.search(token, query, 12), []);
}

/** A link picked by hand (or removed: null). The title's state goes there right away, unless
 * syncing is off. */
export function setLink(provider: TrackerService, sourceId: string, animeId: string, mediaId: number | null): Promise<TrackerLink | null> {
  const epoch = sessionEpoch(provider.id);
  return guarded(provider, async (token, viewerId) => {
    if (mediaId == null) {
      await writeLinkRow({ tracker: provider.id, sourceId, animeId, remoteId: null, remoteTitle: null, linkedBy: "user", checkedAt: Date.now() });
      logger.info("tracking", `${sourceId}/${animeId}: unlinked from ${provider.name} by hand`);
      emitTrackingChanged(provider.id);
      return null;
    }
    const media = await provider.media(token, mediaId);
    const row = await writeLinkRow({ tracker: provider.id, sourceId, animeId, remoteId: media.id, remoteTitle: media.title, linkedBy: "user", checkedAt: Date.now() });
    await keepMalId(provider.id, media);
    logger.info("tracking", `${sourceId}/${animeId}: linked by hand to ${provider.name} ${media.id} "${media.title}"`);
    const local = await getDb().select().from(library).where(and(eq(library.sourceId, sourceId), eq(library.animeId, animeId))).get();
    // pushState checks that syncing is on.
    await pushState(provider, token, viewerId, row, () => epoch === sessionEpoch(provider.id), local ? (local.category as LibraryCategory) : null);
    emitTrackingChanged(provider.id);
    const current = await provider.entry(token, viewerId, media.id);
    return linkView(provider, row, current.media, current.entry, current.favourite);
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
