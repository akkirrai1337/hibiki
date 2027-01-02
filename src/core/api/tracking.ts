import { cardDetails } from "../tracking/mediaCache";
// The `window.hibiki.tracking` part both hosts share. The tracker id is in every call.
//
// Linking titles, mirroring the library (tracking/liveSync.ts) and importing (tracking/import.ts) work
// the same for all three. AniList alone has its own sign-in and its favourites (tracking/tracker.ts);
// Shikimori and MyAnimeList share a sign-in (tracking/oauth.ts).
import type { HibikiApi } from "@shared/hibikiApi";
import { IPC } from "@shared/ipc";
import type { TrackerEntryChange, TrackerId, TrackerLink, TrackerListEntry, TrackerMediaDetails } from "@shared/types";
import { and, eq } from "drizzle-orm";
import { library, watchProgress } from "../db/schema";
import { logger } from "../logger";
import { getPlatform } from "../platform";
import * as anilist from "../tracking/tracker";
import * as oauth from "../tracking/oauth";
import { applyImport, describeImport, type ImportRuntime, type PreparedImport, prepareFileImport, prepareTrackerImport, watchTarget } from "../tracking/import";
import { heldPendingAccounts, pendingStatus, resolveHeldPushes, retryPendingNow } from "../tracking/pendingSync";
import { dropListCache, isFresh, listGeneration, readListCache, recordEntryWrite, writeListCache } from "../tracking/listCache";
import { withEntryLock } from "../tracking/entryLock";
import { clampScore, type TrackerLibraryItem, type TrackerProvider, type TrackerService } from "../tracking/provider";
import { aniListService } from "../tracking/providers/anilist";
import { myAnimeListProvider } from "../tracking/providers/myanimelist";
import { shikimoriProvider } from "../tracking/providers/shikimori";
import * as live from "../tracking/liveSync";
import { startRetryingPushes } from "../tracking/hooks";
import { readMetadata, writeMetadata } from "../metadata";
import { cacheHit } from "../traffic";
import { loadSession, sessionEpoch, updateSession } from "../tracking/session";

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

/** Any of the three, for what they all do alike. */
function serviceOf(tracker: TrackerId): TrackerService {
  return tracker === "anilist" ? aniListService : codeFlow(tracker);
}

/** Favourites and taking a title off the list exist for AniList only. */
function anilistOnly(tracker: TrackerId): void {
  if (tracker !== "anilist") throw new Error(`Not available for ${tracker}`);
}

// --- lists -------------------------------------------------------------------------------------

function toListEntry(provider: TrackerService, item: TrackerLibraryItem): TrackerListEntry {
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
    favourite: item.favourite ?? false,
    updatedAt: item.entry.updatedAt,
    url: item.media.url,
  };
}

function fetchList(tracker: TrackerId): Promise<TrackerListEntry[]> {
  const provider = serviceOf(tracker);
  return oauth.withToken(tracker, provider, async (token, viewerId) =>
    (await provider.library(token, viewerId)).map((item) => toListEntry(provider, item)));
}

// Two callers asking at once (two screens, a quick tab switch) share one network run per tracker -
// while nothing has been written since it began; after a write, its answer is older than the write.
const listRuns = new Map<TrackerId, { generation: number; epoch: number; userId: number; run: Promise<TrackerListEntry[]> }>();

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
  serviceOf(tracker);
  const epoch = sessionEpoch(tracker);
  const userId = await signedInUser(tracker);
  if (userId == null) return [];
  const generation = listGeneration(tracker);
  const cached = await readListCache(tracker, userId);
  if (epoch !== sessionEpoch(tracker)) return [];
  if (generation !== listGeneration(tracker)) return list(tracker, refresh);
  if (!refresh && isFresh(cached, userId)) {
    cacheHit("https://local.invalid", tracker);
    return cached.entries;
  }
  const running = listRuns.get(tracker);
  if (running && running.epoch === epoch && running.userId === userId && running.generation === generation) return running.run;

  const run = fetchList(tracker)
    .then(async (entries) => {
      // A save, sign-in or sign-out while this was on its way makes its answer old: not stored.
      if (epoch !== sessionEpoch(tracker)) return [];
      await writeListCache(tracker, userId, entries, generation);
      return epoch === sessionEpoch(tracker) ? entries : [];
    })
    .catch((error: unknown) => {
      if (epoch !== sessionEpoch(tracker)) return [];
      const refused = error instanceof oauth.TrackerSignedOutError;
      if (!refresh && !refused && cached && cached.userId === userId && listGeneration(tracker) === generation) {
        logger.warn("tracking", `${tracker} list not refreshed, the stored one is shown: ${error instanceof Error ? error.message : String(error)}`);
        return cached.entries;
      }
      throw error;
    })
    .finally(() => {
      if (listRuns.get(tracker)?.run === run) listRuns.delete(tracker);
    });
  listRuns.set(tracker, { generation, epoch, userId, run });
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
  const provider = serviceOf(tracker);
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

