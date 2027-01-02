// A stream that never starts (the startup / buffering timeout) and a stream that fails: both move on
// to the parent's fallback link with the same switch bookkeeping, or say it failed. Log scope: player:load.
import { useCallback, useRef, type Dispatch, type RefObject, type SetStateAction } from "react";
import type { TFunction } from "i18next";
import type { PlayerLink } from "@shared/types";
import type { LoadActivity } from "@/lib/loadActivity";
import { log } from "@/lib/log";
import { stallVerdict, streamKey } from "../streamPolicy";
import type { PendingSourceSwitch, PlaybackTrace } from "../types";
import { formatTime } from "../playerUtils";

const PLAYBACK_LOAD_TIMEOUT_MS = 15_000;
// A stream that trickles is waited for this many windows in a row without one more second to play - a
// minute, several times what a segment lasts - before it counts as dead.
const MAX_WINDOWS_WITHOUT_BUFFER = 4;

/** How far the element could play, in seconds. */
function bufferedUntil(video: HTMLVideoElement | null): number {
  const ranges = video?.buffered;
  return ranges?.length ? ranges.end(ranges.length - 1) : 0;
}

export function usePlaybackRecovery({ videoRef, link, t, playbackFailureRef, playbackTraceRef, pendingSourceSwitchRef, frozenDisplayRef, setPlaybackError, setBuffering, setSwitchingSource }: {
  videoRef: RefObject<HTMLVideoElement | null>;
  link: PlayerLink | undefined;
  t: TFunction;
  playbackFailureRef: RefObject<((link: PlayerLink, reason: string) => boolean) | undefined>;
  playbackTraceRef: RefObject<PlaybackTrace | null>;
  pendingSourceSwitchRef: RefObject<PendingSourceSwitch | null>;
  frozenDisplayRef: RefObject<{ time: number; duration: number } | null>;
  setPlaybackError: Dispatch<SetStateAction<string | null>>;
  setBuffering: Dispatch<SetStateAction<boolean>>;
  setSwitchingSource: Dispatch<SetStateAction<boolean>>;
}) {
  const playbackTimeoutRef = useRef<number | null>(null);
  // The current link and the failure fallback, for the startup timeout below (which is set up
  // before either exists in this function, and fires long after the render that armed it).
  const timeoutLinkRef = useRef<PlayerLink | null>(null);
  timeoutLinkRef.current = link ?? null;
  const timeoutFallbackRef = useRef<((failedLink: PlayerLink, reason: string) => boolean) | null>(null);
  // Bytes the current stream has received, for telling a slow stream from a dead one below.
  const loadActivityRef = useRef<LoadActivity | null>(null);
  // `starvedWindows`: windows already waited through with bytes coming and nothing more to play.
  const arm = useCallback((stage: "startup" | "buffering", starvedWindows: number) => {
    if (playbackTimeoutRef.current !== null) clearTimeout(playbackTimeoutRef.current);
    const activity = loadActivityRef.current;
    const bytesAtArm = activity?.bytes() ?? 0;
    const bufferedAtArm = bufferedUntil(videoRef.current);
    playbackTimeoutRef.current = window.setTimeout(() => {
      playbackTimeoutRef.current = null;
      const video = videoRef.current;
      // Seen on mobile data: a stream still downloading, only slowly, was switched away from as if
      // it had hung - and the next quality/player then started from nothing on the same slow link.
      // Anything at all arriving in the last window means the stream is alive; keep waiting. Only
      // a window with not a single byte counts as the stream having given nothing - or a minute of
      // bytes that never add up to a piece that plays. Paused by the person, nothing is missing.
      const bytesArrived = !!activity && activity === loadActivityRef.current && activity.bytes() > bytesAtArm;
      const canPlayNow = !!video && video.readyState >= HTMLMediaElement.HAVE_FUTURE_DATA;
      const idle = bufferedUntil(video) > bufferedAtArm || canPlayNow || (stage === "buffering" && !!video?.paused) ? 0 : starvedWindows + 1;
      const starved = bytesArrived && idle >= MAX_WINDOWS_WITHOUT_BUFFER;
      const verdict = stallVerdict(stage, bytesArrived, !!video && (!video.paused || canPlayNow), starved);
      if (verdict === "wait") {
        const received = Math.round((activity!.bytes() - bytesAtArm) / 1024);
        playbackTraceRef.current?.write(`still loading slowly (${received} KB in the last ${PLAYBACK_LOAD_TIMEOUT_MS / 1000}s); waiting instead of a ${stage} timeout`);
        arm(stage, idle);
        return;
      }
      // Network startup can outlive the timeout even after the browser has enough data to play.
      // Don't leave a stale fatal overlay on top of media that's already healthy.
      if (verdict === "healthy") {
        setPlaybackError(null);
        setBuffering(false);
        return;
      }
      const trace = playbackTraceRef.current;
      if (trace) trace.write(`playback ${stage} timeout after ${PLAYBACK_LOAD_TIMEOUT_MS}ms`, trace.snapshot?.() ?? {});
      else log.error("player:load", `playback ${stage} timeout after ${PLAYBACK_LOAD_TIMEOUT_MS}ms`);
      // A stream that never starts is as dead as one that errors: a CDN node can hand out the
      // playlist and then never answer for a single segment (Kodik's nova.cloud.solodcdn.com did,
      // the request failing only half a minute later). Move on to the next quality / player the
      // same way an error does, and only say it failed when there is nothing left to try.
      const stalled = timeoutLinkRef.current;
      if ((stage === "startup" || starved) && stalled && timeoutFallbackRef.current?.(stalled, starved ? "playback starved" : "playback startup timeout")) return;
      setPlaybackError(stage === "buffering"
        ? t("common.playbackBufferTimeout", { time: formatTime(video?.currentTime ?? 0) })
        : t("common.playbackTimeout"));
      setBuffering(false);
      // A switch that never finishes shouldn't leave the clock frozen at wherever it started
      // forever - once it's given up, the element's own (however broken) state is more honest.
      frozenDisplayRef.current = null;
    }, PLAYBACK_LOAD_TIMEOUT_MS);
  }, [t]);
  const armPlaybackTimeout = useCallback((stage: "startup" | "buffering") => arm(stage, 0), [arm]);
  // A stream failure (hls.js fatal error, dash.js error, the <video> element's own "error" event -
  // see the three call sites below) asking the parent for a fallback link used to skip straight to
  // that ask, with none of beginSourceSwitch's own bookkeeping: `link` still changed once the
  // parent answered, tearing down this stream and setting up the fallback same as any other switch,
  // but with no pendingSourceSwitchRef/frozenDisplayRef set up to go with it. onLoadedMetadata had
  // nothing telling it to resume at the failure's position (so a fallback silently restarted the
  // episode from 0 instead of picking up where the dead stream left off), and the clock/seek bar
  // just went on displaying the failed stream's last real currentTime forever - not frozen by
  // design, just never updated again, on a "playing" video that was, from this component's own
  // point of view, invisible: hls.js/dash.js/<video> were all mid-teardown, so nothing was left to
  // fire further timeupdate events into this stream's now-abandoned state. Reading straight off the
  // <video> element here (never through the `currentTime`/`duration` state) keeps this callback as
  // stable as it already was - those two tick on every frame of playback, and this same identity is
  // part of the source-setup effect's own dependency array below.
  const reportPlaybackFailure = useCallback(
    (failedLink: PlayerLink, reason: string): boolean => {
      const handled = playbackFailureRef.current?.(failedLink, reason) ?? false;
      if (handled) {
        const video = videoRef.current;
        const position = video && Number.isFinite(video.currentTime) ? video.currentTime : 0;
        const mediaDuration = video && Number.isFinite(video.duration) ? video.duration : 0;
        const resume = video ? !video.paused : true;
        pendingSourceSwitchRef.current = { from: streamKey(failedLink) ?? null, position, resume };
        frozenDisplayRef.current = { time: position, duration: mediaDuration };
        // Same as beginSourceSwitch: stop the dying stream itself, rather than leaving it running
        // (silently, off both the visible frame and the frozen clock above it) until the replacement
        // is ready to take over.
        video?.pause();
        setSwitchingSource(true);
        armPlaybackTimeout("startup");
      }
      return handled;
    },
    [armPlaybackTimeout],
  );
  timeoutFallbackRef.current = reportPlaybackFailure;
  return { armPlaybackTimeout, reportPlaybackFailure, playbackTimeoutRef, loadActivityRef };
}
