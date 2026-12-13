// Openings and endings: which segments the stream has (its own, or AniSkip's when it has none), which
// one the playhead is in, the skip button's countdown, and skipping / dismissing it. The player's
// timeupdate handler calls checkActiveSegment; the load gate reads segmentsRef. Log scope: player:skip.
import { useCallback, useEffect, useRef, useState, type RefObject } from "react";
import type { PlayerLink, VideoSegment } from "@shared/types";
import { hasOwnSkipSegments } from "@/lib/skipTimes";
import { log } from "@/lib/log";
import { segmentKey } from "../playerUtils";

export function useSkipSegments({ link, videoRef, fetchSkipTimes, playing, buffering, autoSkipSegments, skipCountdownSeconds }: {
  link: PlayerLink | undefined;
  videoRef: RefObject<HTMLVideoElement | null>;
  /** Openings/endings from elsewhere (AniSkip) for a link that marks none, once its length is known. */
  fetchSkipTimes?: (durationMs: number) => Promise<VideoSegment[]>;
  playing: boolean;
  buffering: boolean;
  autoSkipSegments: boolean;
  /** Where the countdown starts: the auto-skip delay, or the skip button's timeout. */
  skipCountdownSeconds: number;
}) {
  const fetchSkipTimesRef = useRef(fetchSkipTimes);
  fetchSkipTimesRef.current = fetchSkipTimes;
  // Openings/endings AniSkip gave for the stream playing (by URL), used when the link has none.
  const [fetchedSegments, setFetchedSegments] = useState<{ url: string; segments: VideoSegment[] } | null>(null);
  const segments = hasOwnSkipSegments(link?.segments)
    ? link?.segments
    : fetchedSegments && fetchedSegments.url === link?.url ? fetchedSegments.segments : link?.segments;
  // Read by the timeupdate handler and the load gate, which live per stream, not per render.
  const segmentsRef = useRef(segments);
  segmentsRef.current = segments;
  // The skip button (see PlayerSkipSegmentOverlay below) - not the auto-skip toggle itself, which
  // only decides what happens once the countdown below reaches zero.
  const [activeSegment, setActiveSegment] = useState<VideoSegment | null>(null);
  const [skipCountdown, setSkipCountdown] = useState<number>(skipCountdownSeconds);
  const [dismissedSegmentKey, setDismissedSegmentKey] = useState<string | null>(null);
  const activeSegmentKeyRef = useRef<string | null>(null);
  /** Called on every timeupdate: works out which opening/ending (if any) the playhead is inside
   * and updates the active segment only when that changes (entering/leaving one), not every tick. */
  const checkActiveSegment = (nowMs: number) => {
    const segment = segmentsRef.current?.find((s) => (s.type === "OPENING" || s.type === "ENDING") && nowMs >= s.startMs && nowMs < s.endMs) ?? null;
    const key = segment ? segmentKey(segment) : null;
    if (key !== activeSegmentKeyRef.current) {
      activeSegmentKeyRef.current = key;
      setActiveSegment(segment);
      setSkipCountdown(skipCountdownSeconds);
    }
  };

  // A new episode's segments start from a clean slate - a dismissed key from the previous episode
  // has no business suppressing this one's button, even in the unlikely case the keys collide.
  // Keyed on the URL, not the `link` object itself - selectPlayerLink() (WatchPage) rebuilds that
  // object on every render even for the same episode, which would otherwise reset this on every
  // unrelated re-render (a progress-query refetch, ...), not just on an actual episode change.
  useEffect(() => {
    activeSegmentKeyRef.current = null;
    setActiveSegment(null);
    setDismissedSegmentKey(null);
  }, [link?.url]);

  // A link without its own opening/ending asks for AniSkip's once the episode's length is known
  // (the length tells AniSkip which cut of the episode the times must fit). See lib/skipTimes.ts
  // for when it does not ask at all (data saver). The episode list can arrive after the stream: the
  // ask waits for it (canFetchSkipTimes) rather than being missed.
  const canFetchSkipTimes = !!fetchSkipTimes;
  useEffect(() => {
    const video = videoRef.current;
    const url = link?.url;
    if (!video || !url || hasOwnSkipSegments(link?.segments) || !fetchSkipTimesRef.current) return;
    let cancelled = false;
    let asked = false;
    const ask = () => {
      if (asked || cancelled || !Number.isFinite(video.duration) || video.duration <= 0) return;
      asked = true;
      void fetchSkipTimesRef.current?.(video.duration * 1000)
        .then((found) => {
          if (cancelled || found.length === 0) return;
          log.info("player:skip", `skip times from AniSkip: ${found.map((s) => `${s.type} ${Math.round(s.startMs / 1000)}-${Math.round(s.endMs / 1000)}s`).join(", ")}`);
          setFetchedSegments({ url, segments: found });
        })
        .catch(() => undefined);
    };
    ask();
    video.addEventListener("durationchange", ask);
    video.addEventListener("loadedmetadata", ask);
    return () => {
      cancelled = true;
      video.removeEventListener("durationchange", ask);
      video.removeEventListener("loadedmetadata", ask);
    };
  }, [link?.url, canFetchSkipTimes]);

  // Mirrors Android's PlayerSkipSegmentOverlay/SKIP_SEGMENT_COUNTDOWN_SECONDS: the button (and its
  // countdown) is shown for every OPENING/ENDING segment regardless of the auto-skip setting - that
  // setting only decides what happens once the countdown reaches zero (jump automatically vs. just
  // let the button quietly disappear), so a title with segment data but auto-skip turned off still
  // gets a clickable "Пропустить" button instead of nothing at all.
  // A new segment starts the countdown from the top; pausing (or the stream stalling) only holds it,
  // so it carries on from where it was - it counts seconds of the episode, not of the clock. It used
  // to run on while paused, and an auto-skip jumped a paused video past the opening.
  const activeSegmentKey = activeSegment ? segmentKey(activeSegment) : null;
  useEffect(() => {
    if (activeSegmentKey && dismissedSegmentKey !== activeSegmentKey) setSkipCountdown(skipCountdownSeconds);
  }, [activeSegmentKey, dismissedSegmentKey, skipCountdownSeconds]);
  const skipCountdownRunning = playing && !buffering;
  useEffect(() => {
    if (!activeSegment || !skipCountdownRunning) return;
    const key = segmentKey(activeSegment);
    if (dismissedSegmentKey === key) return;
    const interval = setInterval(() => {
      setSkipCountdown((seconds) => {
        if (seconds > 1) return seconds - 1;
        clearInterval(interval);
        if (autoSkipSegments) {
          const video = videoRef.current;
          if (video) video.currentTime = activeSegment.endMs / 1000;
        }
        setDismissedSegmentKey(key);
        return 0;
      });
    }, 1000);
    return () => clearInterval(interval);
  }, [activeSegment, dismissedSegmentKey, autoSkipSegments, skipCountdownRunning]);

  const skipSegmentNow = useCallback(() => {
    if (!activeSegment) return;
    const video = videoRef.current;
    if (video) video.currentTime = activeSegment.endMs / 1000;
    setDismissedSegmentKey(segmentKey(activeSegment));
  }, [activeSegment]);

  const dismissSegmentPrompt = useCallback(() => {
    if (!activeSegment) return;
    setDismissedSegmentKey(segmentKey(activeSegment));
  }, [activeSegment]);
  return { segmentsRef, activeSegment, skipCountdown, dismissedSegmentKey, checkActiveSegment, skipSegmentNow, dismissSegmentPrompt };
}