async function liveProgress(tracker: TrackerId, mediaId: number) {
  const provider = serviceOf(tracker);
  return oauth.withToken(tracker, provider, (token, user) => provider.syncEntry
    ? provider.syncEntry(token, user, mediaId)
    : provider.entry(token, user, mediaId));
}

async function saveEntry(tracker: TrackerId, mediaId: number, change: TrackerEntryChange, link?: { sourceId: string; animeId: string }): Promise<void> {
  const epoch = sessionEpoch(tracker);
  const check = () => {
    if (epoch !== sessionEpoch(tracker)) throw new Error("Tracker account changed");
  };
  if (change.expectedUserId != null && change.expectedUserId !== await signedInUser(tracker)) throw new Error("Tracker account changed");
  if (change.expectedMediaId != null && change.expectedMediaId !== mediaId) throw new Error("Tracker link changed");
  const delta = change.progressDelta;
  if (delta !== undefined && (!Number.isSafeInteger(delta) || !delta || change.progress != null)) throw new Error("Invalid episode delta");
  await withEntryLock(tracker, mediaId, async () => {
    check();
    let clean: TrackerEntryChange;
    try {
      let progress = change.progress;
      if (delta !== undefined || progress != null) {
        const current = await liveProgress(tracker, mediaId);
        check();
        if (delta !== undefined) {
          if (!current.entry) throw new Error("This title is no longer on the list");
          progress = Math.max(0, current.entry.progress + delta);
        }
        const total = current.media.episodes;
        if (progress != null && total && total > 0) progress = Math.min(progress, total);
        if (delta !== undefined && delta > 0 && progress! < current.entry!.progress) throw new Error("Progress exceeds the episode count");
      }
      if (link && await live.linkedMediaId(tracker, link.sourceId, link.animeId) !== mediaId) throw new Error("Tracker link changed");
      check();
      clean = cleanChange({ ...change, progress });
      const provider = serviceOf(tracker);
      await oauth.withToken(tracker, provider, (token, viewerId) => provider.save(token, viewerId, mediaId, clean));
      logger.info("tracking", `${provider.name} ${mediaId} edited by hand: ${JSON.stringify(clean)}`);
    } catch (error) {
      // Even a failed write may have gone through before the answer was lost: the list is read again.
      await listChanged(tracker);
      throw error;
    }
    // Written: the stored list takes the change as it is, the screens read it from there.
    check();
    await recordEntryWrite(tracker, mediaId, clean);
  });
  oauth.emitTrackingChanged(tracker);
}

// Display data only. All writes read the service inside the entry lock.
const refreshingLinks = new Map<string, Promise<TrackerLink | null>>();

async function getLink(tracker: TrackerId, sourceId: string, animeId: string, find = false): Promise<TrackerLink | null> {
  const epoch = sessionEpoch(tracker);
  const user = await signedInUser(tracker);
  if (user == null) return null;
  const scope = "link:" + tracker;
  const mediaId = await live.linkedMediaId(tracker, sourceId, animeId);
  const saved = !find && mediaId != null
    ? await readMetadata<TrackerLink>(scope, String(mediaId), String(user), true)
    : undefined;
  if (sessionEpoch(tracker) !== epoch) return null;
  const cached = saved?.value.sourceId === sourceId && saved.value.animeId === animeId ? saved : undefined;
  if (cached && cached.expires > Date.now()) {
    cacheHit("https://local.invalid", tracker);
    return cached.value;
  }
  const generation = listGeneration(tracker);
  const key = JSON.stringify([tracker, epoch, user, generation, sourceId, animeId, find]);
  let task = refreshingLinks.get(key);
  if (!task) {
    task = live.getLink(serviceOf(tracker), sourceId, animeId, find).then(async (link) => {
      if (epoch !== sessionEpoch(tracker)) return null;
      if (link && generation === listGeneration(tracker)) {
        await writeMetadata(scope, String(link.media.id), link, 15 * 60_000, String(user));
      }
      if (epoch !== sessionEpoch(tracker)) return null;
      if (cached && link && generation === listGeneration(tracker)) oauth.emitTrackingChanged(tracker);
      return link;
    }).finally(() => refreshingLinks.delete(key));
    refreshingLinks.set(key, task);
  }
  if (!cached) return task;
  void task.catch(() => undefined);
  return cached.value;
}

