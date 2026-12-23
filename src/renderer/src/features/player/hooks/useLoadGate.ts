// Log scope: player:gate.
import { useEffect, type RefObject } from "react";
import type Hls from "hls.js";
import type { PlayerLink, VideoSegment } from "@shared/types";
import { log } from "@/lib/log";
import { bufferedEnd, setLoadHold, skipHoldPoint, skipMarginSeconds } from "../loadGate";
import { segmentKey } from "../playerUtils";
import { nativeVideoOf } from "../source/nativeVideo";

export function useLoadGate({ videoRef, link, hlsInstanceRef, segmentsRef, autoSkipSegments, autoSkipDelaySeconds, dismissedSegmentKey }: {
  videoRef: RefObject<HTMLVideoElement | null>;
  link: PlayerLink | undefined;
  hlsInstanceRef: RefObject<Hls | null>;
  segmentsRef: RefObject<VideoSegment[] | undefined>;
  autoSkipSegments: boolean;
  autoSkipDelaySeconds: number;
  dismissedSegmentKey: string | null;
}): void {
  // The link object is rebuilt on unrelated re-renders (see the [link?.url] effect above); its
  // segments are read through a ref so the effect below runs per stream, not per render.
  const linkSegmentsRef = segmentsRef;
  // Traffic: with auto-skip on, hls.js stops a few seconds into an opening/ending instead of
  // downloading all of it only to jump over it, and starts again once the jump happens - or right
  // away when "Watch" is pressed (the segment is then dismissed, so nothing holds it). A paused
  // episode stops loading after a few seconds too. HLS only: that is where the bytes are and
  // where loading can be paused; a DASH or file stream plays as before. See loadGate.ts.
  useEffect(() => {
    const video = videoRef.current;
    if (!video || !link?.url) return;
    // hls.js, or the phone's mpv.
    const loader = () => nativeVideoOf(video)?.loader ?? hlsInstanceRef.current;
    const PAUSE_HOLD_MS = 10_000;
    const margin = skipMarginSeconds(autoSkipDelaySeconds);
    let pausedAt: number | null = video.paused ? Date.now() : null;
    const note = (message: string) => log.info("player:gate", message);
    const evaluate = () => {
      const hls = loader();
      if (!hls) return;
      const now = video.currentTime;
      const holdAt = autoSkipSegments
        ? skipHoldPoint(linkSegmentsRef.current, now, margin, (segment) => segmentKey(segment) === dismissedSegmentKey)
        : null;
      // Held only once the buffer has actually reached the stop point - before that, loading runs.
      setLoadHold(hls, "skip", holdAt !== null && now < holdAt && bufferedEnd(video) >= holdAt, now, note);
      setLoadHold(hls, "pause", pausedAt !== null && Date.now() - pausedAt >= PAUSE_HOLD_MS, now, note);
    };
    let pauseTimer: number | undefined;
    const countPause = () => {
      pausedAt = Date.now();
      window.clearTimeout(pauseTimer);
      pauseTimer = window.setTimeout(evaluate, PAUSE_HOLD_MS + 50);
    };
    const onPause = countPause;
    const onPlay = () => { pausedAt = null; window.clearTimeout(pauseTimer); evaluate(); };
    // Looking for a place while paused: the picture there has to load, so the pause counts anew.
    const onSeeking = () => { if (video.paused) countPause(); };
    if (video.paused) countPause();
    video.addEventListener("seeking", onSeeking);
    const events = ["timeupdate", "progress", "seeking", "seeked"] as const;
    for (const name of events) video.addEventListener(name, evaluate);
    video.addEventListener("pause", onPause);
    video.addEventListener("play", onPlay);
    const timer = window.setInterval(evaluate, 15_000);
    evaluate();
    return () => {
      for (const name of events) video.removeEventListener(name, evaluate);
      video.removeEventListener("pause", onPause);
      video.removeEventListener("play", onPlay);
      video.removeEventListener("seeking", onSeeking);
      window.clearTimeout(pauseTimer);
      window.clearInterval(timer);
      // Whatever held loading here no longer applies (another segment state, auto-skip turned off,
      // another stream): the next run decides afresh, starting from loading.
      const hls = loader();
      if (hls) {
        setLoadHold(hls, "skip", false, video.currentTime, note);
        setLoadHold(hls, "pause", false, video.currentTime, note);
      }
    };
  }, [link?.url, autoSkipSegments, autoSkipDelaySeconds, dismissedSegmentKey]);
}
