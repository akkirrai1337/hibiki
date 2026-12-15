// The `window.hibiki.tracking` part both hosts share. The tracker id is in every call, so a new
// service joins without the renderer changing shape.
import type { HibikiApi } from "@shared/hibikiApi";
import { IPC } from "@shared/ipc";
import type { TrackerEntryChange, TrackerId, TrackerListEntry, TrackerMediaDetails } from "@shared/types";
import { logger } from "../logger";
import { getPlatform } from "../platform";
import * as anilist from "../tracking/tracker";
import * as auth from "../tracking/auth";
import { importFile as importFileIntoLibrary, importTracker } from "../tracking/import";
import { trackerList } from "../tracking/list";
import { dropListCache, isFresh, listGeneration, readListCache, writeListCache } from "../tracking/listCache";
import { loadSession } from "../tracking/session";
import { TrackerAuthError, type TrackerProvider } from "../tracking/provider";
import { myAnimeListProvider } from "../tracking/providers/myanimelist";
import { shikimoriProvider } from "../tracking/providers/shikimori";

export type TrackingApi = Omit<HibikiApi["tracking"], "onChanged" | "onImportProgress">;

// The trackers whose OAuth is the authorization-code flow (auth.ts). AniList keeps its own
// implicit flow in tracker.ts.
const CODE_FLOW: Partial<Record<TrackerId, TrackerProvider>> = {
  shikimori: shikimoriProvider,
  mal: myAnimeListProvider,
};

function codeProvider(tracker: TrackerId): TrackerProvider {
  const provider = CODE_FLOW[tracker];
  if (!provider) throw new Error(`Unknown tracker: ${String(tracker)}`);
  return provider;
}

/** Linking and pushing still exist for AniList only; the lists and their accounts work for all. */
function anilistOnly(tracker: TrackerId): void {
  if (tracker !== "anilist") throw new Error(`${tracker} linking is not available yet`);
}

let importRunning = false;

/** The services are someone else's servers: one import at a time, across every tracker. */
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

// React-query dedupes in the renderer, but the IPC boundary can still get two calls for the same
// list (two consumers, a quick tab switch). One network run per tracker at a time; later callers
// share its promise. The entry goes away as soon as it settles, so the next call is fresh.
const listRuns = new Map<TrackerId, Promise<TrackerListEntry[]>>();

/** Runs a provider call and, on a refused token, puts the account into "sign in again". */
async function withAuth<T>(tracker: TrackerId, work: () => Promise<T>): Promise<T> {
  try {
    return await work();
  } catch (error) {
    if (error instanceof TrackerAuthError) await auth.markSignInNeeded(tracker);
    throw error;
  }
}

async function fetchList(tracker: TrackerId): Promise<TrackerListEntry[]> {
  if (tracker === "anilist") return anilist.listEntries();
  return withAuth(tracker, () => trackerList(tracker, codeProvider(tracker)));
}

async function list(tracker: TrackerId, refresh = false): Promise<TrackerListEntry[]> {
  const cached = await readListCache(tracker);
  if (!refresh && isFresh(cached)) return cached.entries;
  const running = listRuns.get(tracker);
  if (running) return running;
  const generation = listGeneration(tracker);
  const run = fetchList(tracker)
    .then(async (entries) => {
      // A save or sign-in while this was in flight makes the answer old: never store it.
      if (listGeneration(tracker) === generation) await writeListCache(tracker, entries);
      return entries;
    })
    .catch((error: unknown) => {
      // A list from disk beats an error screen; auth problems still surface through the account.
      if (cached) {
        logger.warn("tracking", `${tracker} list not refreshed, showing the cached one: ${error instanceof Error ? error.message : String(error)}`);
        return cached.entries;
      }
      throw error;
    })
    .finally(() => listRuns.delete(tracker));
  listRuns.set(tracker, run);
  return run;
}

async function media(tracker: TrackerId, mediaId: number): Promise<TrackerMediaDetails | null> {
  if (tracker === "anilist") return anilist.mediaDetails(mediaId);
  const provider = codeProvider(tracker);
  const token = await auth.activeToken(tracker, provider);
  if (!token) return null;
  return withAuth(tracker, () => provider.media(token, mediaId));
}

async function saveEntry(tracker: TrackerId, mediaId: number, change: TrackerEntryChange): Promise<void> {
  if (tracker === "anilist") {
    await anilist.updateEntry(mediaId, change);
  } else {
    const provider = codeProvider(tracker);
    const token = await auth.activeToken(tracker, provider);
    const session = await loadSession(tracker);
    if (!token || !session.user) throw new Error(`Not signed in to ${provider.name}`);
    const viewerId = session.user.id;
    await withAuth(tracker, () => provider.save(token, viewerId, mediaId, change));
  }
  // The stored list is now behind: the next read must come from the service, and a fetch
  // already in flight must not write its older answer afterwards.
  listRuns.delete(tracker);
  await dropListCache(tracker);
}

export function createTrackingApi(runtime: anilist.ImportRuntime): TrackingApi {
  return {
    account: async (tracker) => tracker === "anilist" ? anilist.getAccount() : auth.getAccount(tracker, codeProvider(tracker)),
    signIn: async (tracker, inApp = false) => tracker === "anilist" ? anilist.beginSignIn() : auth.beginSignIn(tracker, codeProvider(tracker), inApp),
    signOut: async (tracker) => {
      await (tracker === "anilist" ? anilist.signOut() : auth.signOut(tracker));
      // The next account on this service must not see this one's list from disk.
      listRuns.delete(tracker);
      await dropListCache(tracker);
    },
    list,
    media,
    saveEntry,
    getLink: async (tracker, sourceId, animeId) => (anilistOnly(tracker), anilist.getLink(sourceId, animeId)),
    search: async (tracker, query) => (anilistOnly(tracker), anilist.search(query)),
    setLink: async (tracker, sourceId, animeId, mediaId) => (anilistOnly(tracker), anilist.setLink(sourceId, animeId, mediaId)),
    removeFromList: async (tracker, sourceId, animeId) => (anilistOnly(tracker), anilist.removeFromList(sourceId, animeId)),
    setFavourite: async (tracker, sourceId, animeId, favourite) => (anilistOnly(tracker), anilist.setFavourite(sourceId, animeId, favourite)),
    importLibrary: async (tracker, sourceId) => oneImport(() => tracker === "anilist"
      ? anilist.importLibrary(runtime, sourceId, progress)
      : withAuth(tracker, () => importTracker(tracker, codeProvider(tracker), runtime, sourceId, progress))),
    importFile: async (sourceId, fileName, content) => oneImport(() => importFileIntoLibrary(runtime, sourceId, fileName, content, progress)),
  };
}

/** For the hosts' deep-link handlers: true when `url` was a tracker's sign-in redirect (and is handled). */
export function handleTrackingRedirect(url: string): boolean {
  if (anilist.isAniListRedirect(url)) {
    void anilist.completeSignIn(url);
    return true;
  }
  for (const [tracker, provider] of Object.entries(CODE_FLOW) as Array<[TrackerId, TrackerProvider]>) {
    if (provider.parseRedirect(url)) {
      void auth.completeSignIn(tracker, provider, url);
      return true;
    }
  }
  return false;
}
