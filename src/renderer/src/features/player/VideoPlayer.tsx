import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import type Hls from "hls.js";
import { stallVerdict } from "./streamPolicy";
import type { Episode, PlayerLink, VideoSegment } from "@shared/types";
import { audioTrackOptions, pickLinkForAudioTrack, pickLinkForDimension, pickLinkForQuality, playerOptions, qualityOptions, translationOptions } from "@/lib/playerLinks";
import type { LoadActivity } from "@/lib/loadActivity";
import { hibiki } from "@/lib/hibiki";
import { cn } from "@/lib/cn";
import { log } from "@/lib/log";
import { usePlayerPrefsStore } from "@/stores/playerPrefsStore";
import { isMobile, useBackHandler } from "@/lib/mobile";
import { bufferedEnd, setLoadHold, skipHoldPoint, skipMarginSeconds } from "./loadGate";
import { useSleepTimerStore } from "./sleepTimer";
import { attachStableVolume } from "./stableVolume";
import { isWebGpuAvailable, startUpscaler, type UpscalerState } from "./upscaler";
import { useSubtitles } from "./hooks/useSubtitles";
import { useKeyboardShortcuts } from "./hooks/useKeyboardShortcuts";
import { useControlsVisibility } from "./hooks/useControlsVisibility";
import { useSkipSegments } from "./hooks/useSkipSegments";
import { useThumbnailCapture } from "./hooks/useThumbnailCapture";
import { useStreamSource } from "./hooks/useStreamSource";
import { usePointerHold } from "./hooks/usePointerHold";
import { usePinchZoom } from "./hooks/usePinchZoom";
import { useMobileTaps } from "./hooks/useMobileTaps";
import { useVideoEvents } from "./hooks/useVideoEvents";
import { useFullscreenAndPip } from "./hooks/useFullscreenAndPip";
import { FLASH_DURATION_MS, SEEK_ACCUMULATION_WINDOW_MS } from "./constants";
import { logPlayRequestFailure, segmentKey, formatTime, pipLabels } from "./playerUtils";
import { PlayerSwitchToast, StreakToast } from "./overlays";
import { EpisodeListPanel, EpisodeListSkeleton } from "./EpisodeListPanel";
import { PlayerSettingsMenu } from "./menu/PlayerSettingsMenu";
import { UpscaleNotice } from "./ui/UpscaleNotice";
import { SubtitleOverlay } from "./ui/SubtitleOverlay";
import { PlayerFeedback } from "./ui/PlayerFeedback";
import { PlaybackStatus } from "./ui/PlaybackStatus";
import { SkipPrompt } from "./ui/SkipPrompt";
import { TopBar } from "./ui/TopBar";
import { DesktopControls } from "./ui/DesktopControls";
import { MobileControls, MobileTopActions } from "./ui/MobileControls";

interface VideoPlayerProps {
  // Optional, and that is the point: while the parent is still working out *which* link to play
  // (resolving a remembered EMBED pick - see the watch route's preferencePending) there is no link
  // yet, but the chrome around it must still be on screen. Rendering a bare full-screen spinner
  // there instead used to lock the user out completely: pick a player that resolves slowly or not
  // at all, and the settings menu needed to pick a different one was never mounted, so there was
  // no way back short of clearing the saved preference from outside the app.
  link?: PlayerLink;
  // The other links this episode could also play through - lets the in-player settings menu
  // offer a manual "Player"/"Quality" pick instead of always silently taking `link` as given.
  availableLinks?: PlayerLink[];
  // Playing a downloaded copy rather than a live stream - there's nothing to actually switch to
  // (the file on disk is the file on disk), so the settings menu's quality row shows what it is
  // but doesn't let you tap into a picker for it (see PlayerSettingsMenu's `qualityLocked`).
  offlinePlayback?: boolean;
  // The title's other dubs (its PlaybackGroups), so the settings menu can switch dub without
  // leaving the player - the per-link "translation" row below only ever covers the alternatives
  // *inside* the current group, and most sources put each dub in a group of its own, which left
  // the menu with no dub row at all.
  dubOptions?: { id: string; title: string }[];
  selectedDubId?: string;
  // Switches to the same episode under another dub - navigation, so the watch route owns it.
  onSelectDub?: (groupId: string) => void;
  sourceSwitching?: boolean;
  // The episode has links but none this player can play (an unsupported/unresolvable player page) -
  // said out loud over the still-reachable chrome instead of a spinner that never ends.
  unplayable?: boolean;
  /** Why: "failed" - the player page could not be turned into a stream (its site is down, blocked or changed), which a retry may fix; "unsupported" - none of the links is something this player can play. */
  unplayableReason?: "failed" | "unsupported";
  /** Asks again for the stream of the pick that failed. */
  onRetryUnplayable?: () => void;
  onSelectLink?: (link: PlayerLink) => void;
  /** The audio track remembered for this title (an HLS stream's own), tried before the link's. */
  preferredAudioTrack?: string | null;
  /** An audio track picked inside an HLS stream, to remember for the next episodes. */
  onAudioTrackPicked?: (label: string) => void;
  /** Openings/endings from elsewhere (AniSkip) for a link that marks none, once its length is known. */
  fetchSkipTimes?: (durationMs: number) => Promise<VideoSegment[]>;
  onPlaybackFailure?: (link: PlayerLink, reason: string) => boolean;
  /** A freshly issued link to the same stream as `link` (same player, dub, quality), for renewing an
   * expired CDN token mid-play - or null when there is none worth trying. */
  onRefreshStream?: (link: PlayerLink) => Promise<PlayerLink | null>;
  startPositionMs?: number;
  onProgress?: (positionMs: number, durationMs: number) => void;
  onPlayStateChange?: (playing: boolean) => void;
  // Fired with a JPEG data URL of the current frame whenever playback pauses, and once more right
  // as this episode is being left (episode switch or navigating away) - see the history page,
  // which shows it instead of a generic poster so each entry reads as "the moment you stopped".
  onCaptureThumbnail?: (dataUrl: string) => void;
  title: string;
  episodeLabel: string;
  onBack: () => void;
  onPrevEpisode?: () => void;
  onNextEpisode?: () => void;
  onOpenEpisodes?: () => void;
  episodesLoading?: boolean;
  // The current group's full episode list, so the in-player episode picker can jump straight to
  // any of them - not just the immediate neighbors onPrevEpisode/onNextEpisode cover.
  episodes?: Episode[];
  currentEpisodeId?: string;
  onSelectEpisode?: (episodeId: string) => void;
  // Set for a few seconds right when the streak count just went up mid-episode - see StreakToast.
  streakToast?: { current: number; best: number } | null;
  // Set for a few seconds right after handlePlaybackFailure silently swaps to a fallback link - see
  // PlayerSwitchToast. Silent auto-recovery used to look, from the outside, indistinguishable from
  // the episode just randomly changing player/quality on its own.
  playerSwitchToast?: { fromLabel: string; toLabel: string } | null;
}

const PLAYBACK_LOAD_TIMEOUT_MS = 15_000;
// What a CDN answers a request whose signed URL has expired.

