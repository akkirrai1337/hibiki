import type { HibikiApi } from "@shared/hibikiApi";
import type { AnimeTitle, Episode, PlaybackGroup } from "@shared/types";
import type { ExtensionRuntime } from "../extensions/runtime";
import { openSite, solveChallenge } from "../extensions/cloudflare";
import { logger } from "../logger";
import { recommendationsForSource } from "../recommendations/forSource";
import { skipTimesFor } from "../skipTimes";
import { titleLogoFor } from "../titleLogo";
import { titleSupplements } from "../titleSupplements";
import { cacheAnime, cachePlaybackGroups, getCachedAnime, getCachedAnimeMany, getCachedPlaybackGroups, getCachedPlaybackGroupsEntry } from "../offlineCache";
import { syncWatchHistory } from "../watchHistory";
import { forCache, mergeKnownExtras, withExtras } from "../titleParts";

/** Everything `window.hibiki.sources` asks of an installed source: catalog, playback, account. */
export type SourcesApi = Omit<HibikiApi["sources"], "repositories" | "marketplace" | "install" | "uninstall" | "installedVersions" | "missingSources" | "migration" | "onChanged">;

/** Pending groups filled with the episodes known for them; still pending, as those may be out of date. */
function withKnownEpisodes(groups: PlaybackGroup[], known: PlaybackGroup[]): PlaybackGroup[] {
  const byId = new Map(known.map((group) => [group.id, group.episodes]));
  return groups.map((group) => group.pending && group.episodes.length === 0 ? { ...group, episodes: byId.get(group.id) ?? [] } : group);
}

