// Everything the player does in response to its <video> element: state (time, buffer, play/pause,
// volume), the first-frame / waiting / playing timeline in the log, the buffering timeout, switching
// to a replacement stream once it can play, errors of a stream the element itself owns, the end of an
// episode (sleep timer, autoplay) and the health monitor. Log scopes: player:video, player:health.
import { useEffect, useRef, useState, type RefObject } from "react";
import type { PlayerLink } from "@shared/types";
import { isCellular } from "@/lib/connectionQuality";
import type { LoadActivity } from "@/lib/loadActivity";
import { log } from "@/lib/log";
import { useNetworkPrefsStore } from "@/stores/networkPrefsStore";
import { startPlaybackHealthMonitor } from "../playbackHealth";
import { logPlayRequestFailure, playbackUrlLabel } from "../playerUtils";
import { sleepTimerTakesEpisodeEnd, useSleepTimerStore } from "../sleepTimer";
import { clampToDuration, startPosition, streamKey } from "../streamPolicy";
import type { PendingSourceSwitch, PlaybackTrace } from "../types";

export interface VideoEventsInput {
  videoRef: RefObject<HTMLVideoElement | null>;
  link: PlayerLink | undefined;
  startPositionMs: number | undefined;
  playbackSpeed: number;
  autoPlayNextEpisode: boolean;
  // Callbacks of the parent.
  onProgress?: ((positionMs: number, durationMs: number, playing: boolean) => void) | undefined;
  onPlayStateChange?: ((playing: boolean) => void) | undefined;
  onLinkReady?: ((link: PlayerLink) => void) | undefined;
  onNextEpisode?: (() => void) | undefined;
  onNeedNextEpisode?: (() => void) | undefined;
  nextEpisodeResolved?: boolean | undefined;
  reportPlaybackFailure: (failedLink: PlayerLink, reason: string) => boolean;
  armPlaybackTimeout: (stage: "startup" | "buffering") => void;
  checkActiveSegment: (nowMs: number) => void;
  setStoredVolume: (volume: number, muted: boolean) => void;
  // State of the player the events feed.
  setDuration: (seconds: number) => void;
  setCurrentTime: (seconds: number) => void;
  setBuffered: (seconds: number) => void;
  setPlaying: (playing: boolean) => void;
  setBuffering: (buffering: boolean) => void;
  setPlaybackError: (error: string | null) => void;
  setSwitchingSource: (switching: boolean) => void;
  setVolume: (volume: number) => void;
  setMuted: (muted: boolean) => void;
  // Refs shared with the stream setup and the source switch.
  playbackStartedAtRef: RefObject<number>;
  firstFrameLoggedRef: RefObject<boolean>;
  playbackTraceRef: RefObject<PlaybackTrace | null>;
  playbackTimeoutRef: RefObject<number | null>;
  pendingSourceSwitchRef: RefObject<PendingSourceSwitch | null>;
  retryPositionMsRef: RefObject<number | null>;
  frozenDisplayRef: RefObject<{ time: number; duration: number } | null>;
  loadActivityRef: RefObject<LoadActivity | null>;
  elementOwnsSourceRef: RefObject<boolean>;
}