// --- imports -----------------------------------------------------------------------------------

let importRunning = false;
/** The import shown and not yet confirmed; a newer one takes its place. */
let preparedImport: { id: number; prepared: PreparedImport } | null = null;
let importSequence = 0;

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

export function createTrackingApi(runtime: ImportRuntime): TrackingApi {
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
      await oauth.signOut(tracker, serviceOf(tracker));
      await listChanged(tracker);
    },
    list,
    media: (tracker, mediaId) => cardDetails(tracker, mediaId, () => media(tracker, mediaId, "card")),
    saveEntry: (tracker, mediaId, change) => saveEntry(tracker, mediaId, change),
    getLink,
    editLinked: async (tracker, sourceId, animeId, change) => {
      const mediaId = await live.linkedMediaId(tracker, sourceId, animeId);
      if (mediaId == null) throw new Error(`Not linked to ${tracker}`);
      await saveEntry(tracker, mediaId, change, { sourceId, animeId });
      await live.confirmLink(tracker, sourceId, animeId);
      return getLink(tracker, sourceId, animeId, true);
    },
    search: async (tracker, query) => live.search(serviceOf(tracker), query),
    setLink: async (tracker, sourceId, animeId, mediaId) => live.setLink(serviceOf(tracker), sourceId, animeId, mediaId),
    setSync: async (tracker, on) => {
      await updateSession(tracker, { syncOff: !on });
      logger.info("tracking", `${tracker} syncing turned ${on ? "on" : "off"}`);
      oauth.emitTrackingChanged(tracker);
    },
    removeFromList: async (tracker, sourceId, animeId) => (anilistOnly(tracker), anilist.removeFromList(sourceId, animeId)),
    setFavourite: async (tracker, sourceId, animeId, favourite) => (anilistOnly(tracker), anilist.setFavourite(sourceId, animeId, favourite)),
    pushStatus: async (tracker) => {
      const userId = await signedInUser(tracker);
      const waiting = userId === null ? { pending: 0, nextAt: null, error: null } : await pendingStatus(tracker, userId);
      const heldAccounts = await heldPendingAccounts(tracker);
      return { ...waiting, heldAccounts, sending: live.pushesRunning(tracker), lastSentAt: (await loadSession(tracker)).lastSentAt ?? null };
    },
    retryPushes: (tracker) => retryPendingNow(tracker),
    async resolveHeldPushes(tracker, accountId, action) {
      if (action === "discard") return resolveHeldPushes(tracker, accountId);
      if (action !== "recalculate" || await signedInUser(tracker) !== accountId) return;
      return resolveHeldPushes(tracker, accountId, async (item) => {
        const db = getPlatform().db.get();
        const title = await db.select({ category: library.category }).from(library).where(and(
          eq(library.sourceId, item.sourceId), eq(library.animeId, item.animeId),
        )).get();
        if (title) return item.category === null ? null : title.category as typeof item.category;
        const watched = await db.select({ episodeId: watchProgress.episodeId }).from(watchProgress).where(and(
          eq(watchProgress.sourceId, item.sourceId), eq(watchProgress.titleId, item.animeId), eq(watchProgress.watched, true),
        )).get();
        return watched ? null : undefined;
      });
    },
    importLibrary: (tracker, sourceId) =>
      oneImport(async () => applyImport(await prepareTrackerImport(serviceOf(tracker), runtime, sourceId, progress))),
    prepareImport: (from, sourceId) => oneImport(async () => {
      preparedImport = null;
      const prepared = "tracker" in from
        ? await prepareTrackerImport(serviceOf(from.tracker), runtime, sourceId, progress)
        : await prepareFileImport(runtime, sourceId, from.fileName, from.content, progress);
      preparedImport = { id: ++importSequence, prepared };
      return { id: preparedImport.id, ...describeImport(prepared) };
    }),
    applyImport: (planId) => oneImport(async () => {
      const ready = preparedImport;
      if (ready?.id !== planId) throw new Error("This import is no longer prepared; start it again");
      preparedImport = null;
      return applyImport(ready.prepared);
    }),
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
