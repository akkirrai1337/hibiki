import { importLinks, rememberMalId } from "./importLinks";
// What AniList has of its own, beside the live sync all trackers share (liveSync.ts): its sign-in (the
// implicit grant, with no code to exchange and no refresh token), its account's list with favourites,
// taking a title off the list or among the favourites, and the import into the library.
import { and, eq } from "drizzle-orm";
import type { AnimeTitle, LibraryCategory, TrackerAccount, TrackerId, TrackerImportReport, TrackerLink, TrackerListEntry } from "@shared/types";
import { library, trackerLinks } from "../db/schema";
import { logger } from "../logger";
import { getPlatform } from "../platform";
import {
  ANILIST_REDIRECT,
  aniListNames,
  aniListYear,
  anilistAuthorizeUrl,
  deleteEntry,
  anilistClientId,
  getMediaWithEntry,
  getUserLibrary,
  getViewer,
  parseAniListRedirect,
  toTrackerMedia,
  toggleFavourite,
  type AniListMedia,
} from "./anilist";
import { anilistFormatToType, pickConfident, scoreMatch, searchQueriesFor, trackerNamesOf, type Comparable } from "./matching";
import { dropListCache } from "./listCache";
import { getLinkRow, guarded, knownAnime, linkView, writeLinkRow } from "./liveSync";
import { emitTrackingChanged, withToken } from "./oauth";
import { aniListService } from "./providers/anilist";
import { importedCategory } from "./rules";
import { loadSession, newSessionEpoch, saveSession, updateSession } from "./session";

const TRACKER: TrackerId = "anilist";
const getDb = () => getPlatform().db.get();

/** How long a sign-in started here waits for its redirect; one arriving without one is refused. */
const SIGN_IN_WINDOW_MS = 15 * 60 * 1000;

// --- the account -----------------------------------------------------------------------------------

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
    emitTrackingChanged(TRACKER);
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
    emitTrackingChanged(TRACKER);
  } catch (error) {
    await fail(error instanceof Error ? error.message : String(error));
  }
}

async function libraryRow(sourceId: string, animeId: string) {
  return (await getDb().select().from(library).where(and(eq(library.sourceId, sourceId), eq(library.animeId, animeId))).get()) ?? null;
}

function comparableOf(anime: AnimeTitle): Comparable {
  return { names: trackerNamesOf(anime), year: anime.year ?? null, type: anime.type ?? null };
}

// --- the title page --------------------------------------------------------------------------------

/**
 * Takes the title off the account's list, asked for on the title page. It also stops syncing it:
 * otherwise the next finished episode would put it straight back, which would look like the delete
 * had failed. The link goes the way an unlink by hand does, so it is never re-made on its own.
 */
export function removeFromList(sourceId: string, animeId: string): Promise<TrackerLink | null> {
  return guarded(aniListService, async (token) => {
    const row = await getLinkRow(TRACKER, sourceId, animeId);
    if (row?.remoteId == null) return null;
    const { entry } = await getMediaWithEntry(token, row.remoteId);
    if (entry?.id != null) await deleteEntry(token, entry.id);
    await dropListCache(TRACKER);
    logger.info("tracking", `${sourceId}/${animeId}: removed from the AniList list (${row.remoteId}), syncing stopped`);
    await writeLinkRow({ tracker: TRACKER, sourceId, animeId, remoteId: null, remoteTitle: null, linkedBy: "user", checkedAt: Date.now() });
    emitTrackingChanged(TRACKER);
    return null;
  }, null);
}

/** Puts the title in the account's favourites, or takes it out. */
export function setFavourite(sourceId: string, animeId: string, favourite: boolean): Promise<TrackerLink | null> {
  return guarded(aniListService, async (token, viewerId) => {
    const row = await getLinkRow(TRACKER, sourceId, animeId);
    if (row?.remoteId == null) return null;
    const current = await getMediaWithEntry(token, row.remoteId);
    // ToggleFavourite flips whatever is there, so it is sent only when the answer differs.
    if (current.favourite !== favourite) {
      await toggleFavourite(token, row.remoteId);
      await dropListCache(TRACKER);
    }
    logger.info("tracking", `${sourceId}/${animeId} -> AniList ${row.remoteId} favourite ${favourite ? "on" : "off"}${current.favourite === favourite ? " (already)" : ""}`);
    emitTrackingChanged(TRACKER);
    const { media, entry, favourite: now } = await aniListService.entry(token, viewerId, row.remoteId);
    return linkView(aniListService, row, media, entry, now);
  }, null);
}

// --- the account's list ----------------------------------------------------------------------------

/** The account's whole AniList list, as AniList has it (favourites that are on no list included). */
export function listEntries(): Promise<TrackerListEntry[]> {
  return withToken(TRACKER, aniListService, async (token, userId) => {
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
  const items = await withToken(TRACKER, aniListService, (token, userId) => getUserLibrary(token, userId));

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
        const found = known ? { animeId: known, anime: await knownAnime(sourceId, known, trackerNamesOf) } : await findOnSource(runtime, sourceId, item.media);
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
            const link = await getLinkRow(TRACKER, sourceId, found.animeId);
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
  emitTrackingChanged(TRACKER);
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