export function useVideoEvents({
  videoRef, link, startPositionMs, playbackSpeed, autoPlayNextEpisode,
  onProgress, onPlayStateChange, onLinkReady, onNextEpisode, onNeedNextEpisode, nextEpisodeResolved, reportPlaybackFailure, armPlaybackTimeout, checkActiveSegment, setStoredVolume,
  setDuration, setCurrentTime, setBuffered, setPlaying, setBuffering, setPlaybackError, setSwitchingSource, setVolume, setMuted,
  playbackStartedAtRef, firstFrameLoggedRef, playbackTraceRef, playbackTimeoutRef, pendingSourceSwitchRef, retryPositionMsRef,
  frozenDisplayRef, loadActivityRef, elementOwnsSourceRef,
}: VideoEventsInput): boolean {
  const waitingForNext = useRef<{ video: HTMLVideoElement; link: PlayerLink | undefined; endsAt: number | null } | null>(null);
  const [checkingNextEpisode, setCheckingNextEpisode] = useState(false);
  useEffect(() => {
    const waiting = waitingForNext.current;
    if (!waiting) return;
    if (waiting.link !== link || !waiting.video.ended || !autoPlayNextEpisode) {
      waitingForNext.current = null;
      setCheckingNextEpisode(false);
      return;
    }
    if (!onNextEpisode && !nextEpisodeResolved) return;
    waitingForNext.current = null;
    setCheckingNextEpisode(false);
    const expired = waiting.endsAt !== null && Date.now() >= waiting.endsAt;
    if (!expired && !sleepTimerTakesEpisodeEnd() && !(useNetworkPrefsStore.getState().wifiOnlyAutoplay && isCellular())) onNextEpisode?.();
  }, [link, onNextEpisode, autoPlayNextEpisode, nextEpisodeResolved]);
  useEffect(() => {
    const video = videoRef.current;
    if (!video) return;
    let waitingSince: number | null = null;
    let lastTimeUpdateLogAt = 0;
    let lastLoggedBufferedEnd = -1;
    const mediaState = () => {
      const ranges: string[] = [];
      try {
        for (let index = 0; index < video.buffered.length; index += 1) {
          ranges.push(`${video.buffered.start(index).toFixed(2)}-${video.buffered.end(index).toFixed(2)}`);
        }
      } catch { /* MediaSource can invalidate ranges during a source switch. */ }
      return {
        currentSrc: video.currentSrc ? playbackUrlLabel(video.currentSrc) : "",
        readyState: `${video.readyState}(${["HAVE_NOTHING", "HAVE_METADATA", "HAVE_CURRENT_DATA", "HAVE_FUTURE_DATA", "HAVE_ENOUGH_DATA"][video.readyState] ?? "?"})`,
        networkState: `${video.networkState}(${["NETWORK_EMPTY", "NETWORK_IDLE", "NETWORK_LOADING", "NETWORK_NO_SOURCE"][video.networkState] ?? "?"})`,
        currentTime: Number.isFinite(video.currentTime) ? Number(video.currentTime.toFixed(2)) : null,
        duration: Number.isFinite(video.duration) ? Number(video.duration.toFixed(2)) : null,
        paused: video.paused,
        seeking: video.seeking,
        playbackRate: video.playbackRate,
        buffered: ranges,
        error: video.error ? { code: video.error.code, message: video.error.message } : null,
      };
    };
    const activeTrace = playbackTraceRef.current;
    if (activeTrace) activeTrace.snapshot = mediaState;
    const observe = (event: string, extra?: Record<string, unknown>) => {
      playbackTraceRef.current?.write(`video.${event}`, { ...mediaState(), ...extra });
    };
    const mediaEvents = ["loadstart", "loadeddata", "canplaythrough", "stalled", "suspend", "emptied", "seeking", "seeked", "abort"] as const;
    const mediaEventHandlers = mediaEvents.map((event) => {
      const handler = () => observe(event);
      video.addEventListener(event, handler);
      return [event, handler] as const;
    });

    const stopHealthMonitor = startPlaybackHealthMonitor(video, (level, message) => {
      const id = playbackTraceRef.current?.id;
      log[level]("player:health", id ? `[${id}] ${message}` : message);
    });

    const onLoadedMetadata = () => {
      setDuration(video.duration);
      observe("loadedmetadata", { elapsedMs: playbackStartedAtRef.current > 0 ? Date.now() - playbackStartedAtRef.current : null });
      // The same start hls.js was told up front (streamPolicy.startPosition), for the paths that can't be.
      const pendingSwitch = pendingSourceSwitchRef.current;
      const start = startPosition(link, pendingSwitch, retryPositionMsRef.current, startPositionMs);
      if (video.duration) {
        if (start.seconds > 0) video.currentTime = clampToDuration(start.seconds, video.duration);
        if (start.from === "switch" && !pendingSwitch!.resume) video.pause();
        if (start.from === "retry") retryPositionMsRef.current = null;
      }
      video.playbackRate = playbackSpeed;
    };
    // Mirrors Android's segment-skip (PlayerScreen.kt): a currentTime that lands inside an
    // OPENING/ENDING window surfaces the skip button/countdown effect below - checked every
    // timeupdate tick rather than scheduled up front, since seeking backward into a segment (or a
    // segment starting exactly at 0) needs to surface it too, not just the first crossing into it.
    // Only updates state on an actual change (entering/leaving a segment), not every tick.
    const onTimeUpdate = () => {
      setCurrentTime(video.currentTime);
      if (onProgress && Number.isFinite(video.duration)) {
        onProgress(video.currentTime * 1000, video.duration * 1000, !video.paused && !video.seeking);
      }
      checkActiveSegment(video.currentTime * 1000);
    };
    const cancelPendingNext = () => {
      if (waitingForNext.current) setCheckingNextEpisode(false);
      waitingForNext.current = null;
    };
    const onEnded = () => {
      cancelPendingNext();
      observe("ended");
      // A sleep timer set to "end of episode" stops here.
      const sleepStop = sleepTimerTakesEpisodeEnd();
      if (sleepStop) log.info("player:video", "episode ended; sleep timer stops here");
      // On mobile data with "autoplay only on Wi-Fi" on, the episode just ends: the next one is a tap away.
      const autoPlay = !sleepStop && autoPlayNextEpisode && !(useNetworkPrefsStore.getState().wifiOnlyAutoplay && isCellular());
      if (autoPlay && onNextEpisode) log.info("player:video", "episode ended; playing the next one");
      if (autoPlay && onNextEpisode) {
        onNextEpisode();
      } else if (autoPlay && onNeedNextEpisode && !nextEpisodeResolved) {
        waitingForNext.current = { video, link, endsAt: useSleepTimerStore.getState().endsAt };
        setCheckingNextEpisode(true);
        onNeedNextEpisode();
      }
    };
    video.addEventListener("seeking", cancelPendingNext);
    video.addEventListener("emptied", cancelPendingNext);
    const onProgressEvent = () => {
      // A plain <video src> (MP4) and dash.js have no loader to count bytes in; the element's own
      // progress events are what says their download is still moving.
      loadActivityRef.current?.mark();
      if (video.buffered.length > 0) {
        const bufferedEnd = video.buffered.end(video.buffered.length - 1);
        setBuffered(bufferedEnd);
        if (bufferedEnd - lastLoggedBufferedEnd >= 2) {
          lastLoggedBufferedEnd = bufferedEnd;
          observe("progress", { bufferedEnd: Number(bufferedEnd.toFixed(2)) });
        }
      }
    };
    const onPlay = () => {
      cancelPendingNext();
      setPlaying(true);
      observe("play (playback requested)", { elapsedMs: playbackStartedAtRef.current > 0 ? Date.now() - playbackStartedAtRef.current : null });
      onPlayStateChange?.(true);
      if ("mediaSession" in navigator) navigator.mediaSession.playbackState = "playing";
    };
    const onPause = () => {
      setPlaying(false);
      observe("pause");
      onPlayStateChange?.(false);
      if ("mediaSession" in navigator) navigator.mediaSession.playbackState = "paused";
    };
    const onWaiting = () => {
      if (waitingSince === null) waitingSince = performance.now();
      observe("waiting", { waitingForMs: 0 });
      setBuffering(true);
      armPlaybackTimeout("buffering");
    };
    const onCanPlay = (event: "canplay" | null = "canplay") => {
      if (event) observe(event);
      if (event && link) onLinkReady?.(link);
      if (playbackTimeoutRef.current !== null) clearTimeout(playbackTimeoutRef.current);
      playbackTimeoutRef.current = null;
      setPlaybackError(null);
      setBuffering(false);
      const pendingSwitch = pendingSourceSwitchRef.current;
      if (!pendingSwitch || pendingSwitch.from === streamKey(link)) return;

      // Explicitly synced afterwards rather than left to the element's own "play"/"pause" events:
      // this <video> can carry leftover listeners/state from the stream that just failed (an
      // automatic fallback - see reportPlaybackFailure - never paused the dying stream the way a
      // user-initiated switch does), and a play() that silently resolves without ever actually
      // starting playback fires no "play" event to correct `playing` with. Reading `video.paused`
      // straight after settling is the one thing that can't disagree with what's really happening,
      // whichever of those left it stuck showing "playing" over audio that was actually paused.
      if (pendingSwitch.resume) {
        video.play().catch((error: unknown) => logPlayRequestFailure("source switch", error)).finally(() => setPlaying(!video.paused));
      } else {
        video.pause();
        setPlaying(false);
      }
      pendingSourceSwitchRef.current = null;
      frozenDisplayRef.current = null;
      setSwitchingSource(false);
    };
    const onCanPlayEvent = () => onCanPlay();
    const onPlaying = () => {
      const waitedMs = waitingSince === null ? null : Math.round(performance.now() - waitingSince);
      waitingSince = null;
      if (!firstFrameLoggedRef.current && playbackStartedAtRef.current > 0) {
        firstFrameLoggedRef.current = true;
        observe("first playing", { elapsedMs: Date.now() - playbackStartedAtRef.current, waitedMs });
      } else {
        observe("playing", { waitedMs });
      }
      onCanPlay(null);
    };
    const onTimeUpdateDiagnostic = () => {
      const now = performance.now();
      if (now - lastTimeUpdateLogAt < 5000) return;
      lastTimeUpdateLogAt = now;
      observe("timeupdate");
    };
    const onVolumeChange = () => { setVolume(video.volume); setMuted(video.muted); setStoredVolume(video.volume, video.muted); };
    // Only meaningful for the direct-<video src> path (hls.js has its own error events, wired up
    // where the source is set up) - a dead/CORS-blocked direct MP4 link would otherwise leave the
    // buffering spinner turning forever with no console trace at all.
    // Only when the element itself is what loaded the stream: hls.js and dash.js attach to this
    // same <video>, report their own errors and recover from some of them, so letting this fire
    // alongside them would double-report and pre-empt their retries.
    //
    // Keying that on "the link is DIRECT_MP4" was close but not equivalent - a DIRECT_HLS link
    // falls through to `video.src` too whenever Hls.isSupported() is false, and that path would
    // then have had no error reporting at all: no overlay, no fallback, just a spinner forever.
    const onError = () => {
      observe("error");
      if (!link || !elementOwnsSourceRef.current) return;
      log.error("player:video", "<video> element error:", `code ${video.error?.code}`, video.error?.message ?? "");
      const reason = video.error?.message || "playback failed";
      if (!reportPlaybackFailure(link, reason)) setPlaybackError(reason);
    };

    video.addEventListener("loadedmetadata", onLoadedMetadata);
    video.addEventListener("timeupdate", onTimeUpdate);
    video.addEventListener("timeupdate", onTimeUpdateDiagnostic);
    video.addEventListener("progress", onProgressEvent);
    video.addEventListener("play", onPlay);
    video.addEventListener("pause", onPause);
    video.addEventListener("waiting", onWaiting);
    video.addEventListener("canplay", onCanPlayEvent);
    video.addEventListener("playing", onPlaying);
    video.addEventListener("volumechange", onVolumeChange);
    video.addEventListener("error", onError);
    video.addEventListener("ended", onEnded);

    return () => {
      if (playbackTraceRef.current === activeTrace && activeTrace) activeTrace.snapshot = undefined;
      video.removeEventListener("loadedmetadata", onLoadedMetadata);
      video.removeEventListener("timeupdate", onTimeUpdate);
      video.removeEventListener("timeupdate", onTimeUpdateDiagnostic);
      video.removeEventListener("progress", onProgressEvent);
      video.removeEventListener("play", onPlay);
      video.removeEventListener("pause", onPause);
      video.removeEventListener("waiting", onWaiting);
      video.removeEventListener("canplay", onCanPlayEvent);
      video.removeEventListener("playing", onPlaying);
      video.removeEventListener("volumechange", onVolumeChange);
      video.removeEventListener("ended", onEnded);
      video.removeEventListener("error", onError);
      video.removeEventListener("seeking", cancelPendingNext);
      video.removeEventListener("emptied", cancelPendingNext);
      for (const [event, handler] of mediaEventHandlers) video.removeEventListener(event, handler);
      stopHealthMonitor();
    };
  }, [link, startPositionMs, onProgress, onPlayStateChange, onLinkReady, reportPlaybackFailure, autoPlayNextEpisode, playbackSpeed, onNextEpisode, onNeedNextEpisode, nextEpisodeResolved, setStoredVolume, armPlaybackTimeout]);
  return checkingNextEpisode;
}
