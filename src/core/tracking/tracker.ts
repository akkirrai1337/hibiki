import { importLinks, rememberMalId } from "./importLinks";
// Live tracking: the library mirrored to AniList as it changes, the way Aniyomi's trackers work.
//
// The Kotlin app synced in batches - an import, and a "send" behind a preview - so a finished episode
// reached AniList only when someone opened that dialog. Here each change goes when it happens. The
// Kotlin app's safety rules stay, because this writes to someone's account:
// - only forward: progress is raised, never lowered, and nothing is ever deleted on AniList;
// - a status goes only when the category was actually changed here, so refreshing a title's stored
//   data can never overwrite something set on the website;
// - a title is linked on its own only on a near-certain, unambiguous match (matching.ts); anything
//   less waits for the person to pick, and a pick by hand is never replaced.
//
// Every push is fire-and-forget, like the source-account sync beside it (api/library.ts): a library
// change is local and succeeds whether or not AniList is reachable. A push that failed is made good
// by the next one, and opening the title page reconciles its progress (getLink).
import { and, eq, ne } from "drizzle-orm";
import { IPC } from "@shared/ipc";
import type { AnimeTitle, LibraryCategory, TrackerAccount, TrackerEntryChange, TrackerId, TrackerImportReport, TrackerLink, TrackerListEntry, TrackerMedia, TrackerMediaDetails } from "@shared/types";
import { cachedAnime, library, trackerLinks, watchProgress } from "../db/schema";
import { logger } from "../logger";
import { parseCachedTitle } from "../offlineCache";
import { getPlatform } from "../platform";
import {
  ANILIST_REDIRECT,
  AniListAuthError,
  aniListNames,
  aniListYear,
  anilistAuthorizeUrl,
  deleteEntry,
  anilistClientId,
  getMediaDetails,
  getMediaWithEntry,
  getUserLibrary,
  getViewer,
  parseAniListRedirect,
  saveEntry,
  searchMedia,
  toTrackerMedia,
  toggleFavourite,
  type AniListMedia,
} from "./anilist";
import { anilistFormatToType, pickConfident, scoreMatch, searchQueriesFor, trackerNamesOf, type Comparable } from "./matching";
import { withEntryLock } from "./entryLock";
import { dropListCache, recordEntryWrite } from "./listCache";
import { pushDone, pushFailed } from "./pendingSync";
import { favouriteChange, importedCategory, progressChange, syncChange } from "./rules";
import { loadSession, newSessionEpoch, saveSession, updateSession } from "./session";

const TRACKER: TrackerId = "anilist";
const getDb = () => getPlatform().db.get();

/** A title searched for and not found is looked for again after this long - sites add titles. */
const RETRY_UNMATCHED_MS = 7 * 24 * 60 * 60 * 1000;
/** How long a sign-in started here waits for its redirect; one arriving without one is refused. */
const SIGN_IN_WINDOW_MS = 15 * 60 * 1000;

// --- the account -----------------------------------------------------------------------------------

function emitChanged(): void {
  getPlatform().events.emit(IPC.trackingChanged, TRACKER);
}

/** The token for a push the app makes on its own: none while syncing is turned off. */
async function syncToken(): Promise<string | null> {
  return (await loadSession(TRACKER)).syncOff ? null : activeToken();
}

/** The token to send, or null when signed out, ran out, or refused before. */
async function activeToken(): Promise<string | null> {
  const session = await loadSession(TRACKER);
  if (!session.accessToken || session.needsSignIn) return null;
  if (session.expiresAt != null && session.expiresAt <= Date.now()) {
    await updateSession(TRACKER, { needsSignIn: true });
    logger.warn("tracking", "AniList token expired; sign-in needed");
    emitChanged();
    return null;
  }
  return session.accessToken;
}

/** A request was refused for the token: keep the account on screen, asking to sign in again. */
async function markSignInNeeded(): Promise<void> {
  const session = await loadSession(TRACKER);
  if (session.needsSignIn) return;
  await updateSession(TRACKER, { needsSignIn: true });
  logger.warn("tracking", "AniList refused the token; sign-in needed");
  emitChanged();
}

