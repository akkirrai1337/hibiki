// Starts the stream for a link and tears it down again: registers the request headers with the main
// process, then hands the stream to hls.js, dash.js or the <video> element itself, and cleans up
// timers, engines and header sessions when the link changes or the player goes away. Everything about
// one load is written to the log under a trace id (`[pN +ms]`, scope player:load).
import { useEffect, useRef, type RefObject } from "react";
import type { PlayerLink } from "@shared/types";
import type Hls from "hls.js";
import { hibiki } from "@/lib/hibiki";
import { log } from "@/lib/log";
import { createLoadActivity, type LoadActivity } from "@/lib/loadActivity";
import { playbackUrl } from "@/lib/playbackUrl";
import { streamRequestUrl } from "@/lib/streamProxy";
import { createStreamRebase } from "@/lib/streamRebase";
import { playbackUrlLabel } from "../playerUtils";
import { startDashSource } from "../source/dashSource";
import { startHlsSource } from "../source/hlsSource";
import { prepareNativeSource, startNativeSource } from "../source/nativeSource";
import type { StreamHandle } from "../source/types";
import type { HlsAudioState, PendingSourceSwitch, PlaybackTrace } from "../types";

let playbackTraceSequence = 0;

export interface StreamSourceInput {
  videoRef: RefObject<HTMLVideoElement | null>;
  link: PlayerLink | undefined;
  /** Changes to force a fresh load of the same link (the retry button). */
  playbackRetryKey: number;
  armPlaybackTimeout: (stage: "startup" | "buffering") => void;
  reportPlaybackFailure: (failedLink: PlayerLink, reason: string) => boolean;
  setPlaybackError: (error: string | null) => void;
  setBuffering: (buffering: boolean) => void;
  setHlsAudio: (update: HlsAudioState | null | ((current: HlsAudioState | null) => HlsAudioState | null)) => void;
  playbackTraceRef: RefObject<PlaybackTrace | null>;
  playbackStartedAtRef: RefObject<number>;
  firstFrameLoggedRef: RefObject<boolean>;
  playbackTimeoutRef: RefObject<number | null>;
  elementOwnsSourceRef: RefObject<boolean>;
  loadActivityRef: RefObject<LoadActivity | null>;
  hlsInstanceRef: RefObject<Hls | null>;
  pendingSourceSwitchRef: RefObject<PendingSourceSwitch | null>;
  retryPositionMsRef: RefObject<number | null>;
  startPositionMsRef: RefObject<number | undefined>;
  preferredAudioTrackRef: RefObject<string | null | undefined>;
  refreshStreamRef: RefObject<((link: PlayerLink) => Promise<PlayerLink | null>) | undefined>;
  /** Whether the link plays on the phone's mpv (source/nativeSource.ts); a change starts it again on the other player. */
  native?: boolean;
  /** Asks for that anew: mpv could not take the link. */
  onNativeRefused?: () => void;
}

