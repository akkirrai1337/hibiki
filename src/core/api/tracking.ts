// The `window.hibiki.tracking` part both hosts share. The tracker id is in every call.
//
// AniList is the live tracker: titles are linked and the library mirrored to it (tracking/tracker.ts).
// Shikimori and MyAnimeList, for now, are lists to look at, edit entry by entry and import from;
// linking and mirroring stay AniList's until they are built for the others.
import type { HibikiApi } from "@shared/hibikiApi";
import { IPC } from "@shared/ipc";
import type { TrackerEntryChange, TrackerId, TrackerListEntry, TrackerMediaDetails } from "@shared/types";
import { logger } from "../logger";
import { getPlatform } from "../platform";
import { AniListAuthError } from "../tracking/anilist";
import * as anilist from "../tracking/tracker";
import * as oauth from "../tracking/oauth";
import { importFile, importTracker, watchTarget } from "../tracking/import";
import { dropListCache, isFresh, listGeneration, readListCache, recordEntryWrite, writeListCache } from "../tracking/listCache";
import { withEntryLock } from "../tracking/entryLock";
import { clampScore, type TrackerLibraryItem, type TrackerProvider } from "../tracking/provider";
import { myAnimeListProvider } from "../tracking/providers/myanimelist";
import { shikimoriProvider } from "../tracking/providers/shikimori";
import * as live from "../tracking/liveSync";
import { startRetryingPushes } from "../tracking/hooks";
import { loadSession, updateSession } from "../tracking/session";

export type TrackingApi = Omit<HibikiApi["tracking"], "onChanged" | "onImportProgress">;

const CODE_FLOW: Partial<Record<TrackerId, TrackerProvider>> = {
  shikimori: shikimoriProvider,
  mal: myAnimeListProvider,
};

function codeFlow(tracker: TrackerId): TrackerProvider {
  const provider = CODE_FLOW[tracker];
  if (!provider) throw new Error(`Unknown tracker: ${String(tracker)}`);
  return provider;
}

/** Linking and mirroring exist for AniList only. */
function anilistOnly(tracker: TrackerId): void {
  if (tracker !== "anilist") throw new Error(`Linking titles to ${tracker} is not available`);
}

// --- lists -------------------------------------------------------------------------------------

function toListEntry(provider: TrackerProvider, item: TrackerLibraryItem): TrackerListEntry {
  return {
    tracker: provider.id,
    mediaId: item.media.id,
    malId: item.media.malId,
    title: item.media.title,
    altTitle: item.media.altTitle,
    coverUrl: item.media.coverUrl,
    format: item.media.format,
    year: item.media.year,
    status: item.entry.status,
    progress: item.entry.progress,
    episodes: item.media.episodes,
    score: item.entry.score,
    favourite: false,
    updatedAt: item.entry.updatedAt,
    url: item.media.url,
  };
}

function fetchList(tracker: TrackerId): Promise<TrackerListEntry[]> {
  if (tracker === "anilist") return anilist.listEntries();
  const provider = codeFlow(tracker);
  return oauth.withToken(tracker, provider, async (token, viewerId) =>
    (await provider.library(token, viewerId)).map((item) => toListEntry(provider, item)));
}

// Two callers asking at once (two screens, a quick tab switch) share one network run per tracker -
// while nothing has been written since it began; after a write, its answer is older than the write.
const listRuns = new Map<TrackerId, { generation: number; run: Promise<TrackerListEntry[]> }>();

/** The signed-in account's id, or null when there is no usable sign-in. */
async function signedInUser(tracker: TrackerId): Promise<number | null> {
  const session = await loadSession(tracker);
  return session.accessToken && session.user && !session.needsSignIn ? session.user.id : null;
}

/**
 * The account's list: from disk while it is fresh, from the service otherwise or when `refresh`
 * asks. Empty when signed out. A fetch the screen made on its own that failed for the network or the
 * service falls back to the stored list of the same account - an older list beats an error screen.
 * A refresh the person asked for throws instead: they asked for the list as it is now, and a quiet
 * old one would be edited as if it were. A refused sign-in is thrown, the account then asking to
 * sign in again.
 */
