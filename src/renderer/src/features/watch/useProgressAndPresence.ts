// What this visit watched: the progress saved when the episode is left (and the account told),
// the thumbnail for the history page, and the Discord card kept in step with playback.
import { useCallback, useEffect, useMemo, useRef } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import type { PlayerLink } from "@shared/types";
import { hibiki } from "@/lib/hibiki";
import { log } from "@/lib/log";
import { usePlayerPrefsStore } from "@/stores/playerPrefsStore";
import { useUiStore } from "@/stores/uiStore";
import { WatchTally } from "@/features/player/watchTally";
import { clock } from "./clock";

/** One episode's progress as last seen, waiting to be written when the episode is left. */
interface PendingSave {
  sourceId: string;
  titleId: string;
  episodeId: string;
  episodeNumber: number;
  groupId: string;
  translation: string | null;
  playerName: string | null;
  videoId: string | null;
  thumbnail: { dataUrl: string | null };
  positionMs: number;
  durationMs: number;
  watched: boolean;
}
// Matches Android's own DiscordRpcManager.MIN_PUBLISH_INTERVAL_MS - no need to hit the local
// Discord IPC socket every progress tick, timestamps already convey a moving playhead on their own.
const DISCORD_UPDATE_INTERVAL_MS = 16_000;
/** A save that failed after the episode was left tries again this many times, this far apart. */
const SAVE_RETRIES = 2;
const SAVE_RETRY_MS = 2000;