export async function getAccount(): Promise<TrackerAccount> {
  const session = await loadSession(TRACKER);
  const expired = session.expiresAt != null && session.expiresAt <= Date.now();
  return {
    tracker: TRACKER,
    configured: anilistClientId() !== "",
    user: session.accessToken ? (session.user ?? null) : null,
    expiresAt: session.expiresAt ?? null,
    needsSignIn: Boolean(session.accessToken) && (Boolean(session.needsSignIn) || expired),
    signInError: session.signInError ?? null,
    sync: !session.syncOff,
  };
}

/** In the system browser; the redirect arrives as a deep link (completeSignIn). */
export async function beginSignIn(): Promise<void> {
  const clientId = anilistClientId();
  if (!clientId) throw new Error("This build has no AniList client id");
  await updateSession(TRACKER, { pendingSince: Date.now(), signInError: null });
  logger.info("tracking", "AniList sign-in started in the browser");
  await getPlatform().app.openExternal(anilistAuthorizeUrl(clientId));
}

/** Whether `url` is AniList coming back from a sign-in - for the hosts' deep-link handlers. */
export function isAniListRedirect(url: string): boolean {
  return url.toLowerCase().startsWith(ANILIST_REDIRECT);
}

/** Finishes a sign-in from the redirect the browser handed to the app. Never throws: the outcome is
 * in the account (user, or signInError) and announced through trackingChanged. */
export async function completeSignIn(url: string): Promise<void> {
  const session = await loadSession(TRACKER);
  const redirect = parseAniListRedirect(url);
  logger.info("tracking", `AniList sign-in redirect received (${redirect ? (redirect.ok ? "with a token" : "with an error") : "unreadable"})`);
  // Ends this sign-in only: one started since, or finished since, is left as it is.
  const fail = async (error: string) => {
    logger.warn("tracking", `AniList sign-in failed: ${error.slice(0, 200)}`);
    if ((await loadSession(TRACKER)).pendingSince !== session.pendingSince) return;
    await updateSession(TRACKER, { pendingSince: null, signInError: error.slice(0, 200) });
    emitChanged();
  };
  if (!redirect) return;
  if (!session.pendingSince || Date.now() - session.pendingSince > SIGN_IN_WINDOW_MS) {
    // The browser handing the same redirect over again (a reload, a second "open hibiki"), after
    // the sign-in it finished: nothing to do, and no error over an account that works.
    if (session.accessToken && !session.needsSignIn) {
      logger.info("tracking", "AniList sign-in redirect ignored: no sign-in is waiting and the account is signed in");
      return;
    }
    await fail("no sign-in was started from this app");
    return;
  }
  if (!redirect.ok) {
    await fail(redirect.error);
    return;
  }
  try {
    const user = await getViewer(redirect.accessToken);
    newSessionEpoch(TRACKER);
    await saveSession(TRACKER, {
      syncOff: session.syncOff,
      accessToken: redirect.accessToken,
      expiresAt: redirect.expiresInSeconds != null ? Date.now() + redirect.expiresInSeconds * 1000 : null,
      user,
      needsSignIn: false,
      pendingSince: null,
      signInError: null,
    });
    logger.info("tracking", `AniList signed in as ${user.name}`);
    emitChanged();
  } catch (error) {
    await fail(error instanceof Error ? error.message : String(error));
  }
}

export async function signOut(): Promise<void> {
  // Links stay: they describe titles, not the account, and are right for whoever signs in next.
  newSessionEpoch(TRACKER);
  await saveSession(TRACKER, { syncOff: (await loadSession(TRACKER)).syncOff });
  logger.info("tracking", "AniList signed out");
  emitChanged();
}

// --- links -----------------------------------------------------------------------------------------

type LinkRow = typeof trackerLinks.$inferSelect;

async function getLinkRow(sourceId: string, animeId: string): Promise<LinkRow | null> {
  const row = await getDb()
    .select()
    .from(trackerLinks)
    .where(and(eq(trackerLinks.tracker, TRACKER), eq(trackerLinks.sourceId, sourceId), eq(trackerLinks.animeId, animeId)))
    .get();
  return row ?? null;
}