export function createSourcesApi(runtime: ExtensionRuntime): SourcesApi {
  const playbackCacheWrites = new Map<string, Promise<unknown>>();
  async function updatePlaybackCache<T>(sourceId: string, titleId: string, update: () => Promise<T>): Promise<T> {
    const key = JSON.stringify([sourceId, titleId]);
    const write = (playbackCacheWrites.get(key) ?? Promise.resolve()).catch(() => undefined).then(update);
    playbackCacheWrites.set(key, write);
    try {
      return await write;
    } finally {
      if (playbackCacheWrites.get(key) === write) playbackCacheWrites.delete(key);
    }
  }

  return {
    list: async () => runtime.list(),
    search: (sourceId, request, requestId) => runtime.search(sourceId, request, requestId),
    cancelSearch: (requestId) => {
      runtime.cancelRequest(requestId);
    },
    latest: (sourceId, limit) => runtime.latest(sourceId, limit),

    // Falls back to whatever's cached (either from a previous successful fetch below, or from one of
    // this title's episodes finishing a download - see downloads.ts's cacheForOffline) - the source
    // itself being unreachable (offline, taken down, extension uninstalled, ...) shouldn't also take
    // down the title page, or a continue-watching/library card, for a title seen before. A title with
    // nothing cached still fails exactly as before.
    async getById(sourceId: string, id: string, options?: { extras?: boolean }): Promise<AnimeTitle> {
      try {
        if (options?.extras === false) {
          const core = await runtime.getTitleCore(sourceId, id);
          // Without its extras: the ones an earlier visit found come back with it, and the cache - which
          // recommendations read the similar titles from - keeps them (titleParts.ts).
          const previous = core.extrasPending ? await getCachedAnime(sourceId, id).catch(() => null) : null;
          const { title, complete } = mergeKnownExtras(core, previous);
          await cacheAnime(sourceId, id, forCache(title, complete));
          return title;
        }
        const anime = await runtime.getById(sourceId, id);
        await cacheAnime(sourceId, id, anime);
        return anime;
      } catch (err) {
        const cached = await getCachedAnime(sourceId, id);
        if (cached) return cached;
        throw err;
      }
    },

    async titleExtras(sourceId: string, id: string) {
      const extras = await runtime.getTitleExtras(sourceId, id);
      if (!extras) return null;
      const cached = await getCachedAnime(sourceId, id).catch(() => null);
      if (cached) await cacheAnime(sourceId, id, withExtras(cached, extras));
      return extras;
    },

    // Cheap on purpose - one batched, indexed SQLite read for the whole screen, answered from disk
    // without waiting on any source.
    cachedTitles: (keys) => getCachedAnimeMany(keys),

    // The title's names for the AniList lookup come from the cache the title page filled.
    skipTimes: (sourceId, animeId, episodeNumber, durationMs, knownMalId) =>
      skipTimesFor(sourceId, animeId, episodeNumber, durationMs, knownMalId, async () =>
        (await getCachedAnime(sourceId, animeId)) ?? (await runtime.getById(sourceId, animeId).catch(() => null))),
    // Same source of names as skipTimes: the cache the title page filled. A title opened for the first time
    // is not there yet: then the page's own request for it, still in flight, is shared instead of asking twice.
    titleLogo: (sourceId, animeId) =>
      titleLogoFor(sourceId, animeId, async () => (await getCachedAnime(sourceId, animeId)) ?? (await runtime.getTitleCore(sourceId, animeId).catch(() => null))),
    titleSupplements: (sourceId, animeId) => titleSupplements(sourceId, animeId),
    cachedPlaybackGroups: (sourceId, titleId) => getCachedPlaybackGroupsEntry(sourceId, titleId),

    // Lazily where the source can: a season listed `pending` keeps the episodes cached for it, so the
    // page has them at once while it asks for the season (groupEpisodes below).
    async playbackGroups(sourceId: string, titleId: string): Promise<PlaybackGroup[]> {
      try {
        const listed = await runtime.getPlaybackGroups(sourceId, titleId, { lazy: true });
        return await updatePlaybackCache(sourceId, titleId, async () => {
          const known = listed.some((group) => group.pending) ? await getCachedPlaybackGroups(sourceId, titleId) : null;
          const groups = known ? withKnownEpisodes(listed, known) : listed;
          await cachePlaybackGroups(sourceId, titleId, groups);
          return groups;
        });
      } catch (err) {
        const cached = await getCachedPlaybackGroups(sourceId, titleId);
        if (cached) return cached;
        throw err;
      }
    },
    async groupEpisodes(sourceId: string, titleId: string, groupId: string): Promise<Episode[]> {
      const episodes = await runtime.getGroupEpisodes(sourceId, titleId, groupId);
      await updatePlaybackCache(sourceId, titleId, async () => {
        const cached = await getCachedPlaybackGroups(sourceId, titleId);
        if (cached?.some((group) => group.id === groupId)) {
          await cachePlaybackGroups(sourceId, titleId, cached.map((group) => group.id === groupId ? { ...group, episodes, pending: false } : group));
        }
      });
      return episodes;
    },
    playerLinks: (sourceId, titleId, groupId, episodeId, preference) => runtime.getPlayerLinks(sourceId, titleId, groupId, episodeId, preference),
    resolvePlayerLink: (link) => runtime.resolvePlayerLink(link),
    filterCatalog: (sourceId) => runtime.getFilterCatalog(sourceId),
    recommendations: (sourceId, sort) => recommendationsForSource(runtime, sourceId, sort),

    // Straight through to the source. The password is a parameter of this one call and is written
    // nowhere: whatever the source needs in order to prove itself again later, it puts in its own
    // store (see extensionStorage.ts), and the host never learns what that is.
    account: {
      get: (sourceId) => runtime.getAccount(sourceId),
      login: (sourceId, credentials) => runtime.login(sourceId, credentials),
      loginWeb: (sourceId) => runtime.loginWeb(sourceId),
      logout: (sourceId) => runtime.logout(sourceId),
    },
    comments: {
      list: (sourceId, request) => runtime.listComments(sourceId, request),
      post: (sourceId, request) => runtime.postComment(sourceId, request),
      vote: (sourceId, request) => runtime.voteComment(sourceId, request),
      edit: (sourceId, request) => runtime.editComment(sourceId, request),
      remove: (sourceId, request) => runtime.deleteComment(sourceId, request),
    },
    notifications: {
      list: (sourceId) => runtime.listNotifications(sourceId),
      read: (sourceId, ids) => runtime.readNotifications(sourceId, { ids }),
    },
    subscription: {
      get: (sourceId, animeId) => runtime.getSubscription(sourceId, { animeId }),
      set: (sourceId, animeId, groupId) => runtime.setSubscription(sourceId, { animeId, groupId }),
    },
    syncHistory: (sourceId, watchedShare) => syncWatchHistory(runtime, sourceId, watchedShare),
    reviews: {
      list: (sourceId, request) => runtime.listReviews(sourceId, request),
      post: (sourceId, request) => runtime.postReview(sourceId, request),
    },
    settings: {
      read: (sourceId) => runtime.readSettings(sourceId),
      write: (sourceId, key, value) => runtime.writeSetting(sourceId, key, value),
    },
    listLibrary: (sourceId) => runtime.listLibrary(sourceId),

    // Silently skipped rather than refused when the switch is off: the player calls this on every
    // save and has no business knowing which sources report anything.
    async reportPlayback(sourceId, request) {
      if (!(await runtime.isActivitySyncEnabled(sourceId))) return false;
      const label = `${sourceId} video ${request.videoId} at ${request.positionSeconds}/${request.durationSeconds}s, ${request.watchedSeconds.length}s watched`;
      try {
        const accepted = await runtime.reportPlayback(sourceId, request);
        logger.info("account", `playback reported: ${label}${accepted ? "" : " (not accepted)"}`);
        return accepted;
      } catch (error) {
        logger.warn("account", `playback not reported: ${label}: ${error instanceof Error ? error.message : String(error)}`);
        throw error;
      }
    },
    async pingOnline(sourceId) {
      if (!(await runtime.isActivitySyncEnabled(sourceId))) return false;
      return runtime.pingOnline(sourceId);
    },
    syncLibraryEntry: (sourceId, request) => runtime.syncLibraryEntry(sourceId, request),
    solveChallenge: (url) => solveChallenge(url),
    openSite: (url) => openSite(url),
  };
}
