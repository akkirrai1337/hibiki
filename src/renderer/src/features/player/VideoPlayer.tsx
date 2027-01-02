import { useCallback, useEffect, useReducer, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import type Hls from "hls.js";
import type { Episode, PlayerLink, VideoSegment, WatchProgress } from "@shared/types";
import type { PendingSourceSwitch } from "./types";
import { cn } from "@/lib/cn";
import { log } from "@/lib/log";
import { usePlayerPrefsStore } from "@/stores/playerPrefsStore";
import { isMobile } from "@/lib/mobile";
import { playsNatively } from "./source/nativeSource";
import { useSubtitles } from "./hooks/useSubtitles";
import { useKeyboardShortcuts } from "./hooks/useKeyboardShortcuts";
import { useControlsVisibility } from "./hooks/useControlsVisibility";
import { usePlaybackClock } from "./hooks/usePlaybackClock";
import { useSkipSegments } from "./hooks/useSkipSegments";
import { useThumbnailCapture } from "./hooks/useThumbnailCapture";
import { useStreamSource } from "./hooks/useStreamSource";
import { usePointerHold } from "./hooks/usePointerHold";
import { usePinchZoom } from "./hooks/usePinchZoom";
import { useMobileTaps } from "./hooks/useMobileTaps";
import { useVideoEvents } from "./hooks/useVideoEvents";
import { useFullscreenAndPip } from "./hooks/useFullscreenAndPip";
import { useSubtitleDrag } from "./hooks/useSubtitleDrag";
import { useStableVolume } from "./hooks/useStableVolume";
import { useSleepTimerPause } from "./hooks/useSleepTimerPause";
import { usePlaybackRecovery } from "./hooks/usePlaybackRecovery";
import { useBottomBarHeight } from "./hooks/useBottomBarHeight";
import { usePlayerFlashes } from "./hooks/usePlayerFlashes";
import { useLinkSelection } from "./hooks/useLinkSelection";
import { useAppliedVolumeAndSpeed } from "./hooks/useAppliedVolumeAndSpeed";
import { useUpscaler } from "./hooks/useUpscaler";
import { useLoadGate } from "./hooks/useLoadGate";
import { useLowerQualityOffer } from "./hooks/useLowerQualityOffer";
import { usePlayerPriority } from "./hooks/usePlayerPriority";
import { useMenuDismiss } from "./hooks/useMenuDismiss";
import { useMediaSession } from "./hooks/useMediaSession";
import { useHiddenWindowRendition } from "./hooks/useHiddenWindowRendition";
import { useDevicePip } from "./hooks/useDevicePip";
import { useSeekBar } from "./hooks/useSeekBar";
import { useSeekReturn } from "./hooks/useSeekReturn";
import { logPlayRequestFailure, formatTime } from "./playerUtils";
import { PlayerSwitchToast, StreakToast } from "./overlays";
import { EpisodeListPanel, EpisodeListSkeleton } from "./EpisodeListPanel";
import { PlayerSettingsMenu } from "./menu/PlayerSettingsMenu";
import { UpscaleNotice } from "./ui/UpscaleNotice";
import { SubtitleOverlay } from "./ui/SubtitleOverlay";
import { PlayerFeedback } from "./ui/PlayerFeedback";
import { PlaybackStatus } from "./ui/PlaybackStatus";
import { SkipPrompt } from "./ui/SkipPrompt";
import { SeekReturnPrompt } from "./ui/SeekReturnPrompt";
import { LowerQualityPrompt } from "./ui/LowerQualityPrompt";
import { TopBar } from "./ui/TopBar";
import { DesktopControls } from "./ui/DesktopControls";
import { MobileControls, MobileQuickActions, MobileTopActions } from "./ui/MobileControls";
import { isGenericDubTitle } from "@/lib/dubTitle";
import { pickLinkForQuality } from "@/lib/playerLinks";

interface VideoPlayerProps {
  // Optional, and that is the point: while the parent is still working out *which* link to play
  // (resolving a remembered EMBED pick - see the watch route's preferencePending) there is no link
  // yet, but the chrome around it must still be on screen. Rendering a bare full-screen spinner
  // there instead used to lock the user out completely: pick a player that resolves slowly or not
  // at all, and the settings menu needed to pick a different one was never mounted, so there was
  // no way back short of clearing the saved preference from outside the app.
  link?: PlayerLink | undefined;
  // The other links this episode could also play through - lets the in-player settings menu
  // offer a manual "Player"/"Quality" pick instead of always silently taking `link` as given.
  availableLinks?: PlayerLink[] | undefined;
  // Playing a downloaded copy rather than a live stream - there's nothing to actually switch to
  // (the file on disk is the file on disk), so the settings menu's quality row shows what it is
  // but doesn't let you tap into a picker for it (see PlayerSettingsMenu's `qualityLocked`).
  offlinePlayback?: boolean;
  /** `link` is what the person picked in the menu: its quality is not second-guessed. */
  pickedByHand?: boolean;
  // The title's other dubs (its PlaybackGroups), so the settings menu can switch dub without
  // leaving the player - the per-link "translation" row below only ever covers the alternatives
  // *inside* the current group, and most sources put each dub in a group of its own, which left
  // the menu with no dub row at all.
  dubOptions?: { id: string; title: string }[] | undefined;
  selectedDubId?: string;
  // Switches to the same episode under another dub - navigation, so the watch route owns it.
  onSelectDub?: (groupId: string) => void;
  sourceSwitching?: boolean;
  // The episode has links but none this player can play (an unsupported/unresolvable player page) -
  // said out loud over the still-reachable chrome instead of a spinner that never ends.
  unplayable?: boolean;
  /** Why: "failed" - the player page could not be turned into a stream (its site is down, blocked or changed), which a retry may fix; "unsupported" - none of the links is something this player can play. */
  unplayableReason?: "failed" | "unsupported" | undefined;
  /** Asks again for the stream of the pick that failed. */
  onRetryUnplayable?: () => void;
  onSelectLink?: (link: PlayerLink) => void;
  /** The audio track remembered for this title (an HLS stream's own), tried before the link's. */
  preferredAudioTrack?: string | null;
  /** An audio track picked inside an HLS stream, to remember for the next episodes. */
  onAudioTrackPicked?: (label: string) => void;
  /** Openings/endings from elsewhere (AniSkip) for a link that marks none, once its length is known. */
  fetchSkipTimes?: ((durationMs: number) => Promise<VideoSegment[]>) | undefined;
  onPlaybackFailure?: (link: PlayerLink, reason: string) => boolean;
  /** A freshly issued link to the same stream as `link` (same player, dub, quality), for renewing an
   * expired CDN token mid-play - or null when there is none worth trying. */
  onRefreshStream?: (link: PlayerLink) => Promise<PlayerLink | null>;
  startPositionMs?: number | undefined;
  onProgress?: (positionMs: number, durationMs: number, playing: boolean) => void;
  onPlayStateChange?: (playing: boolean) => void;
  onLinkReady?: (link: PlayerLink) => void;
  // Fired with a JPEG data URL of the current frame whenever playback pauses, and once more right
  // as this episode is being left (episode switch or navigating away) - see the history page,
  // which shows it instead of a generic poster so each entry reads as "the moment you stopped".
  onCaptureThumbnail?: (dataUrl: string, positionMs: number) => void;
  title: string;
  episodeLabel: string;
  onBack: () => void;
  onPrevEpisode?: (() => void) | undefined;
  onNextEpisode?: (() => void) | undefined;
  onOpenEpisodes?: () => void;
  episodesLoading?: boolean;
  nextEpisodeResolved?: boolean;
  // The current group's full episode list, so the in-player episode picker can jump straight to
  // any of them - not just the immediate neighbors onPrevEpisode/onNextEpisode cover.
  episodes?: Episode[] | undefined;
  currentEpisodeId?: string;
  onSelectEpisode?: (episodeId: string) => void;
  /** Saved progress by episode id, for the episode list: watched, how far, which is playing. */
  episodeProgress?: ReadonlyMap<string, WatchProgress>;
  // Set for a few seconds right when the streak count just went up mid-episode - see StreakToast.
  streakToast?: { current: number; best: number } | null;
  // Set for a few seconds right after handlePlaybackFailure silently swaps to a fallback link - see
  // PlayerSwitchToast. Silent auto-recovery used to look, from the outside, indistinguishable from
  // the episode just randomly changing player/quality on its own.
  playerSwitchToast?: { fromLabel: string; toLabel: string } | null;
}


const NO_PROGRESS: ReadonlyMap<string, WatchProgress> = new Map();

export function VideoPlayer({ link, availableLinks, offlinePlayback, pickedByHand, dubOptions, selectedDubId, onSelectDub, sourceSwitching, unplayable, unplayableReason, onRetryUnplayable, onSelectLink, preferredAudioTrack, onAudioTrackPicked, fetchSkipTimes, onPlaybackFailure, onRefreshStream, startPositionMs, onProgress, onPlayStateChange, onLinkReady, onCaptureThumbnail, title, episodeLabel, onBack, onPrevEpisode, onNextEpisode, onOpenEpisodes, episodesLoading, nextEpisodeResolved, episodes, currentEpisodeId, onSelectEpisode, episodeProgress, streakToast, playerSwitchToast }: VideoPlayerProps) {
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
  // The page the settings open at: the phone's dub button opens them straight at the dub list.
  const [settingsStartPage, setSettingsStartPage] = useState<"main" | "dub">("main");
  const settingsRef = useRef<HTMLDivElement>(null);
  const containerRef = useRef<HTMLDivElement>(null);
  const videoRef = useRef<HTMLVideoElement>(null);
  // --- subtitles (hooks/useSubtitles.ts) ---
  const {
    subtitleOptions,
    subtitleNeedsSelection,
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
  const { draggingSubtitle, subtitleBottomRef, draggedLinesRef, onSubtitleDragStart, onSubtitleDragMove, onSubtitleDragEnd } = useSubtitleDrag({
    containerRef, subtitleOffset, subtitleOffsetX, setSubtitlePosition, activeSubtitleLines,
  });
  const [episodeListOpen, setEpisodeListOpen] = useState(false);
  const episodeListRef = useRef<HTMLDivElement>(null);

  useStableVolume({ videoRef });

  useSleepTimerPause({ videoRef });
  const playbackStartedAtRef = useRef(0);
  const firstFrameLoggedRef = useRef(false);
  const playbackTraceRef = useRef<{ id: string; write: (message: string, ...details: unknown[]) => void; snapshot?: () => unknown } | null>(null);

  const [playing, setPlaying] = useState(true);
  const [buffering, setBuffering] = useState(true);
  // A source change is a deliberate loading transition, not ordinary buffering. Keep the old
  // frame paused under the loading veil while an EMBED resolver works, then carry both the exact
  // position and the user's play/pause intent over to the replacement stream.
  const [switchingSource, setSwitchingSource] = useState(false);
  const pendingSourceSwitchRef = useRef<PendingSourceSwitch | null>(null);
  const [playbackError, setPlaybackError] = useState<string | null>(null);
  const [playbackRetryKey, setPlaybackRetryKey] = useState(0);
  const retryPositionMsRef = useRef<number | null>(null);
  // Read by the source-setup effect, which must not re-run (and reload the stream) when the saved
  // position it started from changes underneath it.
  const startPositionMsRef = useRef(startPositionMs);
  startPositionMsRef.current = startPositionMs;
  const [duration, setDuration] = useState(0);
  // Setting a new source on the same <video> element resets its own currentTime/duration to 0/NaN
  // the instant it happens, well before the replacement stream's metadata (and the seek back to
  // where playback was) arrives - long enough that onTimeUpdate/onLoadedMetadata below faithfully
  // report that transient 0:00/0:00 into state. Purely a display glitch (the resume-to-position
  // logic elsewhere already uses `pendingSourceSwitchRef`, not this), so it's fixed the same way:
  // freeze what the clock/seek bar *show* at the values they held right before the switch, for as
  // long as one is in flight, instead of tracking the element through its reset.
  const frozenDisplayRef = useRef<{ time: number; duration: number } | null>(null);
  const { armPlaybackTimeout, reportPlaybackFailure, playbackTimeoutRef, loadActivityRef } = usePlaybackRecovery({
    videoRef, link, t, playbackFailureRef, playbackTraceRef, pendingSourceSwitchRef, frozenDisplayRef, setPlaybackError, setBuffering, setSwitchingSource,
  });
  // Seeded from the persisted preference rather than the element's own 1.0 default, so the very
  // first controls render already shows the volume this episode is about to play at.
  const [volume, setVolume] = useState(storedVolume);
  const [muted, setMuted] = useState(storedMuted);
  const { controlsVisible, setControlsVisible, hideTimerRef, wake } = useControlsVisibility({ playing, settingsOpen, episodeListOpen });
  const { currentTime, buffered, updateTime, updateBuffered } = usePlaybackClock(controlsVisible);
  const { bottomBarRef, bottomBarHeight } = useBottomBarHeight();
  const [volumeHover, setVolumeHover] = useState(false);
  const { isFullscreen, isPip } = useFullscreenAndPip({ videoRef });
  // Mirrors the Android app's hold-to-fast-forward chip (top-center, "2×" + a fast-forward icon
  // in a dark rounded pill) - shown for as long as space stays held past the threshold below.
  const [fastForwardActive, setFastForwardActive] = useState(false);

  const { centerFlash, seekFlash, flashCenterIcon, flashSeek } = usePlayerFlashes();


  // Mirrors the Android app's decision (PlayerScreen.kt): trust the resolved link's own `type`
  // outright rather than sniffing the URL - a source can (and Miruro does) hand back an HLS
  // stream at a URL with no ".m3u8" in sight. There is no EMBED playback: a third-party player
  // page is never loaded into this player (see withoutUnplayableEmbeds in the main process and the
  // watch route), so `link` is always a stream this player can drive itself.

  const hlsInstanceRef = useRef<Hls | null>(null);
  const {
    translationValues, playerValues, qualityValues, audioTrackValues, setHlsAudio, hlsAudioInMenu,
    selectTranslation, selectPlayerName, selectQuality, selectAudioTrack, shownTranslation, shownPlayerName, shownQuality, shownAudioTrack,
  } = useLinkSelection({
    link, availableLinks, onSelectLink, sourceSwitching, switchingSource, videoRef, currentTime, duration, playing,
    armPlaybackTimeout, setSettingsOpen, setBuffering, setSwitchingSource, pendingSourceSwitchRef, frozenDisplayRef,
  });

  // --- the stream: headers, hls.js / dash.js / <video src>, teardown (hooks/useStreamSource.ts) ---
  const upscaleMode = usePlayerPrefsStore((s) => s.upscale);
  const [, recheckNative] = useReducer((count: number) => count + 1, 0);
  const native = playsNatively(link, upscaleMode);
  useStreamSource({
    native, onNativeRefused: recheckNative,
    videoRef, link, playbackRetryKey, armPlaybackTimeout, reportPlaybackFailure, setPlaybackError, setBuffering, setHlsAudio,
    playbackTraceRef, playbackStartedAtRef, firstFrameLoggedRef, playbackTimeoutRef, elementOwnsSourceRef, loadActivityRef,
    hlsInstanceRef, pendingSourceSwitchRef, retryPositionMsRef, startPositionMsRef, preferredAudioTrackRef, refreshStreamRef,
  });

  // --- openings / endings and the skip button (hooks/useSkipSegments.ts) ---
  const { segmentsRef, activeSegment, skipCountdown, dismissedSegmentKey, checkActiveSegment, skipSegmentNow, dismissSegmentPrompt } = useSkipSegments({
    episodeId: currentEpisodeId,
    link, videoRef, fetchSkipTimes, playing, buffering, autoSkipSegments, skipCountdownSeconds,
  });

  // --- thumbnail for the history page (hooks/useThumbnailCapture.ts) ---
  useThumbnailCapture({ videoRef, link, onCaptureThumbnail });

  // --- <video> element events (hooks/useVideoEvents.ts) ---
  const checkingNextEpisode = useVideoEvents({
    videoRef, link, startPositionMs, playbackSpeed, autoPlayNextEpisode,
    onProgress, onPlayStateChange, onLinkReady, onNextEpisode, onNeedNextEpisode: onOpenEpisodes, nextEpisodeResolved, reportPlaybackFailure, armPlaybackTimeout, checkActiveSegment, setStoredVolume,
    setDuration, setCurrentTime: updateTime, setBuffered: updateBuffered, setPlaying, setBuffering, setPlaybackError, setSwitchingSource, setVolume, setMuted,
    playbackStartedAtRef, firstFrameLoggedRef, playbackTraceRef, playbackTimeoutRef, pendingSourceSwitchRef, retryPositionMsRef,
    frozenDisplayRef, loadActivityRef, elementOwnsSourceRef,
  });

  useAppliedVolumeAndSpeed({ videoRef, link, playbackSpeed });

  const { upscaleHostRef, upscaleState, upscaleNotice } = useUpscaler({ videoRef, link, t });

  useLoadGate({ videoRef, link, hlsInstanceRef, segmentsRef, autoSkipSegments, autoSkipDelaySeconds, dismissedSegmentKey });

  usePlayerPriority({ videoRef, link, offline: !!offlinePlayback });
  const lowerQuality = useLowerQualityOffer({
    videoRef, hlsInstanceRef, link, links: availableLinks, pickedByHand: !!pickedByHand, offline: !!offlinePlayback, selectQuality,
  });

  useMenuDismiss({ settingsOpen, setSettingsOpen, settingsRef, episodeListOpen, setEpisodeListOpen, episodeListRef, hideTimerRef });

  useMediaSession({ videoRef, title, episodeLabel });

  useHiddenWindowRendition({ hlsInstanceRef, link });

  const { pip, pipActive, enterPip } = useDevicePip({
    videoRef, hlsInstanceRef, link, unplayable, playing, buffering, onPrevEpisode, onNextEpisode, t, setSettingsOpen, setEpisodeListOpen, setControlsVisible,
  });

  // --- hold-to-2x, the phone's pinch and taps (hooks/usePointerHold.ts, usePinchZoom.ts, useMobileTaps.ts) ---
  const { endPointerHold, onVideoPointerDown, onVideoPointerUp, pointerHoldWasActiveRef } = usePointerHold({ videoRef, containerRef, playbackSpeed, setFastForwardActive });
  const { videoFill, zoomNotice, onPinchStart, onPinchMove, onPinchEnd, toggleFill } = usePinchZoom({ videoRef, containerRef, linkUrl: link?.url, endPointerHold });
  const { onMobileTap, cancelMobileSeek } = useMobileTaps({ videoRef, containerRef, flashSeek, setControlsVisible });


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
  const closeMenus = useCallback(() => {
    setSettingsOpen(false);
    setEpisodeListOpen(false);
  }, []);
  useKeyboardShortcuts({
    videoRef, selectedSubtitleIdRef, playbackSpeed,
    togglePlay, toggleMute, toggleFullscreenNow, onBack, wake, flashSeek, changeSubtitleDelay, setFastForwardActive,
    menusOpen: settingsOpen || episodeListOpen,
    closeMenus,
  });

  const seekReturn = useSeekReturn({ videoRef, setCurrentTime: updateTime });
  const { seekBarRef, seeking, hoverRatio, onSeekPointerDown, onSeekAreaMouseMove, onSeekAreaMouseLeave } = useSeekBar({ videoRef, duration, setCurrentTime: updateTime, onSeekStart: cancelMobileSeek, onSeekEnd: seekReturn.onSeekEnd });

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
  const selectEpisode = useCallback((episodeId: string) => {
    setEpisodeListOpen(false);
    if (episodeId !== currentEpisodeId) onSelectEpisode?.(episodeId);
  }, [currentEpisodeId, onSelectEpisode]);
  const episodeListPanel = episodesLoading || !episodes
    ? <EpisodeListSkeleton title={t("detail.episodes")} />
    : <EpisodeListPanel
        episodes={episodes}
        currentEpisodeId={currentEpisodeId}
        onSelect={selectEpisode}
        progress={episodeProgress ?? NO_PROGRESS}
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
    startPage={settingsStartPage}
    onOpenDub={() => onOpenEpisodes?.()}
    dubLoading={episodesLoading ?? false}
    onSelectDub={(id) => {
      setSettingsOpen(false);
      if (id === selectedDubId) return;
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
    linkOfQuality={(quality) => (link ? pickLinkForQuality(availableLinks ?? [], link, quality) : undefined)}
    audioTrackOptions={offlinePlayback ? [] : hlsAudioInMenu ? hlsAudioInMenu.labels : audioTrackValues}
    selectedAudioTrack={hlsAudioInMenu ? hlsAudioInMenu.labels[hlsAudioInMenu.selected] : shownAudioTrack}
    onSelectAudioTrack={hlsAudioInMenu ? (label) => {
      const index = hlsAudioInMenu.labels.indexOf(label);
      if (index >= 0 && hlsAudioInMenu.pick) hlsAudioInMenu.pick(index);
      else if (index >= 0 && hlsInstanceRef.current) hlsInstanceRef.current.audioTrack = index;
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

  // Up top beside the title only picture-in-picture and the settings; the rest is the row under the
  // seek bar. Both menus open as a window in the middle of the screen.
  const openSettings = (startPage: "main" | "dub") => {
    setSettingsStartPage(startPage);
    setEpisodeListOpen(false);
    setSettingsOpen(true);
  };
  const mobileTopActions = <MobileTopActions showPip={!!pip} enterPip={() => void enterPip()} link={link} unplayable={unplayable} openSettings={() => openSettings("main")} />;
  const pickedDub = (dubOptions ?? []).find((dub) => dub.id === selectedDubId);
  const mobileQuickActions = <MobileQuickActions
    openEpisodes={episodesLoading || !episodes || episodes.length > 1 ? () => { onOpenEpisodes?.(); setSettingsOpen(false); setEpisodeListOpen(true); } : null}
    // Shown whenever the settings show their dub row (PlayerSettingsMenu's hideDubRow): the list may only
    // be read once it is opened, so its length alone says nothing yet.
    dub={(dubOptions ?? []).length <= 1 && isGenericDubTitle((dubOptions ?? [])[0]?.title)
      ? null
      : { title: pickedDub && !isGenericDubTitle(pickedDub.title) ? pickedDub.title : t("watch.settings.dub"), open: () => { onOpenEpisodes?.(); openSettings("dub"); } }}
    subtitlesOn={!!selectedSubtitleId}
    toggleSubtitles={subtitleOptions.length > 0 ? () => setSelectedSubtitleId(selectedSubtitleId ? null : subtitleOptions[0].id) : null}
    videoFill={videoFill}
    toggleFill={toggleFill}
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
      className={cn("group/player relative h-full w-full select-none overflow-hidden bg-black", !controlsVisible && "**:cursor-none! cursor-none")}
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
        onChooseAlternative={playerValues.length > 1 || qualityValues.length > 1 || translationValues.length > 1 ? () => openSettings("main") : undefined}
      />
      {checkingNextEpisode && <div className="pointer-events-none absolute inset-x-4 top-[16%] z-40 mx-auto w-fit rounded-xl bg-black/80 px-4 py-2 text-sm text-white" role="status">
        {t("watch.checkingNextEpisode")}
      </div>}
      {subtitleNeedsSelection && !checkingNextEpisode && <div className="pointer-events-none absolute inset-x-4 top-[16%] z-40 mx-auto w-fit rounded-xl bg-black/80 px-4 py-2 text-center text-sm text-white" role="status">
        {t("watch.chooseSubtitlesAgain")}
      </div>}

      <SkipPrompt
        link={link} sourceSwitching={sourceSwitching} switchingSource={switchingSource} buffering={buffering} activeSegment={activeSegment}
        dismissedSegmentKey={dismissedSegmentKey} controlsVisible={controlsVisible} bottomBarHeight={bottomBarHeight} autoSkipSegments={autoSkipSegments}
        dismissSegmentPrompt={dismissSegmentPrompt} skipSegmentNow={skipSegmentNow} skipCountdown={skipCountdown}
      />

      {link && !sourceSwitching && !switchingSource && !seeking && (
        <SeekReturnPrompt returnTo={seekReturn.returnTo} onReturn={seekReturn.goBack} controlsVisible={controlsVisible} bottomBarHeight={bottomBarHeight} />
      )}

      {/* One at a time: the way back is only there for a moment. */}
      {link && !sourceSwitching && !switchingSource && seekReturn.returnTo === null && (
        <LowerQualityPrompt
          offer={lowerQuality.offer} onAccept={lowerQuality.accept} onDismiss={lowerQuality.dismiss}
          controlsVisible={controlsVisible} bottomBarHeight={bottomBarHeight}
        />
      )}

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
          episodeListPanel={episodeListPanel} quickActions={mobileQuickActions}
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