/** Stores a link and returns the one stored; one made on the app's own never replaces one the
 * person made (see writeLinkRow in liveSync.ts). */
async function writeLinkRow(row: LinkRow): Promise<LinkRow> {
  await getDb()
    .insert(trackerLinks)
    .values(row)
    .onConflictDoUpdate({
      target: [trackerLinks.tracker, trackerLinks.sourceId, trackerLinks.animeId],
      set: { remoteId: row.remoteId, remoteTitle: row.remoteTitle, linkedBy: row.linkedBy, checkedAt: row.checkedAt },
      ...(row.linkedBy === "user" ? {} : { setWhere: ne(trackerLinks.linkedBy, "user") }),
    })
    .run();
  return (await getLinkRow(row.sourceId, row.animeId)) ?? row;
}

async function libraryRow(sourceId: string, animeId: string) {
  return (await getDb().select().from(library).where(and(eq(library.sourceId, sourceId), eq(library.animeId, animeId))).get()) ?? null;
}

/** What the app knows about a title's names and year without asking the source again. */
async function knownAnime(sourceId: string, animeId: string): Promise<AnimeTitle | null> {
  const fromLibrary = await libraryRow(sourceId, animeId);
  const cached = await getDb().select().from(cachedAnime).where(and(eq(cachedAnime.sourceId, sourceId), eq(cachedAnime.animeId, animeId))).get();
  // The fuller of the two: a library row pulled from a source account may hold only a Russian name.
  for (const json of [cached?.animeJson, fromLibrary?.animeJson]) {
    if (!json) continue;
    try {
      const anime = parseCachedTitle(sourceId, json);
      if (trackerNamesOf(anime).length > 0) return anime;
    } catch {
      // A damaged row is as good as none.
    }
  }
  return null;
}

function comparableOf(anime: AnimeTitle): Comparable {
  return { names: trackerNamesOf(anime), year: anime.year ?? null, type: anime.type ?? null };
}

/**
 * The AniList entry this title is, linking it first when that is safe. Null when it is not linked
 * and either cannot be matched with confidence, was unlinked by hand, or there is nothing to match by.
 */
async function ensureLink(token: string, sourceId: string, animeId: string, anime: AnimeTitle | null): Promise<LinkRow | null> {
  const existing = await getLinkRow(sourceId, animeId);
  if (existing?.remoteId != null) return existing;
  const key = `${sourceId}/${animeId}`;
  // Unlinked by hand: that is an answer, not a gap to fill.
  if (existing?.linkedBy === "user") {
    logger.debug("tracking", `${key}: unlinked by hand, not matching`);
    return null;
  }
  if (existing && Date.now() - existing.checkedAt < RETRY_UNMATCHED_MS) {
    logger.debug("tracking", `${key}: no match last time (${new Date(existing.checkedAt).toISOString()}), not searching again yet`);
    return null;
  }

  const known = anime && trackerNamesOf(anime).length > 0 ? anime : await knownAnime(sourceId, animeId);
  if (!known) {
    logger.debug("tracking", `${key}: no names known to match by`);
    return null;
  }
  const wanted = comparableOf(known);
  const candidates: Array<{ key: number; comparable: Comparable; media: AniListMedia }> = [];
  const queries = searchQueriesFor(wanted.names, 2);
  logger.debug("tracking", `${key}: matching on AniList by ${JSON.stringify(queries)} (year ${wanted.year ?? "?"}, ${wanted.type ?? "?"})`);
  for (const query of queries) {
    for (const media of await searchMedia(token, query, 8)) {
      candidates.push({ key: media.id, media, comparable: { names: aniListNames(media), year: aniListYear(media), type: anilistFormatToType(media.format) } });
    }
  }
  const picked = pickConfident(wanted, candidates);
  const media = picked ? candidates.find((candidate) => candidate.key === picked.key)?.media : undefined;
  const row: LinkRow = {
    tracker: TRACKER,
    sourceId,
    animeId,
    remoteId: media?.id ?? null,
    remoteTitle: media ? toTrackerMedia(media).title : null,
    linkedBy: "auto",
    checkedAt: Date.now(),
  };
  const stored = await writeLinkRow(row);
  if (media) await rememberMalId(TRACKER, media.id, media.idMal);
  if (stored.linkedBy === "user") {
    logger.info("tracking", `${key}: linked by hand while AniList was searched; the pick by hand stays`);
  } else {
    logger.info("tracking", media
      ? `${key} linked to AniList ${media.id} "${row.remoteTitle}"`
      : `${key}: no confident AniList match among ${candidates.length} result(s)`);
  }
  return stored.remoteId != null ? stored : null;
}