export function useStreamSource({
  videoRef, link, playbackRetryKey, armPlaybackTimeout, reportPlaybackFailure, setPlaybackError, setBuffering, setHlsAudio,
  playbackTraceRef, playbackStartedAtRef, firstFrameLoggedRef, playbackTimeoutRef, elementOwnsSourceRef, loadActivityRef,
  hlsInstanceRef, pendingSourceSwitchRef, retryPositionMsRef, startPositionMsRef, preferredAudioTrackRef, refreshStreamRef,
  native = false, onNativeRefused,
}: StreamSourceInput): void {
  // Where the last stream was left, for the same link going on with the other player.
  const leftRef = useRef<{ url: string; native: boolean; seconds: number } | null>(null);
  useEffect(() => {
    const video = videoRef.current;
    if (!video || !link) return;
    const left = leftRef.current;
    leftRef.current = null;
    if (left && left.url === link.url && left.native !== native && left.seconds > 0 && retryPositionMsRef.current === null) retryPositionMsRef.current = left.seconds * 1000;

    let cancelled = false;
    const isCancelled = () => cancelled;
    let source: StreamHandle | null = null;
    const register = (handle: StreamHandle) => { source = handle; };
    let headerSessionId: string | null = null;
    const subtitleSessionIds: string[] = [];
    const traceId = `p${(++playbackTraceSequence).toString(36)}`;
    const traceStartedAt = performance.now();
    const trace = (message: string, ...details: unknown[]) => {
      log.info(message.startsWith("video.") ? "player:video" : "player:load", `[${traceId} +${Math.round(performance.now() - traceStartedAt)}ms] ${message}`, ...details);
    };
    playbackTraceRef.current = { id: traceId, write: trace };
    // Providers occasionally return `//cdn…` URLs. They are remote HTTPS streams, not local
    // files; make that explicit before a packaged renderer resolves them relative to `file:`.
    // Downloaded episodes already use the explicit `hibiki-download:` scheme and remain local.
    const streamUrl = playbackUrl(link.url);
    playbackStartedAtRef.current = Date.now();
    firstFrameLoggedRef.current = false;
    const isHls = link.type === "DIRECT_HLS";
    // Aksor (and other resolvers - see extractors/*.js in hibiki-sources) sometimes only has a
    // DASH rendition available, not HLS/MP4 - Android's ExoPlayer handles this via its DASH
    // module (DashMediaSource, see PlayerScreen.kt), so this mirrors that with dash.js rather
    // than falling back to the EMBED iframe just because the direct stream happens to be DASH.
    const isDash = link.type === "DIRECT_DASH";
    // A video-only HLS variant whose sound comes as a separate playlist (APK sources).
    const audioUrl = isHls && link.audioUrl ? playbackUrl(link.audioUrl) : null;
    trace(`selected ${link.type} ${link.translation ?? "?"}/${link.playerName ?? "?"} ${link.quality ?? "?"} at ${playbackUrlLabel(streamUrl)}; subtitles=${link.subtitles?.length ?? 0}; separateAudio=${audioUrl ? "yes" : "no"}; headers=${Object.keys(link.headers ?? {}).length}`);
    setPlaybackError(null);
    // Nothing owns the element until one of the paths below claims it - an error arriving in
    // between belongs to the stream being torn down, not to this one.
    elementOwnsSourceRef.current = false;
    // This effect also runs when switching between two already-resolved qualities/providers. The
    // old stream may still have left `buffering` false, so reset it explicitly before loading the
    // replacement to provide immediate feedback and suppress controls tied to the previous media.
    setBuffering(true);
    // At once, before the hooks after this one set the element up: from here on it speaks for mpv.
    const prepared = native ? prepareNativeSource(video, { link, streamUrl, pendingSourceSwitchRef, retryPositionMsRef, startPositionMsRef }) : null;
    const loadActivity = createLoadActivity();
    const rebase = createStreamRebase();
    loadActivityRef.current = loadActivity;
    armPlaybackTimeout("startup");

    // Referer/User-Agent can't be set from renderer JS (forbidden headers on XHR/fetch, and a
    // plain <video src> has no header hook at all) — register them with the main process, which
    // injects them at the session level for every request to this URL's origin (playlist +
    // segments alike), then start playback once that's in place.
    const setupStartedAt = performance.now();
    // The engine's module loads beside the header and subtitle setup below, not after it; the
    // awaits further down then find it already there (the watch page usually started it earlier).
    if (native) { /* mpv is part of the app. */ }
    else if (isHls) void import("hls.js");
    else if (isDash) void import("dashjs");
    hibiki.player.registerHeaders(streamUrl, link.headers).then(async (sessionId) => {
      trace(`header session ready in ${Math.round(performance.now() - setupStartedAt)}ms`);
      if (cancelled) {
        void hibiki.player.unregisterHeaders(sessionId);
        return;
      }
      headerSessionId = sessionId;
      // `<track src>` is fetched by Chromium outside hls.js, so it does not inherit the stream
      // request's headers automatically. Register every subtitle origin in the playback session;
      // tracks that carry their own headers get a small dedicated session instead.
      await Promise.all((link.subtitles ?? []).map(async (track) => {
        const subtitleUrl = playbackUrl(track.url);
        if (track.headers && Object.keys(track.headers).length > 0) {
          const subtitleSessionId = await hibiki.player.registerHeaders(subtitleUrl, track.headers);
          subtitleSessionIds.push(subtitleSessionId);
          return;
        }
        await hibiki.player.registerHeaderOrigin(sessionId, subtitleUrl);
      }));
      if (audioUrl && /^https?:/i.test(audioUrl)) await hibiki.player.registerHeaderOrigin(sessionId, audioUrl);
      trace(`subtitle/header origins ready in ${Math.round(performance.now() - setupStartedAt)}ms`);
      if (cancelled) return;
      const sourceBase = { video, link, streamUrl, sessionId, trace, traceId, traceStartedAt, setupStartedAt, isCancelled, register, reportPlaybackFailure, setPlaybackError, elementOwnsSourceRef };
      if (prepared) {
        startNativeSource({
          ...sourceBase, audioUrl, loadActivity, rebase, setHlsAudio, hlsInstanceRef, pendingSourceSwitchRef, retryPositionMsRef,
          startPositionMsRef, preferredAudioTrackRef, refreshStreamRef, hls: isHls, useWebPlayer: () => onNativeRefused?.(),
        }, prepared);
      } else if (isHls) {
        await startHlsSource({
          ...sourceBase, audioUrl, loadActivity, rebase, setHlsAudio, hlsInstanceRef, pendingSourceSwitchRef, retryPositionMsRef,
          startPositionMsRef, preferredAudioTrackRef, refreshStreamRef,
        });
      } else if (isDash) {
        await startDashSource(sourceBase);
      } else {
        elementOwnsSourceRef.current = true;
        video.src = streamRequestUrl(sessionId, streamUrl);
      }
    }).catch((error) => {
      if (cancelled) return;
      log.error("player:load", `[${traceId} +${Math.round(performance.now() - traceStartedAt)}ms] playback setup failed at header/subtitle/player initialization:`, error);
      setPlaybackError(error instanceof Error ? error.message : "playback setup failed");
    });

    return () => {
      cancelled = true;
      trace(`teardown; stage=${firstFrameLoggedRef.current ? "playing" : "not-playing"}`);
      // A superseded player instance may still own outstanding network requests. Distinguish that
      // from a stream that independently failed so logs don't misdiagnose user-driven switches.
      (source as StreamHandle | null)?.stopTimers();
      if (playbackTimeoutRef.current !== null) clearTimeout(playbackTimeoutRef.current);
      playbackTimeoutRef.current = null;
      if (playbackTraceRef.current?.id === traceId) playbackTraceRef.current = null;
      leftRef.current = { url: link.url, native, seconds: Number.isFinite(video.currentTime) ? video.currentTime : 0 };
      (source as StreamHandle | null)?.destroy();
      prepared?.element.release();
      if (headerSessionId) void hibiki.player.unregisterHeaders(headerSessionId);
      for (const sessionId of subtitleSessionIds) void hibiki.player.unregisterHeaders(sessionId);
    };
  }, [link, armPlaybackTimeout, playbackRetryKey, native]);

  // A file the element plays by itself (MP4) keeps its connection open for as long as the element
  // is alive, which is until some later garbage collection - not until it leaves the page. Chromium
  // opens six per host, so the seventh episode in a row waited for that to happen (13 s seen).
  // Only when the player goes away: a switch of stream replaces the source itself, and emptying the
  // element before that would blank the picture it keeps meanwhile. After the cleanup above, which
  // already leaves nothing behind for hls.js and dash.js.
  useEffect(() => {
    const video = videoRef.current;
    return () => {
      if (!video?.getAttribute("src")) return;
      video.removeAttribute("src");
      video.load();
    };
  }, [videoRef]);
}