async function list(tracker: TrackerId, refresh = false): Promise<TrackerListEntry[]> {
  if (tracker !== "anilist") codeFlow(tracker);
  const userId = await signedInUser(tracker);
  if (userId == null) return [];
  const cached = await readListCache(tracker);
  if (!refresh && isFresh(cached, userId)) return cached.entries;
  const generation = listGeneration(tracker);
  const running = listRuns.get(tracker);
  if (running && running.generation === generation) return running.run;

  const run = fetchList(tracker)
    .then(async (entries) => {
      // A save, sign-in or sign-out while this was on its way makes its answer old: not stored.
      await writeListCache(tracker, userId, entries, generation);
      return entries;
    })
    .catch((error: unknown) => {
      const refused = error instanceof oauth.TrackerSignedOutError || error instanceof AniListAuthError;
      if (!refresh && !refused && cached && cached.userId === userId && listGeneration(tracker) === generation) {
        logger.warn("tracking", `${tracker} list not refreshed, the stored one is shown: ${error instanceof Error ? error.message : String(error)}`);
        return cached.entries;
      }
      throw error;
    })
    .finally(() => {
      if (listRuns.get(tracker)?.run === run) listRuns.delete(tracker);
    });
  listRuns.set(tracker, { generation, run });
  return run;
}

/** The stored list is now behind: the next read goes to the service, a fetch on its way is not
 * stored, and the screens read again. */
async function listChanged(tracker: TrackerId): Promise<void> {
  listRuns.delete(tracker);
  await dropListCache(tracker);
  oauth.emitTrackingChanged(tracker);
}

async function media(tracker: TrackerId, mediaId: number, view: "summary" | "card"): Promise<TrackerMediaDetails> {
  if (tracker === "anilist") return anilist.mediaDetails(mediaId);
  const provider = codeFlow(tracker);
  return oauth.withToken(tracker, provider, (token) => provider.media(token, mediaId, view));
}

/** Only what the services accept: a known status, whole episodes, a 0-10 score. */
function cleanChange(change: TrackerEntryChange): TrackerEntryChange {
  const clean: TrackerEntryChange = {};
  if (change.status) clean.status = change.status;
  if (change.progress != null) {
    if (!Number.isFinite(change.progress) || change.progress < 0) throw new Error("Episodes must be zero or more");
    clean.progress = Math.floor(change.progress);
  }
  if (change.score != null) {
    if (!Number.isFinite(change.score)) throw new Error("The score must be a number");
    clean.score = clampScore(change.score);
  }
  if (Object.keys(clean).length === 0) throw new Error("Nothing to save");
  return clean;
}

/** How many episodes the title has, from the cached list or else the tracker; null when unknown
 * (still airing, or the tracker could not be asked). */
async function knownEpisodes(tracker: TrackerId, mediaId: number): Promise<number | null> {
  const cached = (await readListCache(tracker))?.entries.find((entry) => entry.mediaId === mediaId);
  if (cached?.episodes) return cached.episodes;
  try {
    return (await media(tracker, mediaId, "summary")).episodes || null;
  } catch {
    return null;
  }
}

async function saveEntry(tracker: TrackerId, mediaId: number, change: TrackerEntryChange): Promise<void> {
  const clean = cleanChange(change);
  // AniList keeps whatever number it is sent (999 of 26); MyAnimeList cuts it to the count itself.
  if (clean.progress) {
    const episodes = await knownEpisodes(tracker, mediaId);
    if (episodes) clean.progress = Math.min(clean.progress, episodes);
  }
  // In line with the app's own pushes to the same entry (entryLock.ts).
  await withEntryLock(tracker, mediaId, async () => {
    try {
      if (tracker === "anilist") {
        await anilist.updateEntry(mediaId, clean);
      } else {
        const provider = codeFlow(tracker);
        await oauth.withToken(tracker, provider, (token, viewerId) => provider.save(token, viewerId, mediaId, clean));
        logger.info("tracking", `${provider.name} ${mediaId} edited by hand: ${JSON.stringify(clean)}`);
      }
    } catch (error) {
      // Even a failed write may have gone through before the answer was lost: the list is read again.
      await listChanged(tracker);
      throw error;
    }
    // Written: the stored list takes the change as it is, the screens read it from there.
    await recordEntryWrite(tracker, mediaId, clean);
  });
  oauth.emitTrackingChanged(tracker);
}

// --- imports -----------------------------------------------------------------------------------

let importRunning = false;