// --- pushing ---------------------------------------------------------------------------------------

// One title's pushes run one after another: a category change and a finished episode a moment
// apart must not read the same old entry and overwrite each other's result.
const titleQueues = new Map<string, Promise<void>>();

// A push that failed is kept and made again later (pendingSync.ts); `category` is what it was to send.
function serialize(sourceId: string, animeId: string, category: LibraryCategory | null, work: () => Promise<void>): void {
  const key = `${sourceId}/${animeId}`;
  if (titleQueues.has(key)) logger.debug("tracking", `${key}: queued behind the push in progress`);
  const previous = titleQueues.get(key) ?? Promise.resolve();
  const next = previous
    .then(async () => {
      await work();
      await pushDone(TRACKER, sourceId, animeId, category);
    })
    .catch(async (error: unknown) => {
      if (error instanceof AniListAuthError) {
        await markSignInNeeded();
        await pushDone(TRACKER, sourceId, animeId, category);
        return;
      }
      logger.warn("tracking", `${key} not synced to AniList, will try again: ${error instanceof Error ? error.message : String(error)}`);
      await pushFailed(TRACKER, sourceId, animeId, category);
    })
    .catch(() => undefined);
  titleQueues.set(key, next);
  void next.finally(() => {
    if (titleQueues.get(key) === next) titleQueues.delete(key);
  });
}

/** The highest episode watched to the end - what AniList counts as progress. */
async function watchedEpisodes(sourceId: string, animeId: string): Promise<number> {
  const rows = await getDb()
    .select({ episodeNumber: watchProgress.episodeNumber, watched: watchProgress.watched })
    .from(watchProgress)
    .where(and(eq(watchProgress.sourceId, sourceId), eq(watchProgress.titleId, animeId)))
    .all();
  return rows.filter((row) => row.watched).reduce((max, row) => Math.max(max, Math.floor(row.episodeNumber)), 0);
}

/**
 * Sends the category just picked (if this push is for one, favourite included) and the episodes
 * watched here, worked out from one reading of the entry, inside the entry's lock (entryLock.ts).
 * Checked again right before writing: syncing still on, the title still linked to that entry. True
 * when something was written.
 */
async function pushState(row: LinkRow, category: LibraryCategory | null, previous: LibraryCategory | null = null): Promise<boolean> {
  if (row.remoteId == null) return false;
  const remoteId = row.remoteId;
  const key = `${row.sourceId}/${row.animeId}`;
  return withEntryLock(TRACKER, remoteId, async () => {
    const current = await getLinkRow(row.sourceId, row.animeId);
    if (current?.remoteId !== remoteId) return false;
    const watched = (await tracksProgress(current)) ? await watchedEpisodes(row.sourceId, row.animeId) : 0;
    if (category === null && watched <= 0) return false;
    // Read again now: syncing may have been turned off, or the account signed out, meanwhile.
    const token = await syncToken();
    if (!token) return false;
    const { media, entry, favourite } = await getMediaWithEntry(token, remoteId);
    let wrote = false;
    const favouriteNext = category ? favouriteChange(previous, category, favourite) : null;
    // ToggleFavourite flips whatever is there, so it goes only when the answer differs.
    if (favouriteNext !== null) {
      await toggleFavourite(token, remoteId);
      await dropListCache(TRACKER);
      wrote = true;
      logger.info("tracking", `${key} -> AniList ${remoteId} favourite ${favouriteNext ? "on" : "off"}`);
    }
    const change = syncChange(category === "favorite" ? null : category, watched, entry, media.episodes ?? null);
    if (!change) {
      logger.debug("tracking", `${key}: AniList ${remoteId} left as it is (${entry?.status ?? "not listed"}, ep ${entry?.progress ?? 0}; watched here ${watched})`);
      return wrote;
    }
    await saveEntry(token, remoteId, change);
    await recordEntryWrite(TRACKER, remoteId, change);
    logger.info("tracking", `${key} -> AniList ${remoteId}${change.status ? ` ${change.status}` : ""}${change.progress != null ? ` ep ${change.progress}` : ""}`);
    return true;
  });
}

