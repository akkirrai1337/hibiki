// Gets the next episode ready while this one ends: first its stream is chosen and resolved, then - on
// Wi-Fi, with autoplay on and this episode out of the way - its first seconds are downloaded. The page of
// that episode picks both up (features/player/episodePick.ts, the video cache). Log scope: player:next.
import { useCallback, useEffect, useRef } from "react";
import { useQueryClient } from "@tanstack/react-query";
import type { Episode, PlayerLink } from "@shared/types";
import { isDataSaverActive, maybeCellular } from "@/lib/connectionQuality";
import { hibiki } from "@/lib/hibiki";
import { log } from "@/lib/log";
import { playerNeedsNetwork } from "@/lib/playerPriority";
import { usePlayerPrefsStore } from "@/stores/playerPrefsStore";
import { usePlayerSelectionStore } from "@/stores/playerSelectionStore";
import { prepareEpisodePick } from "../player/episodePick";
import { preloadStream } from "../player/preloadStream";
import { useSleepTimerStore } from "../player/sleepTimer";

/** Early enough for an ending that is skipped, late enough for the stream's token to last. */
const LINKS_BEFORE_END_MS = 150_000;
const VIDEO_BEFORE_END_MS = 60_000;

/** Whether the sleep timer stops the watching before the next episode. */
function sleepsBefore(remainingMs: number): boolean {
  const { choice, endsAt } = useSleepTimerStore.getState();
  return choice === "episode" || (endsAt !== null && endsAt < Date.now() + remainingMs);
}

/** Returns what to call with the playback's position as it goes on. */
export function useNextEpisodeWarmup({ sourceId, animeId, groupId, nextEpisode, offline }: {
  sourceId: string;
  animeId: string;
  groupId: string;
  nextEpisode: Episode | undefined;
  offline: boolean;
}): (positionMs: number, durationMs: number) => void {
  const queryClient = useQueryClient();
  const inputRef = useRef({ nextEpisode, offline });
  inputRef.current = { nextEpisode, offline };
  const workRef = useRef<{ episodeId: string; ready: { link: PlayerLink; startAt: number } | null; videoStarted: boolean } | null>(null);
  const abortRef = useRef<AbortController | null>(null);
  const preloadRef = useRef<AbortController | null>(null);
  useEffect(() => {
    const abort = new AbortController();
    abortRef.current = abort;
    const unsubscribe = usePlayerPrefsStore.subscribe((state) => {
      if (!state.autoPlayNextEpisode) preloadRef.current?.abort();
    });
    // Left, for the next episode or for good: its player loads from here on.
    return () => {
      unsubscribe();
      abort.abort();
      preloadRef.current?.abort();
    };
  }, []);

  return useCallback((positionMs, durationMs) => {
    const { nextEpisode: next, offline: local } = inputRef.current;
    if (!next || local || !(durationMs > 0)) return;
    const { playbackSpeed, autoPlayNextEpisode } = usePlayerPrefsStore.getState();
    const remainingMs = (durationMs - positionMs) / (playbackSpeed || 1);
    // Half of it seen: a very short episode is not over the moment it starts.
    if (remainingMs > LINKS_BEFORE_END_MS || positionMs < durationMs / 2 || sleepsBefore(remainingMs)) return;
    const signal = abortRef.current!.signal;

    if (workRef.current?.episodeId !== next.id) {
      preloadRef.current?.abort();
      const work: NonNullable<typeof workRef.current> = { episodeId: next.id, ready: null, videoStarted: false };
      workRef.current = work;
      void (async () => {
        // Downloaded: it plays from the disk.
        if (await hibiki.downloads.getForEpisode(sourceId, animeId, next.id).then((file) => file && !file.missing)) return;
        const progress = await hibiki.progress.get(sourceId, animeId, next.id);
        if (signal.aborted) return;
        const remembered = usePlayerSelectionStore.getState().get(sourceId, animeId, groupId);
        // As its page would choose (useWatchLink's readPreference).
        const link = await prepareEpisodePick(queryClient, { sourceId, animeId, groupId, episodeId: next.id }, () => ({
          translation: remembered?.translation ?? progress?.translation,
          playerName: remembered?.playerName ?? progress?.playerName,
          variant: remembered?.variant,
          audioTrack: remembered?.audioTrack,
        }));
        if (!link) return;
        log.info("player:next", `episode ${next.number} is ready: ${link.playerName ?? "?"}/${link.quality ?? "?"}`);
        work.ready = { link, startAt: (progress?.positionMs ?? 0) / 1000 };
      })().catch((error: unknown) => log.info("player:next", "not prepared:", error));
      return;
    }

    const work = workRef.current;
    if (!work.ready || work.videoStarted || remainingMs > VIDEO_BEFORE_END_MS) return;
    // Nobody asked for that episode yet: only where bytes cost nothing and nothing else needs them.
    if (!autoPlayNextEpisode || maybeCellular() || isDataSaverActive() || playerNeedsNetwork()) return;
    work.videoStarted = true;
    const preload = new AbortController();
    preloadRef.current = preload;
    void preloadStream(work.ready.link, work.ready.startAt, preload.signal).then(
      (bytes) => { if (bytes > 0) log.info("player:next", `first seconds loaded: ${Math.round(bytes / 1024)} KB`); },
      (error: unknown) => { if (!preload.signal.aborted) log.info("player:next", "first seconds not loaded:", error); },
    ).finally(() => {
      if (preload.signal.aborted) work.videoStarted = false;
      if (preloadRef.current === preload) preloadRef.current = null;
    });
  }, [queryClient, sourceId, animeId, groupId]);
}