export function useProgressAndPresence({ sourceId, animeId, groupId, episodeId, episodeNumber, link, title, dubName, posterUrl }: {
  sourceId: string;
  animeId: string;
  groupId: string;
  episodeId: string;
  episodeNumber: number;
  link: PlayerLink | undefined;
  title: string;
  dubName: string | null;
  posterUrl: string | null | undefined;
}) {
  const queryClient = useQueryClient();
  const discordIgnoreNsfwSources = useUiStore((s) => s.discordIgnoreNsfwSources);
  // RootLayout already asks for this exact query on startup, so normally this is a cache hit. Keep
  // sharing blocked until it answers when the privacy switch is on: an unknown source must not
  // briefly leak its title into Discord while its 18+ flag is still loading.
  const sourcesQuery = useQuery({ queryKey: ["sources"], queryFn: () => hibiki.sources.list() });
  const sourceIsNsfw = sourcesQuery.data?.some((source) => source.id === sourceId && source.isNsfw) ?? false;
  const canShareDiscordPresence = !discordIgnoreNsfwSources || (sourcesQuery.isSuccess && !sourceIsNsfw);
  const canShareDiscordPresenceRef = useRef(canShareDiscordPresence);
  useEffect(() => {
    canShareDiscordPresenceRef.current = canShareDiscordPresence;
    if (!canShareDiscordPresence) hibiki.discord.clearPresence();
  }, [canShareDiscordPresence]);
  // What the next save writes: the latest tick of this episode, unsaved yet. See saveProgress.
  const pendingSaveRef = useRef<PendingSave | null>(null);
  const lastDiscordUpdateRef = useRef(0);
  const lastPlaybackRef = useRef({ positionMs: 0, durationMs: 0 });
  // The player's last play/pause edge, for every Discord update - a poster arriving while paused
  // must not show the episode as playing.
  const playingRef = useRef(false);
  // Tries left for a save that failed after the episode was left, when no later save would come.
  const saveRetriesRef = useRef(0);
  // What this visit actually watched: time played, the distinct seconds, watched or not (watchTally.ts).
  const tallyRef = useRef(new WatchTally());
  // A stable identity across renders (not an inline arrow prop) - VideoPlayer's own capture effect
  // has this in its dependency list, and a new identity every render would re-trigger that whole
  // effect (rebinding every <video> listener) on every unrelated render, the exact class of bug
  // this file's other memoized callbacks above were already written to avoid.
  const thumbnailCache = useMemo(() => ({ dataUrl: null as string | null }), [sourceId, animeId, episodeId]);
  const thumbnailSavedRef = useRef(false);
  const leftRef = useRef(false);
  useEffect(() => {
    leftRef.current = false;
    return () => {
      leftRef.current = true;
      if (!thumbnailSavedRef.current) return;
      thumbnailSavedRef.current = false;
      void queryClient.invalidateQueries({ queryKey: ["recent-progress"] });
    };
  }, [queryClient]);
  const onCaptureThumbnail = useCallback(
    (dataUrl: string) => {
      thumbnailCache.dataUrl = dataUrl;
      // The history page's own query (["recent-progress", limit]) has a 60s staleTime (see
      // main.tsx's QueryClient) and, being one of PERSISTED_PAGES, never actually remounts on a
      // later visit to re-trigger a fetch on its own - so it is told, but once, when the episode is
      // left: nothing showing the history is on screen before that, and telling it after every frame
      // read the whole history with its pictures again every five seconds of playback.
      thumbnailSavedRef.current = true;
      hibiki.progress.saveThumbnail(sourceId, animeId, episodeId, dataUrl).then(() => {
        // Still on its way when the episode was left: the refetch done then may have missed it.
        if (leftRef.current) void queryClient.invalidateQueries({ queryKey: ["recent-progress"] });
      }).catch((error) => log.warn("player", "thumbnail save failed:", error));
    },
    [sourceId, animeId, episodeId, queryClient, thumbnailCache],
  );
  // title/dubName/posterUrl each depend on their own async query (anime, playback groups) and can
  // legitimately still be loading - or arrive a beat late - right when the player first mounts.
  // Reading them through a ref (kept fresh by the effect below) rather than closing over them
  // directly keeps onProgress/onPlayStateChange's own identity stable regardless of when that data
  // shows up, so a poster loading in doesn't also re-trigger VideoPlayer's source-setup effect
  // (which keys off onProgress) - the same reset-on-unrelated-change class of bug fixed earlier for
  // `link`, just for these two callbacks instead.
  const discordMetaRef = useRef({ title: "", dubName: null as string | null, posterUrl: null as string | null, groupId, episodeId });
  useEffect(() => {
    discordMetaRef.current = { title, dubName, posterUrl: posterUrl ?? null, groupId, episodeId };
    // The very first update after an episode change (see the episodeId effect below) can easily
    // fire before this data has loaded at all - once it does load, correct the card right away
    // instead of leaving it poster-less/dub-less until the next throttled tick (up to 16s later).
    if (!title || !canShareDiscordPresence) return;
    lastDiscordUpdateRef.current = Date.now();
    hibiki.discord.updatePresence({
      animeTitle: title,
      translation: dubName,
      episodeNumber: episodeNumber || null,
      positionMs: lastPlaybackRef.current.positionMs,
      durationMs: lastPlaybackRef.current.durationMs,
      isPlaying: playingRef.current,
      posterUrl: posterUrl ?? null,
      sourceId,
      animeId,
      groupId,
      episodeId,
    });
  }, [title, dubName, posterUrl, episodeNumber, canShareDiscordPresence, groupId, episodeId]);

  const watchedThreshold = usePlayerPrefsStore((s) => s.watchedThresholdPercent) / 100;
  // Plain primitives (not `link` itself) in onProgress's dependency list - same reasoning as
  // `link`/onPrevEpisode/onNextEpisode above: `link` gets a fresh object identity on effectively
  // every render once pickDefaultLink()/localFileLink() are involved, and this callback's own
  // identity feeds VideoPlayer's effects the exact same way theirs do.
  const linkTranslation = link?.translation ?? null;
  const linkPlayerName = link?.playerName ?? null;
  // The source's own id for this episode's video, which is how an account is told what was
  // watched. Absent for sources that do not report activity, and for links that never had one.
  const linkVideoId = link?.videoId ?? null;
  const onProgress = useCallback(
    (positionMs: number, durationMs: number) => {
      tallyRef.current.tick(positionMs, durationMs, watchedThreshold);
      lastPlaybackRef.current = { positionMs, durationMs };
      // Only remembered here. The progress is written once, when the episode is left (see
      // saveProgress below): a row rewritten every few seconds meant every screen and every account
      // saw a moving target - the AniList count went up at the credits while still watching.
      pendingSaveRef.current = {
        sourceId,
        titleId: animeId,
        episodeId,
        episodeNumber,
        groupId,
        translation: linkTranslation,
        playerName: linkPlayerName,
        videoId: linkVideoId,
        thumbnail: thumbnailCache,
        positionMs,
        durationMs,
        watched: tallyRef.current.isWatched,
      };
      const now = Date.now();
      const meta = discordMetaRef.current;
      if (canShareDiscordPresenceRef.current && meta.title && now - lastDiscordUpdateRef.current >= DISCORD_UPDATE_INTERVAL_MS) {
        lastDiscordUpdateRef.current = now;
        hibiki.discord.updatePresence({
          animeTitle: meta.title,
          translation: meta.dubName,
          episodeNumber: episodeNumber || null,
          positionMs,
          durationMs,
          // A seek while paused ticks too.
          isPlaying: playingRef.current,
          posterUrl: meta.posterUrl,
          sourceId,
          animeId,
          groupId,
          episodeId,
        });
      }
    },
    [sourceId, animeId, episodeId, episodeNumber, groupId, linkTranslation, linkPlayerName, linkVideoId, watchedThreshold, thumbnailCache],
  );

  // The one write of this visit's progress: when the episode is left (another episode is a new
  // page - WatchPage is keyed by it - so that is an unmount too), and whenever the app might not get
  // another chance - sent to the background, where Android may end it, or its window closing.
  // Reads only refs, so it can run from an unmount and from window events alike.
  const saveProgress = useCallback((reason: string) => {
    const pending = pendingSaveRef.current;
    if (!pending) return;
    pendingSaveRef.current = null;
    const watchedDeltaMs = tallyRef.current.takePlayedMs();
    const percent = pending.durationMs > 0 ? Math.round((pending.positionMs / pending.durationMs) * 100) : 0;
    log.info(
      "player",
      `saving progress (${reason}): episode ${pending.episodeNumber} at ${clock(pending.positionMs)}/${clock(pending.durationMs)} (${percent}%)${pending.watched ? ", watched" : ""}, played ${clock(watchedDeltaMs)} this time`,
    );
    const upserted = hibiki.progress.upsert({
      ...(pending.thumbnail.dataUrl ? { thumbnailDataUrl: pending.thumbnail.dataUrl } : {}),
      sourceId: pending.sourceId,
      titleId: pending.titleId,
      episodeId: pending.episodeId,
      episodeNumber: pending.episodeNumber,
      groupId: pending.groupId,
      translation: pending.translation,
      playerName: pending.playerName,
      positionMs: pending.positionMs,
      durationMs: pending.durationMs,
      watched: pending.watched,
      updatedAt: Date.now(),
      watchedDeltaMs,
    });

    // The same seconds, told to the source's account: an episode counted and the minutes really
    // spent in it, which is what fills the day squares on a YummyAnime profile. Fire and forget - a
    // website being unreachable must not matter here, and seconds that were not accepted go back
    // to be sent with the next save.
    const seconds = pending.videoId ? tallyRef.current.takeSeconds() : [];
    if (pending.videoId && seconds.length > 0) {
      void hibiki.sources
        .reportPlayback(pending.sourceId, {
          videoId: pending.videoId,
          positionSeconds: Math.floor(pending.positionMs / 1000),
          durationSeconds: Math.round(pending.durationMs / 1000),
          watchedSeconds: seconds,
        })
        .catch(() => tallyRef.current.giveBack(seconds));
    }
    // Whatever shows progress is behind until these refetch - the title page and the continue-watching
    // row are usually the very next screen.
    void upserted.then(
      () => {
        saveRetriesRef.current = 0;
        // Every span of it: the achievements read the whole lifetime, the streak the last month.
        void queryClient.invalidateQueries({ queryKey: ["dailyActivity"] });
        void queryClient.invalidateQueries({ queryKey: ["progress-all", pending.sourceId, pending.titleId] });
        void queryClient.invalidateQueries({ queryKey: ["progress", pending.sourceId, pending.titleId, pending.episodeId] });
        void queryClient.invalidateQueries({ queryKey: ["recent-progress"] });
      },
      (error: unknown) => {
        log.error("player", `progress not saved for episode ${pending.episodeNumber}:`, error);
        // Kept for the next save, unless playback has moved on and a newer position is waiting; the
        // time played goes back too, so it is counted once whichever save gets through.
        if (!pendingSaveRef.current) pendingSaveRef.current = pending;
        tallyRef.current.giveBackPlayedMs(watchedDeltaMs);
        // Left already: no later save would come, so this one tries again by itself, a couple of times.
        if (leftRef.current && saveRetriesRef.current < SAVE_RETRIES) {
          saveRetriesRef.current++;
          setTimeout(() => saveProgressRef.current("retry"), SAVE_RETRY_MS);
        }
      },
    );
  }, [queryClient]);
  const saveProgressRef = useRef(saveProgress);
  saveProgressRef.current = saveProgress;

  useEffect(() => {
    const onHidden = () => {
      if (document.visibilityState === "hidden") saveProgress("app hidden");
    };
    const onPageHide = () => saveProgress("window closing");
    document.addEventListener("visibilitychange", onHidden);
    window.addEventListener("pagehide", onPageHide);
    return () => {
      document.removeEventListener("visibilitychange", onHidden);
      window.removeEventListener("pagehide", onPageHide);
      saveProgress("episode left");
    };
  }, [saveProgress]);

  // timeupdate (the only thing that drives onProgress above) simply stops firing while paused, so
  // without this a pause would leave Discord showing the last isPlaying:true timestamp, which
  // keeps counting up on its own even though nothing is actually playing - this reacts to the
  // play/pause edge directly instead of waiting for (or missing) the next throttled progress tick.
  const onPlayStateChange = useCallback(
    (playing: boolean) => {
      playingRef.current = playing;
      const meta = discordMetaRef.current;
      if (!canShareDiscordPresenceRef.current || !meta.title) return;
      lastDiscordUpdateRef.current = Date.now();
      hibiki.discord.updatePresence({
        animeTitle: meta.title,
        translation: meta.dubName,
        episodeNumber: episodeNumber || null,
        positionMs: lastPlaybackRef.current.positionMs,
        durationMs: lastPlaybackRef.current.durationMs,
        isPlaying: playing,
        posterUrl: meta.posterUrl,
        sourceId,
        animeId,
        groupId: meta.groupId,
        episodeId: meta.episodeId,
      });
    },
    [episodeNumber, sourceId, animeId],
  );

  // A fresh episode should show up on the Discord card right away, not whenever the throttled
  // onProgress tick above next happens to fire.
  useEffect(() => {
    lastDiscordUpdateRef.current = 0;
  }, [episodeId]);

  return { onProgress, onPlayStateChange, onCaptureThumbnail };
}