/**
 * The library changed (api/library.ts calls this on every write). Only a *changed* category is
 * pushed; removing a title from the library leaves its AniList entry as it is.
 */
export function onLibraryChanged(change: { sourceId: string; animeId: string; anime: AnimeTitle | null; previous: LibraryCategory | null; category: LibraryCategory | null }): void {
  if (change.category === null || change.category === change.previous) return;
  const category = change.category;
  const key = `${change.sourceId}/${change.animeId}`;
  serialize(change.sourceId, change.animeId, category, async () => {
    const token = await syncToken();
    if (!token) return;
    logger.debug("tracking", `${key}: library ${change.previous ?? "none"} -> ${category}, pushing to AniList`);
    const row = await ensureLink(token, change.sourceId, change.animeId, change.anime);
    if (!row) return;
    // Progress made before the title was linked (watched first, added after) goes along with it.
    if (await pushState(row, category, change.previous)) emitChanged();
  });
}

/** A title the app may write progress for: in the library, or linked by hand. Watching one episode
 * of something to try it is not a reason for it to appear on someone's AniList. */
async function tracksProgress(row: LinkRow): Promise<boolean> {
  if (row.remoteId == null) return false;
  if (row.linkedBy === "user") return true;
  return (await libraryRow(row.sourceId, row.animeId)) !== null;
}

/** An episode was just watched to the end (api/library.ts's progress.upsert). */
export function onEpisodeWatched(sourceId: string, animeId: string): void {
  serialize(sourceId, animeId, null, async () => {
    const token = await syncToken();
    if (!token) return;
    const row = await getLinkRow(sourceId, animeId);
    if (!row || !(await tracksProgress(row))) {
      logger.debug("tracking", `${sourceId}/${animeId}: episode watched; ${row?.remoteId != null ? "not in the library" : "not linked"}, AniList left alone`);
      return;
    }
    if (await pushState(row, null)) emitChanged();
  });
}

// --- the title page --------------------------------------------------------------------------------

async function linkView(token: string, row: LinkRow): Promise<TrackerLink | null> {
  if (row.remoteId == null) return null;
  const { media, entry, favourite } = await getMediaWithEntry(token, row.remoteId);
  return {
    tracker: TRACKER,
    sourceId: row.sourceId,
    animeId: row.animeId,
    linkedBy: row.linkedBy === "user" ? "user" : "auto",
    media: toTrackerMedia(media),
    entry: entry || favourite ? { status: entry?.status ?? null, progress: entry?.progress ?? 0, favourite, score: entry?.score ?? null } : null,
  };
}

async function guarded<T>(work: (token: string) => Promise<T>, signedOut: T): Promise<T> {
  const token = await activeToken();
  if (!token) return signedOut;
  try {
    return await work(token);
  } catch (error) {
    if (error instanceof AniListAuthError) {
      await markSignInNeeded();
      return signedOut;
    }
    throw error;
  }
}

/**
 * The title's link and the account's entry for it. A title in the library is linked here if it was
 * not yet, and progress watched while AniList could not be reached is sent now.
 */