export function VideoPlayer({ link, availableLinks, offlinePlayback, dubOptions, selectedDubId, onSelectDub, sourceSwitching, unplayable, unplayableReason, onRetryUnplayable, onSelectLink, preferredAudioTrack, onAudioTrackPicked, fetchSkipTimes, onPlaybackFailure, onRefreshStream, startPositionMs, onProgress, onPlayStateChange, onCaptureThumbnail, title, episodeLabel, onBack, onPrevEpisode, onNextEpisode, onOpenEpisodes, episodesLoading, episodes, currentEpisodeId, onSelectEpisode, streakToast, playerSwitchToast }: VideoPlayerProps) {
  const { t } = useTranslation();
  // Held in a ref, deliberately not read as a prop from inside the effects below. Both the source
  // setup and the media-element wiring would otherwise have to list it as a dependency, and the
  // watch route rebuilds this callback whenever its own inputs change - which would tear down and
  // re-attach hls.js mid-episode, snapping playback back to the last saved checkpoint. Same
  // reasoning the comments on `link`, onProgress and onNextEpisode already spell out.
  const playbackFailureRef = useRef(onPlaybackFailure);
  playbackFailureRef.current = onPlaybackFailure;
  // Same reasoning: read when the manifest is parsed, never a reason to rebuild the stream.
  const preferredAudioTrackRef = useRef(preferredAudioTrack);
  preferredAudioTrackRef.current = preferredAudioTrack;
  const refreshStreamRef = useRef(onRefreshStream);
  refreshStreamRef.current = onRefreshStream;
  // Which of the three load paths below ends up owning the <video> element's source - read by the
  // element's own "error" handler, which must stay silent while a library is driving playback and
  // reporting its own (richer) errors.
  const elementOwnsSourceRef = useRef(false);
  const autoSkipSegments = usePlayerPrefsStore((s) => s.autoSkipSegments);
  const setAutoSkipSegments = usePlayerPrefsStore((s) => s.setAutoSkipSegments);
  const autoPlayNextEpisode = usePlayerPrefsStore((s) => s.autoPlayNextEpisode);
  const setAutoPlayNextEpisode = usePlayerPrefsStore((s) => s.setAutoPlayNextEpisode);
  const playbackSpeed = usePlayerPrefsStore((s) => s.playbackSpeed);
  const showRemainingTime = usePlayerPrefsStore((s) => s.showRemainingTime);
  const toggleRemainingTime = usePlayerPrefsStore((s) => s.toggleRemainingTime);
  const setPlaybackSpeed = usePlayerPrefsStore((s) => s.setPlaybackSpeed);
  const autoSkipDelaySeconds = usePlayerPrefsStore((s) => s.autoSkipDelaySeconds);
  const skipButtonTimeoutSeconds = usePlayerPrefsStore((s) => s.skipButtonTimeoutSeconds);
  const storedVolume = usePlayerPrefsStore((s) => s.volume);
  const storedMuted = usePlayerPrefsStore((s) => s.muted);
  const setStoredVolume = usePlayerPrefsStore((s) => s.setVolume);
  // Only one of the two is ever actually the countdown in play at a time - which one depends on
  // autoSkipSegments (see the effects below), not something the button itself chooses.
  const skipCountdownSeconds = autoSkipSegments ? autoSkipDelaySeconds : skipButtonTimeoutSeconds;
  const [settingsOpen, setSettingsOpen] = useState(false);
  const settingsRef = useRef<HTMLDivElement>(null);
  const containerRef = useRef<HTMLDivElement>(null);
  const videoRef = useRef<HTMLVideoElement>(null);
  // --- subtitles (hooks/useSubtitles.ts) ---
  const {
    subtitleOptions,
    selectedSubtitleId,
    setSelectedSubtitleId,
    subtitleFileInputRef,
    addCustomSubtitleFile,
    selectedSubtitleDelay,
    subtitleDelayNotice,
    selectedSubtitleIdRef,
    changeSubtitleDelay,
    activeSubtitleLines,
  } = useSubtitles({ link, videoRef });
  const subtitleOffset = usePlayerPrefsStore((s) => s.subtitleOffset);
  const subtitleOffsetX = usePlayerPrefsStore((s) => s.subtitleOffsetX);
  const subtitleStyle = usePlayerPrefsStore((s) => s.subtitleStyle);
  const setSubtitlePosition = usePlayerPrefsStore((s) => s.setSubtitlePosition);
  // Dragged live in component state during the gesture (writing straight to the persisted store on
  // every pointermove would hit localStorage synchronously each time - zustand's persist has no
  // throttling), committed to the real store only once, on pointerup.
  const subtitleDragRef = useRef<{ pointerId: number; startX: number; startY: number; startOffset: number; startOffsetX: number } | null>(null);
  const [draggingSubtitle, setDraggingSubtitle] = useState<{ y: number; x: number } | null>(null);
  // Where the box is drawn right now - above the controls bar while that is up (see subtitleBottom
  // below) - which is where a drag has to start from, or the box would jump on the first move.
  const subtitleBottomRef = useRef(subtitleOffset);
  // The line held when the drag began. A line ends every few seconds, often with a gap before the
  // next one: the box used to unmount right under the finger and the drag died with it. While a
  // drag lasts the box stays, showing the current line or, between lines, the one taken hold of.
  const draggedLinesRef = useRef<string[]>([]);
  const onSubtitleDragStart = (e: React.PointerEvent) => {
    e.stopPropagation();
    // No text selection, no click-through to the picture underneath; the touch side of the same
    // thing is the box's touch-none (a pan the browser claims ends the drag with pointercancel).
    e.preventDefault();
    (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
    const startOffset = subtitleBottomRef.current;
    subtitleDragRef.current = { pointerId: e.pointerId, startX: e.clientX, startY: e.clientY, startOffset, startOffsetX: subtitleOffsetX };
    setDraggingSubtitle({ y: startOffset, x: subtitleOffsetX });
    draggedLinesRef.current = activeSubtitleLines;
  };
  const onSubtitleDragMove = (e: React.PointerEvent) => {
    const drag = subtitleDragRef.current;
    if (!drag || drag.pointerId !== e.pointerId) return;
    const containerHeight = containerRef.current?.clientHeight ?? 1;
    const containerWidth = containerRef.current?.clientWidth ?? 1;
    // Half of what's left once the box's own width is taken out - it may reach either edge, never
    // leave the player.
    const maxX = Math.max(0, (containerWidth - (e.currentTarget as HTMLElement).offsetWidth) / 2);
    // Screen Y grows downward, `bottom` grows upward - moving the pointer up must increase it.
    setDraggingSubtitle({
      y: Math.min(containerHeight * 0.85, Math.max(0, drag.startOffset + (drag.startY - e.clientY))),
      x: Math.min(maxX, Math.max(-maxX, drag.startOffsetX + (e.clientX - drag.startX))),
    });
  };
  const onSubtitleDragEnd = (e: React.PointerEvent) => {
    const drag = subtitleDragRef.current;
    if (!drag || drag.pointerId !== e.pointerId) return;
    subtitleDragRef.current = null;
    if (draggingSubtitle) setSubtitlePosition(draggingSubtitle.y, draggingSubtitle.x);
    setDraggingSubtitle(null);
  };
  const [episodeListOpen, setEpisodeListOpen] = useState(false);
  const episodeListRef = useRef<HTMLDivElement>(null);

  // Stable volume (Settings in the player's menu): the element's sound through a compressor.
  const stableVolume = usePlayerPrefsStore((s) => s.stableVolume);
  useEffect(() => {
    const video = videoRef.current;
    if (!video) return;
    return attachStableVolume(video, stableVolume);
  }, [stableVolume]);

  // Sleep timer: when the chosen minutes run out, playback pauses. One that ran out while no
  // episode was playing just ends - it never stops the next episode the moment it starts.
  const sleepEndsAt = useSleepTimerStore((s) => s.endsAt);
  useEffect(() => {
    if (sleepEndsAt === null) return;
    const remaining = sleepEndsAt - Date.now();
    if (remaining <= 0) {
      useSleepTimerStore.getState().clear();
      return;
    }
    const timer = window.setTimeout(() => {
      videoRef.current?.pause();
      log.info("player:sleep", "sleep timer: paused");
      useSleepTimerStore.getState().clear();
    }, remaining);
    return () => window.clearTimeout(timer);
  }, [sleepEndsAt]);
  const playbackStartedAtRef = useRef(0);
  const firstFrameLoggedRef = useRef(false);
  const playbackTraceRef = useRef<{ id: string; write: (message: string, ...details: unknown[]) => void; snapshot?: () => unknown } | null>(null);
  const playbackTimeoutRef = useRef<number | null>(null);
  const seekBarRef = useRef<HTMLDivElement>(null);

  const [playing, setPlaying] = useState(true);
  const [buffering, setBuffering] = useState(true);
  // A source change is a deliberate loading transition, not ordinary buffering. Keep the old
  // frame paused under the loading veil while an EMBED resolver works, then carry both the exact
  // position and the user's play/pause intent over to the replacement stream.
  const [switchingSource, setSwitchingSource] = useState(false);
  const pendingSourceSwitchRef = useRef<{ fromUrl: string | null; position: number; resume: boolean } | null>(null);
  const [playbackError, setPlaybackError] = useState<string | null>(null);
  const [playbackRetryKey, setPlaybackRetryKey] = useState(0);
  const retryPositionMsRef = useRef<number | null>(null);
  // Read by the source-setup effect, which must not re-run (and reload the stream) when the saved
  // position it started from changes underneath it.
  const startPositionMsRef = useRef(startPositionMs);
  startPositionMsRef.current = startPositionMs;
  // The current link and the failure fallback, for the startup timeout below (which is set up
  // before either exists in this function, and fires long after the render that armed it).
  const timeoutLinkRef = useRef<PlayerLink | null>(null);
  timeoutLinkRef.current = link ?? null;
  const timeoutFallbackRef = useRef<((failedLink: PlayerLink, reason: string) => boolean) | null>(null);
  // Bytes the current stream has received, for telling a slow stream from a dead one below.
  const loadActivityRef = useRef<LoadActivity | null>(null);
  const armPlaybackTimeout = useCallback((stage: "startup" | "buffering") => {
    if (playbackTimeoutRef.current !== null) clearTimeout(playbackTimeoutRef.current);
    const activity = loadActivityRef.current;
    const bytesAtArm = activity?.bytes() ?? 0;
    playbackTimeoutRef.current = window.setTimeout(() => {
      playbackTimeoutRef.current = null;
      const video = videoRef.current;
      // Seen on mobile data: a stream still downloading, only slowly, was switched away from as if
      // it had hung - and the next quality/player then started from nothing on the same slow link.
      // Anything at all arriving in the last window means the stream is alive; keep waiting. Only
      // a window with not a single byte counts as the stream having given nothing.
      const bytesArrived = !!activity && activity === loadActivityRef.current && activity.bytes() > bytesAtArm;
      const verdict = stallVerdict(stage, bytesArrived, !!video && (!video.paused || video.readyState >= HTMLMediaElement.HAVE_FUTURE_DATA));
      if (verdict === "wait") {
        const received = Math.round((activity!.bytes() - bytesAtArm) / 1024);
        playbackTraceRef.current?.write(`still loading slowly (${received} KB in the last ${PLAYBACK_LOAD_TIMEOUT_MS / 1000}s); waiting instead of a ${stage} timeout`);
        armPlaybackTimeout(stage);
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
      if (stage === "startup" && stalled && timeoutFallbackRef.current?.(stalled, "playback startup timeout")) return;
      setPlaybackError(t("common.playbackTimeout"));
      setBuffering(false);
      // A switch that never finishes shouldn't leave the clock frozen at wherever it started
      // forever - once it's given up, the element's own (however broken) state is more honest.
      frozenDisplayRef.current = null;
    }, PLAYBACK_LOAD_TIMEOUT_MS);
  }, [t]);
  const [currentTime, setCurrentTime] = useState(0);
  const [duration, setDuration] = useState(0);
  // Setting a new source on the same <video> element resets its own currentTime/duration to 0/NaN
  // the instant it happens, well before the replacement stream's metadata (and the seek back to
  // where playback was) arrives - long enough that onTimeUpdate/onLoadedMetadata below faithfully
  // report that transient 0:00/0:00 into state. Purely a display glitch (the resume-to-position
  // logic elsewhere already uses `pendingSourceSwitchRef`, not this), so it's fixed the same way:
  // freeze what the clock/seek bar *show* at the values they held right before the switch, for as
  // long as one is in flight, instead of tracking the element through its reset.
  const frozenDisplayRef = useRef<{ time: number; duration: number } | null>(null);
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
        pendingSourceSwitchRef.current = { fromUrl: failedLink.url, position, resume };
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
  const [buffered, setBuffered] = useState(0);
  // Seeded from the persisted preference rather than the element's own 1.0 default, so the very
  // first controls render already shows the volume this episode is about to play at.
  const [volume, setVolume] = useState(storedVolume);
  const [muted, setMuted] = useState(storedMuted);
  const { controlsVisible, setControlsVisible, hideTimerRef, wake } = useControlsVisibility({ playing, settingsOpen, episodeListOpen });
  // The bottom controls cover the bottom of the picture, which is where subtitles sit by default; while
  // they are up, the subtitles rise above them - readable, and within reach of a finger or the mouse
  // instead of underneath the bar.
  const bottomBarRef = useRef<HTMLDivElement>(null);
  const [bottomBarHeight, setBottomBarHeight] = useState(0);
  useLayoutEffect(() => {
    const bar = bottomBarRef.current;
    if (!bar) return;
    const measure = () => setBottomBarHeight(bar.offsetHeight);
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(bar);
    return () => observer.disconnect();
  }, [isMobile]);
  const [volumeHover, setVolumeHover] = useState(false);
  const { isFullscreen, isPip } = useFullscreenAndPip({ videoRef });
  const [seeking, setSeeking] = useState(false);
  const [hoverRatio, setHoverRatio] = useState<number | null>(null);
  // Mirrors the Android app's hold-to-fast-forward chip (top-center, "2×" + a fast-forward icon
  // in a dark rounded pill) - shown for as long as space stays held past the threshold below.
  const [fastForwardActive, setFastForwardActive] = useState(false);

  // YouTube-style momentary feedback for actions that otherwise happen invisibly (space/click
  // toggling play, arrow-key seeking) - a `key`'d id (not just the kind/direction) so triggering
  // the same one twice in a row restarts its fade-out animation instead of the second press being
  // a no-op against React's own state-diffing.
  const [centerFlash, setCenterFlash] = useState<{ id: number; icon: "play" | "pause" } | null>(null);
  // Mirrors Android's PlayerDoubleTapSeekController: rapid presses in the same direction accumulate
  // into ONE overlay showing the running total ("+15" after three +5 taps) instead of each press
  // spawning its own independent flash - stacking those (the earlier bug: spamming arrow keys piled
  // up overlapping "+5"/"+5"/"+5" instances, all fading out on their own schedule) reads as a smear,
  // not feedback. `streakId` keys the outer fade (stable for the whole accumulation streak, so it
  // doesn't refade on every press); `pulse` keys just the arrow icon's own slide-in "nudge" so *that*
  // still replays on every press within the streak, same as Android's separate `arrowPulse` counter.
  const [seekFlash, setSeekFlash] = useState<{ streakId: number; direction: "back" | "forward"; totalSeconds: number; pulse: number } | null>(null);
  const seekFlashRef = useRef<{ direction: "back" | "forward"; totalSeconds: number; pulse: number; lastAtMs: number; streakId: number } | null>(null);
  const flashIdRef = useRef(0);
  const flashCenterIcon = useCallback((icon: "play" | "pause") => {
    flashIdRef.current += 1;
    setCenterFlash({ id: flashIdRef.current, icon });
  }, []);
  const flashSeek = useCallback((direction: "back" | "forward", stepSeconds: number) => {
    const now = Date.now();
    const prev = seekFlashRef.current;
    const accumulating = !!prev && prev.direction === direction && now - prev.lastAtMs <= SEEK_ACCUMULATION_WINDOW_MS;
    const next = {
      direction,
      totalSeconds: accumulating ? prev!.totalSeconds + stepSeconds : stepSeconds,
      pulse: accumulating ? prev!.pulse + 1 : 0,
      lastAtMs: now,
      streakId: accumulating ? prev!.streakId : ++flashIdRef.current,
    };
    seekFlashRef.current = next;
    setSeekFlash(next);
  }, []);
  useEffect(() => {
    if (!centerFlash) return;
    const timer = setTimeout(() => setCenterFlash(null), FLASH_DURATION_MS);
    return () => clearTimeout(timer);
  }, [centerFlash]);
  useEffect(() => {
    if (!seekFlash) return;
    const timer = setTimeout(() => {
      setSeekFlash(null);
      seekFlashRef.current = null;
    }, FLASH_DURATION_MS);
    return () => clearTimeout(timer);
  }, [seekFlash]);


  // Mirrors the Android app's decision (PlayerScreen.kt): trust the resolved link's own `type`
  // outright rather than sniffing the URL - a source can (and Miruro does) hand back an HLS
  // stream at a URL with no ".m3u8" in sight. There is no EMBED playback: a third-party player
  // page is never loaded into this player (see withoutUnplayableEmbeds in the main process and the
  // watch route), so `link` is always a stream this player can drive itself.

  // Translation/player/quality picking: distinct, non-empty values across every link this episode
  // could play through - PlayerSettingsMenu only shows a picker for whichever of these actually
  // has more than one option (some episodes only ever resolve to a single stream). A source can
  // vary any of the three independently per link (confirmed against yummy-anime.js: every link
  // carries its own `translation` - dub studio - *and* `playerName`, decoupled from each other).
  const [pendingSelection, setPendingSelection] = useState<Partial<Pick<PlayerLink, "translation" | "playerName" | "quality" | "audioTrack">> | null>(null);
  const links = availableLinks ?? (link ? [link] : []);
  // Which link each of these maps to lives in lib/playerLinks - see the note at the top of that
  // file. What stays here is only the UI's own concern: reflecting the pick immediately.
  const translationValues = translationOptions(links);
  const playerValues = playerOptions(links);
  const qualityValues = link ? qualityOptions(links, link) : [];
  const audioTrackValues = link ? audioTrackOptions(links, link) : [];
  // Audio tracks inside the HLS stream itself (lib/hlsAudio) - offered in the same menu when the
  // links don't already split the sound into streams of their own.
  const [hlsAudio, setHlsAudio] = useState<{ labels: string[]; selected: number } | null>(null);
  const hlsInstanceRef = useRef<Hls | null>(null);
  useEffect(() => setHlsAudio(null), [link?.url]);
  const hlsAudioInMenu = audioTrackValues.length <= 1 && hlsAudio !== null ? hlsAudio : null;
  const beginSourceSwitch = useCallback((target?: PlayerLink): boolean => {
    if (target && link && target.type === link.type && target.url === link.url) return false;

    const video = videoRef.current;
    const position = video && Number.isFinite(video.currentTime) ? video.currentTime : currentTime;
    pendingSourceSwitchRef.current = {
      fromUrl: link?.url ?? null,
      position,
      resume: video ? !video.paused : playing,
    };
    frozenDisplayRef.current = { time: position, duration };
    video?.pause();
    setSettingsOpen(false);
    setBuffering(true);
    armPlaybackTimeout("startup");
    setSwitchingSource(true);
    return true;
  }, [currentTime, duration, link, playing, armPlaybackTimeout]);
  /** Whether the pick actually moved playback somewhere. */
  const selectDimension = (changed: Partial<Pick<PlayerLink, "translation" | "playerName" | "quality">>): boolean => {
    // With no link resolved yet there is nothing to keep the other two dimensions *close* to, so
    // the pick is just "the first link carrying what was asked for" - which is exactly what this
    // menu is for in that state: getting off a player that isn't coming back.
    const next = link
      ? pickLinkForDimension(links, link, changed)
      : links.find((candidate) =>
          (Object.entries(changed) as [keyof typeof changed, string | null | undefined][])
            .every(([key, value]) => candidate[key] === value));
    if (!next) {
      log.info("player:load", `no link carries ${JSON.stringify(changed)}, leaving playback where it is`);
      return false;
    }
    if (!beginSourceSwitch(next)) return false;
    onSelectLink?.(next);
    return true;
  };
  // The menu is only told a pick took effect once it has. Announcing it up front - which is what
  // selectQuality below has always been careful not to do - left the menu showing a dub that was
  // never switched to when no link carried it, and nothing afterwards to correct it: the effect
  // that clears a pending pick keys off the link and the switching flags, none of which move when
  // nothing happened.
  const selectTranslation = (translation: string) => { if (selectDimension({ translation })) setPendingSelection({ translation }); };
  const selectPlayerName = (playerName: string) => { if (selectDimension({ playerName })) setPendingSelection({ playerName }); };
  const selectQuality = (quality: string) => {
    const candidate = link ? pickLinkForQuality(links, link, quality) : undefined;
    if (candidate && beginSourceSwitch(candidate)) { setPendingSelection({ quality }); onSelectLink?.(candidate); }
  };
  const selectAudioTrack = (audioTrack: string) => {
    const candidate = link ? pickLinkForAudioTrack(links, link, audioTrack) : undefined;
    if (candidate && beginSourceSwitch(candidate)) { setPendingSelection({ audioTrack }); onSelectLink?.(candidate); }
  };
  // What the settings menu should *say* is selected. An EMBED pick isn't a `link` swap: the parent
  // has to resolve it over the network first (see the watch route's selectLink), so reading these
  // straight off `link` left the menu showing the old player/quality for as long as that took,
  // making the pick feel like it hadn't registered. Show the pick right away and let the real link
  // catch up - the effect below drops it again as soon as it does.
  const shownTranslation = pendingSelection?.translation ?? link?.translation ?? undefined;
  const shownPlayerName = pendingSelection?.playerName ?? link?.playerName ?? undefined;
  const shownQuality = pendingSelection?.quality ?? link?.quality ?? undefined;
  const shownAudioTrack = pendingSelection?.audioTrack ?? link?.audioTrack ?? undefined;

  // Drop the optimistic pick once it can no longer differ from reality: either `link` itself
  // changed (a non-EMBED pick applies synchronously) or the parent finished resolving the EMBED
  // one. Both cases end with `link` being the source of truth again, including when resolution
  // failed and the pick simply didn't take.
  useEffect(() => {
    if (!sourceSwitching && !switchingSource) setPendingSelection(null);
  }, [link, sourceSwitching, switchingSource]);

  // --- the stream: headers, hls.js / dash.js / <video src>, teardown (hooks/useStreamSource.ts) ---
  useStreamSource({
    videoRef, link, playbackRetryKey, armPlaybackTimeout, reportPlaybackFailure, setPlaybackError, setBuffering, setHlsAudio,
    playbackTraceRef, playbackStartedAtRef, firstFrameLoggedRef, playbackTimeoutRef, elementOwnsSourceRef, loadActivityRef,
    hlsInstanceRef, pendingSourceSwitchRef, retryPositionMsRef, startPositionMsRef, preferredAudioTrackRef, refreshStreamRef,
  });

  // --- openings / endings and the skip button (hooks/useSkipSegments.ts) ---
  const { segmentsRef, activeSegment, skipCountdown, dismissedSegmentKey, checkActiveSegment, skipSegmentNow, dismissSegmentPrompt } = useSkipSegments({
    link, videoRef, fetchSkipTimes, playing, buffering, autoSkipSegments, skipCountdownSeconds,
  });

  // --- thumbnail for the history page (hooks/useThumbnailCapture.ts) ---
  useThumbnailCapture({ videoRef, link, onCaptureThumbnail });

  // --- <video> element events (hooks/useVideoEvents.ts) ---
  useVideoEvents({
    videoRef, link, startPositionMs, playbackSpeed, autoPlayNextEpisode,
    onProgress, onPlayStateChange, onNextEpisode, reportPlaybackFailure, armPlaybackTimeout, checkActiveSegment, setStoredVolume,
    setDuration, setCurrentTime, setBuffered, setPlaying, setBuffering, setPlaybackError, setSwitchingSource, setVolume, setMuted,
    playbackStartedAtRef, firstFrameLoggedRef, playbackTraceRef, playbackTimeoutRef, pendingSourceSwitchRef, retryPositionMsRef,
    frozenDisplayRef, loadActivityRef, elementOwnsSourceRef,
  });

  // Push the remembered volume onto the element itself. A fresh <video> (new episode, new stream
  // after a player switch) always comes up at 1.0 unmuted, so this has to re-run per `link`, not
  // just once on mount. Reading the live store instead of the `volume`/`muted` state keeps this
  // off the render loop: the element's own volumechange is what feeds those back.
  useEffect(() => {
    const video = videoRef.current;
    if (!video) return;
    const { volume: preferred, muted: preferredMuted } = usePlayerPrefsStore.getState();
    video.volume = preferred;
    video.muted = preferredMuted;
  }, [link]);

  // Applied separately (not just via loadedmetadata above) so changing the speed in the in-player
  // settings menu takes effect immediately on whatever's already playing, not just next episode.
  useEffect(() => {
    const video = videoRef.current;
    if (video) video.playbackRate = playbackSpeed;
  }, [playbackSpeed]);

  // Anime4K over the video (upscaler.ts, its GPU work in a worker): started per stream and per
  // mode, and gone the moment either changes. The plain video plays while it starts; a small badge
  // says so. A device that can't keep up steps down on its own (strong -> light -> off) and says so.
  const upscaleMode = usePlayerPrefsStore((s) => s.upscale);
  const setUpscaleMode = usePlayerPrefsStore((s) => s.setUpscale);
  const upscaleHostRef = useRef<HTMLDivElement>(null);
  const [upscaleState, setUpscaleState] = useState<UpscalerState>("idle");
  const [upscaleNotice, setUpscaleNotice] = useState<string | null>(null);
  useEffect(() => {
    if (!upscaleNotice) return;
    const timer = window.setTimeout(() => setUpscaleNotice(null), 4500);
    return () => window.clearTimeout(timer);
  }, [upscaleNotice]);
  useEffect(() => {
    const video = videoRef.current;
    const host = upscaleHostRef.current;
    if (!video || !host || !link?.url || upscaleMode === "off" || !isWebGpuAvailable()) return;
    const handle = startUpscaler(video, host, upscaleMode, {
      onState: setUpscaleState,
      onTooSlow: () => {
        const next = upscaleMode === "strong" ? "light" : "off";
        setUpscaleNotice(t(next === "light" ? "watch.player.upscaleSteppedLight" : "watch.player.upscaleSteppedOff"));
        setUpscaleMode(next);
      },
      onError: () => setUpscaleNotice(t("watch.player.upscaleFailed")),
      log: (message) => log.info("player:upscale", message),
    });
    return () => {
      handle.stop();
      setUpscaleState("idle");
    };
  }, [link?.url, upscaleMode]);

  // The link object is rebuilt on unrelated re-renders (see the [link?.url] effect above); its
  // segments are read through a ref so the effect below runs per stream, not per render.
  const linkSegmentsRef = segmentsRef;
  // Traffic: with auto-skip on, hls.js stops a few seconds into an opening/ending instead of
  // downloading all of it only to jump over it, and starts again once the jump happens - or right
  // away when "Watch" is pressed (the segment is then dismissed, so nothing holds it). A paused
  // episode stops loading after a couple of minutes too. HLS only: that is where the bytes are and
  // where loading can be paused; a DASH or file stream plays as before. See loadGate.ts.
  useEffect(() => {
    const video = videoRef.current;
    if (!video || !link?.url) return;
    const PAUSE_HOLD_MS = 2 * 60 * 1000;
    const margin = skipMarginSeconds(autoSkipDelaySeconds);
    let pausedAt: number | null = video.paused ? Date.now() : null;
    const note = (message: string) => log.info("player:gate", message);
    const evaluate = () => {
      const hls = hlsInstanceRef.current;
      if (!hls) return;
      const now = video.currentTime;
      const holdAt = autoSkipSegments
        ? skipHoldPoint(linkSegmentsRef.current, now, margin, (segment) => segmentKey(segment) === dismissedSegmentKey)
        : null;
      // Held only once the buffer has actually reached the stop point - before that, loading runs.
      setLoadHold(hls, "skip", holdAt !== null && now < holdAt && bufferedEnd(video) >= holdAt, now, note);
      setLoadHold(hls, "pause", pausedAt !== null && Date.now() - pausedAt >= PAUSE_HOLD_MS, now, note);
    };
    const onPause = () => { pausedAt = Date.now(); };
    const onPlay = () => { pausedAt = null; evaluate(); };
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
      window.clearInterval(timer);
      // Whatever held loading here no longer applies (another segment state, auto-skip turned off,
      // another stream): the next run decides afresh, starting from loading.
      const hls = hlsInstanceRef.current;
      if (hls) {
        setLoadHold(hls, "skip", false, video.currentTime, note);
        setLoadHold(hls, "pause", false, video.currentTime, note);
      }
    };
  }, [link?.url, autoSkipSegments, autoSkipDelaySeconds, dismissedSegmentKey]);

  // Closing on outside click (not just re-toggling the gear) matches every other dropdown in the
  // app; keeping controls from auto-hiding while it's open avoids the menu floating over faded-out
  // controls with no gear left to close it.
  useEffect(() => {
    if (!settingsOpen) return;
    if (hideTimerRef.current) clearTimeout(hideTimerRef.current);
    const onPointerDown = (e: PointerEvent) => {
      if (e.target instanceof Node && settingsRef.current?.contains(e.target)) return;
      setSettingsOpen(false);
    };
    window.addEventListener("pointerdown", onPointerDown, { capture: true });
    return () => window.removeEventListener("pointerdown", onPointerDown, { capture: true });
  }, [settingsOpen]);

  // Same reasoning as the settings menu's outside-click effect above, for the episode list panel.
  useEffect(() => {
    if (!episodeListOpen) return;
    if (hideTimerRef.current) clearTimeout(hideTimerRef.current);
    const onPointerDown = (e: PointerEvent) => {
      if (e.target instanceof Node && episodeListRef.current?.contains(e.target)) return;
      setEpisodeListOpen(false);
    };
    window.addEventListener("pointerdown", onPointerDown, { capture: true });
    return () => window.removeEventListener("pointerdown", onPointerDown, { capture: true });
  }, [episodeListOpen]);

  // The browser's native picture-in-picture window (and the OS media-key overlay) only grows the
  // ±seek buttons and a scrubbing timeline once a Media Session with those actions actually
  // exists - without this, PiP falls back to a bare video frame with nothing but a generic
  // "back to tab" link, which is exactly what a plain requestPictureInPicture() call gets you on
  // its own.
  useEffect(() => {
    if (!("mediaSession" in navigator)) return;
    navigator.mediaSession.metadata = new MediaMetadata({ title: episodeLabel || title, artist: title });
    return () => { navigator.mediaSession.metadata = null; };
  }, [title, episodeLabel]);

  useEffect(() => {
    if (!("mediaSession" in navigator)) return;
    const video = videoRef.current;
    if (!video) return;
    // The PiP window's own skip icons are a fixed 15s, independent of this player's in-app
    // keyboard/double-tap seek step - two different surfaces, no reason to tie them together.
    const PIP_SEEK_STEP_SECONDS = 15;
    const seekBy = (deltaSeconds: number) => {
      video.currentTime = Math.min(Math.max(0, video.currentTime + deltaSeconds), video.duration || Infinity);
    };
    navigator.mediaSession.setActionHandler("play", () => void video.play().catch((error: unknown) => logPlayRequestFailure("media session", error)));
    navigator.mediaSession.setActionHandler("pause", () => video.pause());
    // Electron's Chromium build renders "previoustrack"/"nexttrack" as clickable icons flanking
    // play/pause in the native PiP window, but not "seekbackward"/"seekforward" (confirmed by
    // hand: registering only the seek actions left the PiP window with no flanking buttons at
    // all) - so the ±15s skip has to ride on the icon slots that actually render, rather than the
    // ones semantically meant for it.
    navigator.mediaSession.setActionHandler("previoustrack", () => seekBy(-PIP_SEEK_STEP_SECONDS));
    navigator.mediaSession.setActionHandler("nexttrack", () => seekBy(PIP_SEEK_STEP_SECONDS));
    return () => {
      navigator.mediaSession.setActionHandler("play", null);
      navigator.mediaSession.setActionHandler("pause", null);
      navigator.mediaSession.setActionHandler("previoustrack", null);
      navigator.mediaSession.setActionHandler("nexttrack", null);
    };
  }, []);

  useBackHandler(settingsOpen || episodeListOpen, () => { setSettingsOpen(false); setEpisodeListOpen(false); });

  // Desktop: a minimized or fully covered window keeps playing, so it is audio only in effect - the
  // stream drops to its lightest rendition until the window is visible again. (The phone pauses
  // when it leaves the app, see below, unless picture-in-picture or "audio only" is on.)
  useEffect(() => {
    if (isMobile) return;
    let cappingBeforeHidden: number | null = null;
    const onVisibility = () => {
      const hls = hlsInstanceRef.current;
      if (!hls || hls.levels.length < 2) return;
      if (document.hidden && cappingBeforeHidden === null) {
        cappingBeforeHidden = hls.autoLevelCapping;
        hls.autoLevelCapping = 0;
        log.info("player:power", "window hidden: lightest rendition until it is back");
      } else if (!document.hidden && cappingBeforeHidden !== null) {
        hls.autoLevelCapping = cappingBeforeHidden;
        cappingBeforeHidden = null;
      }
    };
    document.addEventListener("visibilitychange", onVisibility);
    return () => document.removeEventListener("visibilitychange", onVisibility);
  }, [link?.url]);

  // --- the phone's picture in picture (as the Kotlin app has it) ---
  // The window shows only the picture (and subtitles); its buttons are previous / play-pause / next,
  // plus "audio only" (the window goes, the sound goes on). Leaving the app otherwise pauses, as
  // the Kotlin player does, and coming back resumes what was playing.
  const pip = hibiki.device?.pip;
  const [pipActive, setPipActive] = useState(false);
  const pipActiveRef = useRef(false);
  const audioOnlyRef = useRef(false);
  const pipHandlers = useRef({ togglePlay: () => {}, previous: () => {}, next: () => {} });
  pipHandlers.current = {
    togglePlay: () => {
      const video = videoRef.current;
      if (!video) return;
      if (video.paused) void video.play().catch((error: unknown) => logPlayRequestFailure("picture in picture", error));
      else video.pause();
    },
    previous: () => onPrevEpisode?.(),
    next: () => onNextEpisode?.(),
  };
  useEffect(() => {
    if (!pip) return;
    const offMode = pip.onModeChange((active) => {
      pipActiveRef.current = active;
      setPipActive(active);
      if (active) { setSettingsOpen(false); setEpisodeListOpen(false); }
    });
    const offAction = pip.onAction((action) => {
      if (action === "toggle") pipHandlers.current.togglePlay();
      else if (action === "previous") pipHandlers.current.previous();
      else if (action === "next") pipHandlers.current.next();
      else if (action === "audioOnly") {
        audioOnlyRef.current = true;
        void videoRef.current?.play().catch(() => undefined);
        hibiki.device?.minimize();
      }
    });
    let resumeOnReturn = false;
    // Audio only: nobody sees the picture, so the stream drops to its lightest rendition until
    // the app is back (streams with several renditions; see the desktop twin further down).
    let cappingBeforeAudioOnly: number | null = null;
    const onVisibility = () => {
      const hls = hlsInstanceRef.current;
      if (hls && hls.levels.length > 1) {
        if (document.hidden && audioOnlyRef.current && cappingBeforeAudioOnly === null) {
          cappingBeforeAudioOnly = hls.autoLevelCapping;
          hls.autoLevelCapping = 0;
          log.info("player:power", "audio only: lightest rendition until the app is back");
        } else if (!document.hidden && cappingBeforeAudioOnly !== null) {
          hls.autoLevelCapping = cappingBeforeAudioOnly;
          cappingBeforeAudioOnly = null;
        }
      }
      const video = videoRef.current;
      if (!video) return;
      if (document.hidden) {
        // The small window closed, or the app left without one: pause - unless it's audio only.
        if (pipActiveRef.current || audioOnlyRef.current) return;
        resumeOnReturn = !video.paused;
        video.pause();
      } else {
        audioOnlyRef.current = false;
        if (resumeOnReturn) void video.play().catch(() => undefined);
        resumeOnReturn = false;
      }
    };
    document.addEventListener("visibilitychange", onVisibility);
    return () => {
      offMode();
      offAction();
      document.removeEventListener("visibilitychange", onVisibility);
      // Off the player: no window to go to on leaving the app.
      pip.update({ enabled: false, playing: false, hasPrevious: false, hasNext: false, labels: pipLabels(t) });
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps -- handlers are read through pipHandlers
  }, [pip]);
  useEffect(() => {
    if (!pip) return;
    const video = videoRef.current;
    pip.update({
      enabled: !!link && !unplayable,
      playing,
      hasPrevious: !!onPrevEpisode,
      hasNext: !!onNextEpisode,
      width: video?.videoWidth || undefined,
      height: video?.videoHeight || undefined,
      labels: pipLabels(t),
    });
  }, [pip, link, unplayable, playing, onPrevEpisode, onNextEpisode, t, buffering]);
  const enterPip = () => {
    if (!pip) return;
    setControlsVisible(false);
    void pip.enter();
  };

  // --- hold-to-2x, the phone's pinch and taps (hooks/usePointerHold.ts, usePinchZoom.ts, useMobileTaps.ts) ---
  const { endPointerHold, onVideoPointerDown, onVideoPointerUp, pointerHoldWasActiveRef } = usePointerHold({ videoRef, containerRef, playbackSpeed, setFastForwardActive });
  const { videoFill, zoomNotice, onPinchStart, onPinchMove, onPinchEnd } = usePinchZoom({ videoRef, containerRef, linkUrl: link?.url, endPointerHold });
  const { onMobileTap } = useMobileTaps({ videoRef, containerRef, flashSeek, setControlsVisible });


  const togglePlay = useCallback(() => {
    const video = videoRef.current;
    if (!video) return;
    if (video.paused) {
      void video.play().catch((error: unknown) => logPlayRequestFailure("player controls", error));
      flashCenterIcon("play");
    } else {
      video.pause();
      flashCenterIcon("pause");
    }
  }, [flashCenterIcon]);

  const toggleMute = useCallback(() => {
    const video = videoRef.current;
    if (!video) return;
    video.muted = !video.muted;
  }, []);

  const toggleFullscreenNow = useCallback(() => {
    if (document.fullscreenElement) document.exitFullscreen();
    // The app's player wrapper rather than the player itself: switching episode remounts the player,
    // and an element that leaves the document takes fullscreen with it. The wrapper outlives it.
    else (containerRef.current?.closest<HTMLElement>("[data-player-fullscreen-root]") ?? containerRef.current)?.requestFullscreen();
  }, []);

  const togglePip = useCallback((e: React.MouseEvent) => {
    e.stopPropagation();
    const video = videoRef.current;
    if (!video) return;
    if (document.pictureInPictureElement) {
      document.exitPictureInPicture().catch((err) => log.error("player:pip", "failed to exit picture-in-picture:", err));
    } else {
      video.requestPictureInPicture().catch((err) => log.error("player:pip", "failed to enter picture-in-picture:", err));
    }
  }, []);

  // --- keyboard shortcuts (hooks/useKeyboardShortcuts.ts) ---
  useKeyboardShortcuts({
    videoRef, selectedSubtitleIdRef, playbackSpeed,
    togglePlay, toggleMute, toggleFullscreenNow, onBack, wake, flashSeek, changeSubtitleDelay, setFastForwardActive,
  });

  const ratioFromClientX = useCallback((clientX: number) => {
    const bar = seekBarRef.current;
    if (!bar) return 0;
    const rect = bar.getBoundingClientRect();
    return Math.min(1, Math.max(0, (clientX - rect.left) / rect.width));
  }, []);

  const seekToClientX = useCallback((clientX: number) => {
    const video = videoRef.current;
    if (!video || !duration) return;
    const ratio = ratioFromClientX(clientX);
    video.currentTime = ratio * duration;
    setCurrentTime(ratio * duration);
    setHoverRatio(ratio);
  }, [duration, ratioFromClientX]);

  const onSeekPointerDown = (e: React.PointerEvent) => {
    e.stopPropagation();
    setSeeking(true);
    seekToClientX(e.clientX);
  };
  useEffect(() => {
    if (!seeking) return;
    const onMove = (e: PointerEvent) => seekToClientX(e.clientX);
    const onUp = () => setSeeking(false);
    window.addEventListener("pointermove", onMove);
    window.addEventListener("pointerup", onUp);
    return () => {
      window.removeEventListener("pointermove", onMove);
      window.removeEventListener("pointerup", onUp);
    };
  }, [seeking, seekToClientX]);

  const onSeekAreaMouseMove = (e: React.MouseEvent) => setHoverRatio(ratioFromClientX(e.clientX));
  const onSeekAreaMouseLeave = () => { if (!seeking) setHoverRatio(null); };

  const toggleFullscreen = (e: React.MouseEvent) => {
    e.stopPropagation();
    toggleFullscreenNow();
  };

  const onMuteButtonClick = (e: React.MouseEvent) => {
    e.stopPropagation();
    toggleMute();
  };

  const onVolumeInput = (e: React.ChangeEvent<HTMLInputElement>) => {
    e.stopPropagation();
    const video = videoRef.current;
    if (!video) return;
    const next = Number(e.target.value);
    video.volume = next;
    video.muted = next === 0;
  };

  // The phone's bars span the full width with a gradient behind them, so a tap on the empty part of
  // one is a tap on the picture: it must reach the container (to hide the controls), while a tap on a
  // button or the seek strip stays with that control.
  const stopOnControl = (e: React.SyntheticEvent) => {
    const target = e.target as Element;
    if (target.closest("button, a, input") || seekBarRef.current?.contains(target)) e.stopPropagation();
  };

  // A pick that turned out unplayable never swaps `link`, so nothing else ends the switch the menu
  // began (paused, frozen clock, spinner): hand the stream that was already playing back its state.
  useEffect(() => {
    if (!unplayable || !switchingSource || !link) return;
    const video = videoRef.current;
    const resume = pendingSourceSwitchRef.current?.resume ?? false;
    pendingSourceSwitchRef.current = null;
    frozenDisplayRef.current = null;
    setSwitchingSource(false);
    setBuffering(false);
    if (video && resume) video.play().catch((error: unknown) => logPlayRequestFailure("abandoned switch", error)).finally(() => setPlaying(!video.paused));
  }, [unplayable, switchingSource, link]);

  // What the clock and seek bar actually render - the frozen snapshot while a switch is still
  // settling (see frozenDisplayRef above), the element's real state otherwise. Every other use of
  // currentTime/duration in this file (segment detection, onProgress, the seek ratio math) keeps
  // reading the live values - only what's drawn on screen is held still.
  const isSwitching = sourceSwitching || switchingSource;
  const displayCurrentTime = isSwitching && frozenDisplayRef.current ? frozenDisplayRef.current.time : currentTime;
  const displayDuration = isSwitching && frozenDisplayRef.current ? frozenDisplayRef.current.duration : duration;
  const playedPercent = displayDuration ? (displayCurrentTime / displayDuration) * 100 : 0;
  const bufferedPercent = displayDuration ? (buffered / displayDuration) * 100 : 0;
  // The phone's time labels keep one width for the whole episode: room for the longest value it can
  // show (at least m:ss up to 99:59, plus the remaining-time minus on the right), so the seek bar
  // between them doesn't jump when the duration arrives or the minutes gain a digit.
  const timeLabelChars = Math.max(5, formatTime(displayDuration).length);

  // The two menus the controls open - one copy each, shown from the desktop bar or the phone's.
  const episodeListPanel = episodesLoading || !episodes
    ? <EpisodeListSkeleton title={t("detail.episodes")} />
    : <EpisodeListPanel
        episodes={episodes}
        currentEpisodeId={currentEpisodeId}
        onSelect={(episodeId) => {
          setEpisodeListOpen(false);
          if (episodeId === currentEpisodeId) return;
          onSelectEpisode?.(episodeId);
        }}
        title={t("detail.episodes")}
        t={t}
      />;
  const settingsMenu = <PlayerSettingsMenu
    playbackSpeed={playbackSpeed}
    onSelectSpeed={setPlaybackSpeed}
    autoSkipSegments={autoSkipSegments}
    onToggleAutoSkip={() => setAutoSkipSegments(!autoSkipSegments)}
    autoPlayNextEpisode={autoPlayNextEpisode}
    onToggleAutoPlay={() => setAutoPlayNextEpisode(!autoPlayNextEpisode)}
    dubOptions={dubOptions ?? []}
    selectedDubId={selectedDubId}
    onOpenDub={() => onOpenEpisodes?.()}
    dubLoading={episodesLoading ?? false}
    onSelectDub={(id) => {
      setSettingsOpen(false);
      if (id === selectedDubId) return;
      beginSourceSwitch();
      onSelectDub?.(id);
    }}
    translationOptions={translationValues}
    selectedTranslation={shownTranslation}
    onSelectTranslation={selectTranslation}
    playerOptions={playerValues}
    selectedPlayerName={shownPlayerName}
    onSelectPlayerName={selectPlayerName}
    qualityOptions={qualityValues}
    selectedQuality={shownQuality}
    onSelectQuality={selectQuality}
    qualityLocked={!!offlinePlayback}
    audioTrackOptions={offlinePlayback ? [] : hlsAudioInMenu ? hlsAudioInMenu.labels : audioTrackValues}
    selectedAudioTrack={hlsAudioInMenu ? hlsAudioInMenu.labels[hlsAudioInMenu.selected] : shownAudioTrack}
    onSelectAudioTrack={hlsAudioInMenu ? (label) => {
      const index = hlsAudioInMenu.labels.indexOf(label);
      if (index >= 0 && hlsInstanceRef.current) hlsInstanceRef.current.audioTrack = index;
      if (index >= 0) onAudioTrackPicked?.(label);
    } : selectAudioTrack}
    subtitleOptions={subtitleOptions}
    selectedSubtitleId={selectedSubtitleId}
    onSelectSubtitle={setSelectedSubtitleId}
    onAddSubtitleFile={() => subtitleFileInputRef.current?.click()}
    subtitleDelayMs={selectedSubtitleId ? selectedSubtitleDelay : null}
    onChangeSubtitleDelay={changeSubtitleDelay}
    onResetSubtitleDelay={() => changeSubtitleDelay(null)}
    t={t}
  />;

  // Subtitles, episodes and settings sit up top beside the title, where a phone player keeps them;
  // their menus open as a panel down the right side of the screen.
  const mobileTopActions = <MobileTopActions
    showPip={!!pip} enterPip={enterPip} link={link} unplayable={unplayable} setSelectedSubtitleId={setSelectedSubtitleId}
    selectedSubtitleId={selectedSubtitleId} subtitleOptions={subtitleOptions} episodesLoading={episodesLoading} episodes={episodes}
    onOpenEpisodes={onOpenEpisodes} setSettingsOpen={setSettingsOpen} setEpisodeListOpen={setEpisodeListOpen}
  />;

  // The phone's controls. The middle of the screen holds play/pause with the previous and next
  // episode beside it; seeking ±10s is a double tap on either half (see onMobileTap), so it needs
  // no buttons. The bottom is one line: the time, the seek bar the thumb can grab anywhere along,
  // and the length (tap it for what is left). Volume is the phone's own keys.
  const busy = isSwitching || buffering || !link || !!playbackError || !!unplayable;

  // The bar's own top padding is a fade over the picture, not controls: the subtitles may overlap it.
  const SUBTITLE_BAR_FADE_PX = 28;
  const subtitleBottom = draggingSubtitle?.y
    ?? (controlsVisible && bottomBarHeight > 0 ? Math.max(subtitleOffset, bottomBarHeight - SUBTITLE_BAR_FADE_PX) : subtitleOffset);
  subtitleBottomRef.current = subtitleBottom;

  return (
    <div
      ref={containerRef}
      // The cursor goes with the controls (they only ever hide while playing), including over children
      // that set their own, like the draggable subtitle box.
      className={cn("group/player relative h-full w-full select-none overflow-hidden bg-black", !controlsVisible && "[&_*]:!cursor-none cursor-none")}
      data-pip={pipActive ? "" : undefined}
      // Not on the phone: a tap sends a compatibility mousemove first, which would show the controls
      // just before the tap itself toggles them off again.
      onMouseMove={isMobile ? undefined : wake}
      onPointerDown={onVideoPointerDown}
      onPointerUp={onVideoPointerUp}
      // A pointer that leaves the player (or gets cancelled by the OS) never sends pointerup here,
      // which would otherwise strand playback at 2x with the chip still showing.
      onPointerLeave={endPointerHold}
      onPointerCancel={endPointerHold}
      onTouchStart={isMobile ? onPinchStart : undefined}
      onTouchMove={isMobile ? onPinchMove : undefined}
      onTouchEnd={isMobile ? onPinchEnd : undefined}
      onTouchCancel={isMobile ? onPinchEnd : undefined}
      onClick={(e) => {
        if (pointerHoldWasActiveRef.current) { pointerHoldWasActiveRef.current = false; return; }
        if (isMobile) onMobileTap(e);
        else togglePlay();
      }}
    >
      <video ref={videoRef} crossOrigin="anonymous" autoPlay className={cn("h-full w-full", isMobile && videoFill ? "object-cover" : "object-contain")}>
        {/* Order matches subtitleOptions exactly - the mode-sync effect above matches this element's
            resulting TextTrack back to its option purely by DOM/textTracks index. */}
        {subtitleOptions.map((option) => (
          <track key={option.id} kind="subtitles" src={option.url} srcLang={option.language} label={option.label} />
        ))}
      </video>
      {/* upscaler.ts puts its canvas in here; the canvas inherits object-fit from this box. */}
      <div ref={upscaleHostRef} aria-hidden="true" className={cn("pointer-events-none absolute inset-0", isMobile && videoFill ? "object-cover" : "object-contain")} />
      <UpscaleNotice
        upscaleState={upscaleState} upscaleNotice={upscaleNotice}
      />
      <input
        ref={subtitleFileInputRef}
        type="file"
        accept=".vtt,.srt,.ass,.ssa,text/vtt"
        className="hidden"
        onChange={(e) => {
          const file = e.target.files?.[0];
          e.target.value = "";
          if (file) void addCustomSubtitleFile(file);
        }}
      />

      <SubtitleOverlay
        activeSubtitleLines={activeSubtitleLines} draggingSubtitle={draggingSubtitle} subtitleBottom={subtitleBottom}
        onSubtitleDragStart={onSubtitleDragStart} onSubtitleDragMove={onSubtitleDragMove} onSubtitleDragEnd={onSubtitleDragEnd}
        subtitleStyle={subtitleStyle} subtitleOffsetX={subtitleOffsetX} draggedLinesRef={draggedLinesRef}
      />

      {/* Sits outside the controlsVisible-gated top bar below on purpose - a streak update is a
          one-off announcement, not part of the persistent chrome, so it shows up (and fades back
          out on its own) whether or not the controls happen to be visible right now. */}
      <StreakToast streak={streakToast} />
      <PlayerSwitchToast toast={playerSwitchToast} />

      <PlayerFeedback
        zoomNotice={zoomNotice} subtitleDelayNotice={subtitleDelayNotice} fastForwardActive={fastForwardActive} centerFlash={centerFlash}
        seekFlash={seekFlash}
      />

      <PlaybackStatus
        playbackError={playbackError} link={link} videoRef={videoRef} retryPositionMsRef={retryPositionMsRef} setPlaybackError={setPlaybackError}
        setBuffering={setBuffering} setPlaybackRetryKey={setPlaybackRetryKey} unplayable={unplayable} unplayableReason={unplayableReason}
        onRetryUnplayable={onRetryUnplayable} sourceSwitching={sourceSwitching} switchingSource={switchingSource} buffering={buffering}
      />

      <SkipPrompt
        link={link} sourceSwitching={sourceSwitching} switchingSource={switchingSource} buffering={buffering} activeSegment={activeSegment}
        dismissedSegmentKey={dismissedSegmentKey} controlsVisible={controlsVisible} autoSkipSegments={autoSkipSegments}
        dismissSegmentPrompt={dismissSegmentPrompt} skipSegmentNow={skipSegmentNow} skipCountdown={skipCountdown}
      />

      <TopBar
        controlsVisible={controlsVisible} stopOnControl={stopOnControl} onBack={onBack} title={title} episodeLabel={episodeLabel}
        actions={mobileTopActions}
      />

      {/* Bottom control cluster */}
      {isMobile ? (
        <MobileControls
          controlsVisible={controlsVisible} playbackError={playbackError} unplayable={unplayable} onPrevEpisode={onPrevEpisode}
          togglePlay={togglePlay} wake={wake} busy={busy} playing={playing} onNextEpisode={onNextEpisode} bottomBarRef={bottomBarRef}
          stopOnControl={stopOnControl} timeLabelChars={timeLabelChars} displayCurrentTime={displayCurrentTime} seeking={seeking}
          hoverRatio={hoverRatio} duration={duration} seekBarRef={seekBarRef} onSeekPointerDown={onSeekPointerDown} bufferedPercent={bufferedPercent}
          playedPercent={playedPercent} toggleRemainingTime={toggleRemainingTime} showRemainingTime={showRemainingTime}
          displayDuration={displayDuration} settingsOpen={settingsOpen} episodeListOpen={episodeListOpen} setSettingsOpen={setSettingsOpen}
          setEpisodeListOpen={setEpisodeListOpen} settingsRef={settingsRef} episodeListRef={episodeListRef} settingsMenu={settingsMenu}
          episodeListPanel={episodeListPanel}
        />
      ) : (
        <DesktopControls
          bottomBarRef={bottomBarRef} controlsVisible={controlsVisible} onSeekAreaMouseMove={onSeekAreaMouseMove}
          onSeekAreaMouseLeave={onSeekAreaMouseLeave} hoverRatio={hoverRatio} duration={duration} seekBarRef={seekBarRef}
          onSeekPointerDown={onSeekPointerDown} bufferedPercent={bufferedPercent} playedPercent={playedPercent}
          toggleRemainingTime={toggleRemainingTime} showRemainingTime={showRemainingTime} displayDuration={displayDuration}
          displayCurrentTime={displayCurrentTime} onPrevEpisode={onPrevEpisode} togglePlay={togglePlay} playing={playing}
          onNextEpisode={onNextEpisode} setVolumeHover={setVolumeHover} videoRef={videoRef} volumeHover={volumeHover} muted={muted} volume={volume}
          onVolumeInput={onVolumeInput} onMuteButtonClick={onMuteButtonClick} setSelectedSubtitleId={setSelectedSubtitleId}
          selectedSubtitleId={selectedSubtitleId} subtitleOptions={subtitleOptions} episodesLoading={episodesLoading} episodes={episodes}
          episodeListRef={episodeListRef} onOpenEpisodes={onOpenEpisodes} setEpisodeListOpen={setEpisodeListOpen} episodeListOpen={episodeListOpen}
          episodeListPanel={episodeListPanel} togglePip={togglePip} isPip={isPip} settingsRef={settingsRef} setSettingsOpen={setSettingsOpen}
          settingsOpen={settingsOpen} settingsMenu={settingsMenu} toggleFullscreen={toggleFullscreen} isFullscreen={isFullscreen}
        />
      )}
    </div>
  );
}