/** One import at a time, across every tracker and file: each is many requests to a source. */
async function oneImport<T>(work: () => Promise<T>): Promise<T> {
  if (importRunning) throw new Error("Another import is already running");
  importRunning = true;
  try {
    return await work();
  } finally {
    importRunning = false;
  }
}

function progress(done: number, total: number): void {
  getPlatform().events.emit(IPC.trackingImportProgress, { done, total });
}

export function createTrackingApi(runtime: anilist.ImportRuntime): TrackingApi {
  // Pushes that did not get through go again while the app runs (pendingSync.ts).
  startRetryingPushes();
  return {
    account: async (tracker) => (tracker === "anilist" ? anilist.getAccount() : oauth.getAccount(tracker, codeFlow(tracker))),
    signIn: async (tracker) => {
      if (tracker === "anilist") await anilist.beginSignIn();
      else await oauth.beginSignIn(tracker, codeFlow(tracker));
      // A new account starts from its own list, never the previous one's.
      await dropListCache(tracker);
    },
    signOut: async (tracker) => {
      if (tracker === "anilist") await anilist.signOut();
      else await oauth.signOut(tracker, codeFlow(tracker));
      await listChanged(tracker);
    },
    list,
    media: (tracker, mediaId) => media(tracker, mediaId, "card"),
    saveEntry,
    getLink: async (tracker, sourceId, animeId, find) =>
      tracker === "anilist" ? anilist.getLink(sourceId, animeId, find) : live.getLink(codeFlow(tracker), sourceId, animeId, find),
    editLinked: async (tracker, sourceId, animeId, change) => {
      const mediaId = await live.linkedMediaId(tracker, sourceId, animeId);
      if (mediaId == null) throw new Error(`Not linked to ${tracker}`);
      await saveEntry(tracker, mediaId, change);
      await live.confirmLink(tracker, sourceId, animeId);
      return tracker === "anilist" ? anilist.getLink(sourceId, animeId) : live.getLink(codeFlow(tracker), sourceId, animeId);
    },
    search: async (tracker, query) => (tracker === "anilist" ? anilist.search(query) : live.search(codeFlow(tracker), query)),
    setLink: async (tracker, sourceId, animeId, mediaId) =>
      tracker === "anilist" ? anilist.setLink(sourceId, animeId, mediaId) : live.setLink(codeFlow(tracker), sourceId, animeId, mediaId),
    setSync: async (tracker, on) => {
      await updateSession(tracker, { syncOff: !on });
      logger.info("tracking", `${tracker} syncing turned ${on ? "on" : "off"}`);
      oauth.emitTrackingChanged(tracker);
    },
    removeFromList: async (tracker, sourceId, animeId) => (anilistOnly(tracker), anilist.removeFromList(sourceId, animeId)),
    setFavourite: async (tracker, sourceId, animeId, favourite) => (anilistOnly(tracker), anilist.setFavourite(sourceId, animeId, favourite)),
    importLibrary: (tracker, sourceId) =>
      oneImport(() => (tracker === "anilist" ? anilist.importLibrary(runtime, sourceId, progress) : importTracker(codeFlow(tracker), runtime, sourceId, progress))),
    importFile: (sourceId, fileName, content) => oneImport(() => importFile(runtime, sourceId, fileName, content, progress)),
    watchTarget: async (tracker, mediaId, sourceId) => {
      const entry = (await list(tracker)).find((item) => item.mediaId === mediaId);
      if (!entry) throw new Error(`${mediaId} is not on the ${tracker} list`);
      const target = await watchTarget(runtime, entry, sourceId);
      // A new link changes what the title page says of the tracker.
      if (target.kind === "found") oauth.emitTrackingChanged(tracker);
      return target;
    },
  };
}

/** For the hosts' deep-link handlers: true when `url` was a tracker's sign-in redirect (and is handled). */
export function handleTrackingRedirect(url: string): boolean {
  if (anilist.isAniListRedirect(url)) {
    void anilist.completeSignIn(url).then(() => dropListCache("anilist"));
    return true;
  }
  for (const provider of Object.values(CODE_FLOW)) {
    if (provider && provider.parseRedirect(url)) {
      void oauth.completeSignIn(provider.id, provider, url).then(() => dropListCache(provider.id));
      return true;
    }
  }
  return false;
}