export function getLink(sourceId: string, animeId: string, find = false): Promise<TrackerLink | null> {
  return guarded(async (token) => {
    // `find`: asked for on the title page's trackers dialog, where a title outside the library is
    // looked for too - someone about to put it on their list.
    const inLibrary = (await libraryRow(sourceId, animeId)) !== null;
    const row = inLibrary || find ? await ensureLink(token, sourceId, animeId, null) : await getLinkRow(sourceId, animeId);
    if (!row || row.remoteId == null) return null;
    const view = await linkView(token, row);
    const watched = view && (await tracksProgress(row)) ? await watchedEpisodes(sourceId, animeId) : 0;
    // Behind only by what a push would actually send (27 watched of a title AniList counts 26 is not).
    if (view && progressChange(watched, view.entry ? { status: view.entry.status, progress: view.entry.progress } : null, view.media.episodes ?? null) !== null) {
      logger.info("tracking", `${sourceId}/${animeId}: AniList at ep ${view.entry?.progress ?? 0}, watched here ${watched}; catching up`);
      onEpisodeWatched(sourceId, animeId);
    }
    return view;
  }, null);
}

export function search(query: string): Promise<TrackerMedia[]> {
  return guarded(async (token) => (await searchMedia(token, query.trim(), 12)).map(toTrackerMedia), []);
}

/** A link picked by hand (or removed: null). The title's current state goes to AniList right away,
 * as it would have when it was first added, had the link been known then. */
export function setLink(sourceId: string, animeId: string, mediaId: number | null): Promise<TrackerLink | null> {
  return guarded(async (token) => {
    if (mediaId == null) {
      await writeLinkRow({ tracker: TRACKER, sourceId, animeId, remoteId: null, remoteTitle: null, linkedBy: "user", checkedAt: Date.now() });
      logger.info("tracking", `${sourceId}/${animeId}: unlinked from AniList by hand`);
      emitChanged();
      return null;
    }
    const { media } = await getMediaWithEntry(token, mediaId);
    const row = await writeLinkRow({ tracker: TRACKER, sourceId, animeId, remoteId: media.id, remoteTitle: toTrackerMedia(media).title, linkedBy: "user", checkedAt: Date.now() });
    await rememberMalId(TRACKER, media.id, media.idMal);
    logger.info("tracking", `${sourceId}/${animeId}: linked by hand to AniList ${media.id} "${row.remoteTitle}"`);
    const local = await libraryRow(sourceId, animeId);
    // pushState checks that syncing is on.
    await pushState(row, local ? (local.category as LibraryCategory) : null);
    emitChanged();
    return linkView(token, row);
  }, null);
}

/**
 * Takes the title off the account's list, asked for on the title page. It also stops syncing it:
 * otherwise the next finished episode would put it straight back, which would look like the delete
 * had failed. The link goes the way an unlink by hand does, so it is never re-made on its own.
 */
export function removeFromList(sourceId: string, animeId: string): Promise<TrackerLink | null> {
  return guarded(async (token) => {
    const row = await getLinkRow(sourceId, animeId);
    if (row?.remoteId == null) return null;
    const { entry } = await getMediaWithEntry(token, row.remoteId);
    if (entry?.id != null) await deleteEntry(token, entry.id);
    await dropListCache(TRACKER);
    logger.info("tracking", `${sourceId}/${animeId}: removed from the AniList list (${row.remoteId}), syncing stopped`);
    await writeLinkRow({ tracker: TRACKER, sourceId, animeId, remoteId: null, remoteTitle: null, linkedBy: "user", checkedAt: Date.now() });
    emitChanged();
    return null;
  }, null);
}

/** Puts the title in the account's favourites, or takes it out. */
export function setFavourite(sourceId: string, animeId: string, favourite: boolean): Promise<TrackerLink | null> {
  return guarded(async (token) => {
    const row = await getLinkRow(sourceId, animeId);
    if (row?.remoteId == null) return null;
    const current = await getMediaWithEntry(token, row.remoteId);
    // ToggleFavourite flips whatever is there, so it is sent only when the answer differs.
    if (current.favourite !== favourite) {
      await toggleFavourite(token, row.remoteId);
      await dropListCache(TRACKER);
    }
    logger.info("tracking", `${sourceId}/${animeId} -> AniList ${row.remoteId} favourite ${favourite ? "on" : "off"}${current.favourite === favourite ? " (already)" : ""}`);
    emitChanged();
    return linkView(token, row);
  }, null);
}

// --- the account's list ----------------------------------------------------------------------------

/** Signed in, or the reason it is not - for the calls that must say so rather than return nothing. */
async function requireToken(): Promise<string> {
  const token = await activeToken();
  if (!token) throw new AniListAuthError("Not signed in to AniList");
  return token;
}

async function withAuth<T>(work: (token: string) => Promise<T>): Promise<T> {
  const token = await requireToken();
  try {
    return await work(token);
  } catch (error) {
    if (error instanceof AniListAuthError) await markSignInNeeded();
    throw error;
  }
}

/** The account's whole AniList list, as AniList has it (favourites that are on no list included). */
export function listEntries(): Promise<TrackerListEntry[]> {
  return withAuth(async (token) => {
    const session = await loadSession(TRACKER);
    const userId = session.user?.id ?? (await getViewer(token)).id;
    return (await getUserLibrary(token, userId)).map((item) => {
      const media = toTrackerMedia(item.media);
      return {
        tracker: TRACKER,
        mediaId: item.media.id,
        malId: item.media.idMal ?? null,
        title: media.title,
        altTitle: media.altTitle,
        coverUrl: media.coverUrl,
        format: media.format,
        year: media.year,
        status: item.entry?.status ?? null,
        progress: item.entry?.progress ?? 0,
        episodes: media.episodes,
        score: item.entry?.score ?? null,
        favourite: item.favourite,
        updatedAt: item.entry?.updatedAt ?? null,
        url: media.url,
      } satisfies TrackerListEntry;
    });
  });
}

export function currentEntry(mediaId: number) {
  return withAuth((token) => getMediaWithEntry(token, mediaId));
}

/** One title with its synopsis. */
export function mediaDetails(mediaId: number): Promise<TrackerMediaDetails> {
  return withAuth(async (token) => {
    const media = await getMediaDetails(token, mediaId);
    return { ...toTrackerMedia(media), malId: media.idMal ?? null, names: aniListNames(media), description: media.description, finished: media.status === "FINISHED" };
  });
}

/** A write to the account's entry asked for by the person (not the library mirroring): it goes as
 * asked, lowering progress included. */
export function updateEntry(mediaId: number, change: TrackerEntryChange): Promise<void> {
  return withAuth(async (token) => {
    await saveEntry(token, mediaId, change);
    logger.info("tracking", `AniList ${mediaId} edited by hand: ${JSON.stringify(change)}`);
  });
}

// --- import ----------------------------------------------------------------------------------------

/** What the import needs of the extension runtime. */
export interface ImportRuntime {
  search(sourceId: string, request: { query: string }): Promise<AnimeTitle[]>;
  getById(sourceId: string, id: string): Promise<AnimeTitle>;
}

const IMPORT_CONCURRENCY = 3;

/**
 * The account's lists brought into the library, each title found on `sourceId`.
 *
 * AniList knows nothing of sources, so each entry is searched for there and taken only on a
 * confident match - a source's search results rarely carry a year, so the closest few by name are
 * opened for theirs before deciding. A title linked before is not searched again. The import writes
 * the library directly, not through library.upsert: what came from AniList has nothing to send back.
 */
export async function importLibrary(runtime: ImportRuntime, sourceId: string, onProgress: (done: number, total: number) => void): Promise<TrackerImportReport> {
  const token = await activeToken();
  if (!token) throw new AniListAuthError();
  const session = await loadSession(TRACKER);
  const userId = session.user?.id ?? (await getViewer(token)).id;
  let items;
  try {
    items = await getUserLibrary(token, userId);
  } catch (error) {
    if (error instanceof AniListAuthError) await markSignInNeeded();
    throw error;
  }

  const wanted = items
    .map((item) => ({ item, category: importedCategory(item.entry?.status ?? null, item.favourite) }))
    .filter((entry): entry is { item: typeof items[number]; category: LibraryCategory } => entry.category !== null);

  const linked = await getDb()
    .select()
    .from(trackerLinks)
    .where(and(eq(trackerLinks.tracker, TRACKER), eq(trackerLinks.sourceId, sourceId)))
    .all();
  const byMal = await importLinks(sourceId, new Set(), false);
  const animeIdByMedia = new Map(linked.filter((row) => row.remoteId != null).map((row) => [row.remoteId as number, row.animeId]));
  logger.info("tracking", `AniList import into ${sourceId} started: ${items.length} list entries, ${wanted.length} to bring in, ${animeIdByMedia.size} already linked here`);
  const startedAt = Date.now();

  const report: TrackerImportReport = { added: 0, updated: 0, unmatched: [], failed: 0 };
  let done = 0;
  onProgress(0, wanted.length);

  let next = 0;
  const worker = async () => {
    for (;;) {
      const current = wanted[next++];
      if (!current) return;
      const { item, category } = current;
      try {
        const known = animeIdByMedia.get(item.media.id) ?? byMal(item.media.idMal, aniListYear(item.media), item.media.format);
        const found = known ? { animeId: known, anime: await knownAnime(sourceId, known) } : await findOnSource(runtime, sourceId, item.media);
        if (!found) {
          report.unmatched.push(toTrackerMedia(item.media).title);
          logger.debug("tracking", `import: AniList ${item.media.id} "${toTrackerMedia(item.media).title}" not found on ${sourceId}`);
        } else {
          const anime = found.anime ?? (await runtime.getById(sourceId, found.animeId));
          const existing = await libraryRow(sourceId, found.animeId);
          if (!existing) {
            await getDb()
              .insert(library)
              .values({ sourceId, animeId: found.animeId, category, addedAt: Date.now(), animeJson: JSON.stringify(anime) })
              .run();
            report.added++;
          } else if (existing.category !== category) {
            await getDb().update(library).set({ category }).where(and(eq(library.sourceId, sourceId), eq(library.animeId, found.animeId))).run();
            report.updated++;
          }
          await rememberMalId(TRACKER, item.media.id, item.media.idMal);
          if (!animeIdByMedia.has(item.media.id)) {
            const link = await getLinkRow(sourceId, found.animeId);
            // A pick by hand stays the person's, even when the import found something else.
            if (link?.linkedBy !== "user") {
              await writeLinkRow({ tracker: TRACKER, sourceId, animeId: found.animeId, remoteId: item.media.id, remoteTitle: toTrackerMedia(item.media).title, linkedBy: "auto", checkedAt: Date.now() });
            }
          }
        }
      } catch (error) {
        report.failed++;
        logger.warn("tracking", `import of AniList ${item.media.id} failed: ${error instanceof Error ? error.message : String(error)}`);
      }
      onProgress(++done, wanted.length);
    }
  };
  await Promise.all(Array.from({ length: Math.min(IMPORT_CONCURRENCY, wanted.length) }, worker));
  report.unmatched.sort((a, b) => a.localeCompare(b));
  logger.info("tracking", `AniList import into ${sourceId} done in ${Math.round((Date.now() - startedAt) / 1000)}s: +${report.added} added, ~${report.updated} recategorised, ?${report.unmatched.length} not found, !${report.failed} failed`);
  emitChanged();
  return report;
}

/** How many of the closest-named results are opened for their year when the search left it out. */
const DETAIL_LOOKUPS = 2;

async function findOnSource(runtime: ImportRuntime, sourceId: string, media: AniListMedia): Promise<{ animeId: string; anime: AnimeTitle | null } | null> {
  // Romaji first: it is what most sources index; then the English name.
  const names = aniListNames(media);
  const ordered = [media.title?.romaji, media.title?.english, ...names].filter((name): name is string => !!name);
  const wanted: Comparable = { names, year: aniListYear(media), type: anilistFormatToType(media.format) };
  const results = new Map<string, AnimeTitle>();
  for (const query of searchQueriesFor([...new Set(ordered)], 2)) {
    for (const title of await runtime.search(sourceId, { query })) {
      if (!results.has(title.id)) results.set(title.id, title);
    }
  }
  const candidates = [...results.values()];
  // A name alone cannot tell a season from its sequel, and search results rarely say the year.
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
  const picked = pickConfident(
    wanted,
    [...results.values()].map((title) => ({ key: title.id, comparable: comparableOf(title) })),
  );
  if (!picked) return null;
  return { animeId: picked.key, anime: results.get(picked.key) ?? null };
}
