import { useTranslation } from "react-i18next";
import type { Dispatch, ReactNode, RefObject, SetStateAction } from "react";
import type { SubtitleOption } from "../types";
import { Captions, ListVideo, Maximize, Minimize, Pause, PictureInPicture2, Play, Settings, SkipBack, SkipForward, Volume1, Volume2, VolumeX } from "lucide-react";
import type { Episode } from "@shared/types";
import { cn } from "@/lib/cn";
import { VOLUME_STEP } from "../constants";
import { stop, formatTime } from "../playerUtils";

export interface DesktopControlsProps {
  bottomBarRef: RefObject<HTMLDivElement | null>;
  controlsVisible: boolean;
  onSeekAreaMouseMove: (e: React.MouseEvent) => void;
  onSeekAreaMouseLeave: () => void;
  hoverRatio: number | null;
  duration: number;
  seekBarRef: RefObject<HTMLDivElement | null>;
  onSeekPointerDown: (e: React.PointerEvent) => void;
  bufferedPercent: number;
  playedPercent: number;
  toggleRemainingTime: () => void;
  showRemainingTime: boolean;
  displayDuration: number;
  displayCurrentTime: number;
  onPrevEpisode: (() => void) | undefined;
  togglePlay: () => void;
  playing: boolean;
  onNextEpisode: (() => void) | undefined;
  setVolumeHover: Dispatch<SetStateAction<boolean>>;
  videoRef: RefObject<HTMLVideoElement | null>;
  volumeHover: boolean;
  muted: boolean;
  volume: number;
  onVolumeInput: (e: React.ChangeEvent<HTMLInputElement>) => void;
  onMuteButtonClick: (e: React.MouseEvent) => void;
  setSelectedSubtitleId: Dispatch<SetStateAction<string | null>>;
  selectedSubtitleId: string | null;
  subtitleOptions: SubtitleOption[];
  episodesLoading: boolean | undefined;
  episodes: Episode[] | undefined;
  episodeListRef: RefObject<HTMLDivElement | null>;
  onOpenEpisodes: (() => void) | undefined;
  setEpisodeListOpen: Dispatch<SetStateAction<boolean>>;
  episodeListOpen: boolean;
  episodeListPanel: ReactNode;
  togglePip: (e: React.MouseEvent) => void;
  isPip: boolean;
  settingsRef: RefObject<HTMLDivElement | null>;
  setSettingsOpen: Dispatch<SetStateAction<boolean>>;
  settingsOpen: boolean;
  settingsMenu: ReactNode;
  toggleFullscreen: (e: React.MouseEvent) => void;
  isFullscreen: boolean;
}

export function DesktopControls({ bottomBarRef, controlsVisible, onSeekAreaMouseMove, onSeekAreaMouseLeave, hoverRatio, duration, seekBarRef, onSeekPointerDown, bufferedPercent, playedPercent, toggleRemainingTime, showRemainingTime, displayDuration, displayCurrentTime, onPrevEpisode, togglePlay, playing, onNextEpisode, setVolumeHover, videoRef, volumeHover, muted, volume, onVolumeInput, onMuteButtonClick, setSelectedSubtitleId, selectedSubtitleId, subtitleOptions, episodesLoading, episodes, episodeListRef, onOpenEpisodes, setEpisodeListOpen, episodeListOpen, episodeListPanel, togglePip, isPip, settingsRef, setSettingsOpen, settingsOpen, settingsMenu, toggleFullscreen, isFullscreen }: DesktopControlsProps) {
  const { t } = useTranslation();
  const VolumeIcon = muted || volume === 0 ? VolumeX : volume < 0.5 ? Volume1 : Volume2;
  return (
    <>
      <div ref={bottomBarRef} className={cn("absolute inset-x-0 bottom-0 bg-linear-to-t from-black/85 to-transparent px-6 pb-4 pt-10 transition-opacity duration-300", controlsVisible ? "opacity-100" : "pointer-events-none opacity-0")} onClick={stop}>
        {/* Seek bar: transparent track, white = buffered, red = played */}
        <div className="relative" onMouseMove={onSeekAreaMouseMove} onMouseLeave={onSeekAreaMouseLeave}>
          {hoverRatio !== null && duration > 0 && (
            <div
              className="absolute bottom-full mb-2.5 -translate-x-1/2 select-text rounded-md bg-red-600 px-2 py-1 text-xs font-bold tabular-nums text-white shadow-lg"
              style={{ left: `${hoverRatio * 100}%` }}
              onClick={stop}
            >
              {formatTime(hoverRatio * duration)}
            </div>
          )}
          <div
            ref={seekBarRef}
            onPointerDown={onSeekPointerDown}
            className="group/seek relative flex h-4 cursor-pointer items-center"
          >
            {/* The bar sits on top of the video itself, so its own contrast cannot be assumed:
                over a bright scene a thin red line on a translucent track disappears. The track
                gets a dark edge beneath it and the played part a faint glow of its own colour,
                which reads on light and dark frames alike without making the bar heavier. */}
            <div className="relative h-[3px] w-full overflow-hidden rounded-full bg-white/20 shadow-[0_1px_3px_rgba(0,0,0,0.7)] transition-[height] group-hover/seek:h-[5px]">
              <div className="absolute inset-y-0 left-0 bg-white/45" style={{ width: `${bufferedPercent}%` }} />
              <div
                className="absolute inset-y-0 left-0 bg-red-600 shadow-[0_0_8px_rgba(239,68,68,0.75)]"
                style={{ width: `${playedPercent}%` }}
              />
            </div>
            <div
              className="absolute h-3 w-3 -translate-x-1/2 rounded-full bg-red-600 opacity-0 shadow-[0_1px_4px_rgba(0,0,0,0.8)] ring-2 ring-black/25 transition-opacity group-hover/seek:opacity-100"
              style={{ left: `${playedPercent}%` }}
            />
          </div>
        </div>

        <div className="mt-1 flex items-center">
          <div className="flex flex-1 items-center">
            {/* Click to switch between elapsed and what is left. Both readings answer different
                questions - how far in am I, and can I finish this before I have to go - and which
                one someone wants is a habit, so the choice is remembered. */}
            <button
              onClick={(e) => { stop(e); toggleRemainingTime(); }}
              title={t("watch.toggleTimeDisplay")}
              className="shrink-0 rounded-sm px-1 py-0.5 text-xs font-medium tabular-nums text-zinc-300 transition-colors hover:bg-white/10 hover:text-white"
            >
              {showRemainingTime
                ? `-${formatTime(Math.max(0, displayDuration - displayCurrentTime))}`
                : `${formatTime(displayCurrentTime)} / ${formatTime(displayDuration)}`}
            </button>
          </div>

          <div className="flex items-center justify-center gap-3">
            <button
              onClick={(e) => { stop(e); onPrevEpisode?.(); }}
              disabled={!onPrevEpisode}
              className={cn("flex h-10 w-10 items-center justify-center rounded-full transition-colors", onPrevEpisode ? "text-white/80 hover:bg-white/10 hover:text-white" : "cursor-default text-white/20")}
            >
              <SkipBack className="h-5 w-5" strokeWidth={2} />
            </button>
            <button onClick={(e) => { stop(e); togglePlay(); }} className="flex h-12 w-12 items-center justify-center rounded-full bg-white/10 text-white transition-colors hover:bg-white/20">
              {playing ? <Pause className="h-6 w-6 fill-current" strokeWidth={0} /> : <Play className="ml-0.5 h-6 w-6 fill-current" strokeWidth={0} />}
            </button>
            <button
              onClick={(e) => { stop(e); onNextEpisode?.(); }}
              disabled={!onNextEpisode}
              className={cn("flex h-10 w-10 items-center justify-center rounded-full transition-colors", onNextEpisode ? "text-white/80 hover:bg-white/10 hover:text-white" : "cursor-default text-white/20")}
            >
              <SkipForward className="h-5 w-5" strokeWidth={2} />
            </button>
          </div>

          <div className="flex flex-1 items-center justify-end gap-1">
            {/* Fixed-size box so the slider expands via absolute positioning — hovering it must
                never reflow the mute button or the settings/fullscreen buttons next to it. */}
            {/* 48px of hover zone around a 32px button, the negative margin giving the extra
                back to the layout - crossing the gap between the button and the slider must not
                count as leaving, or the slider collapses on the way to it. */}
            <div
              className="relative -m-2 flex h-12 w-12 shrink-0 items-center justify-center"
              onMouseEnter={() => setVolumeHover(true)}
              onMouseLeave={() => setVolumeHover(false)}
              onWheel={(event) => {
                event.preventDefault();
                event.stopPropagation();
                const video = videoRef.current;
                if (!video || event.deltaY === 0) return;
                video.volume = Math.min(1, Math.max(0, video.volume + (event.deltaY < 0 ? VOLUME_STEP : -VOLUME_STEP)));
                video.muted = video.volume === 0;
              }}
            >
              {/* h-8, not the input's own height: a range input is a ~16px band, and aiming at
                  16px of a track that only appears on hover means the slightest vertical drift
                  collapses it mid-drag. The taller box is transparent, so nothing looks different
                  - there is just somewhere to be. */}
              <div className={cn("absolute right-full top-1/2 -mr-2 flex h-8 -translate-y-1/2 items-center overflow-hidden transition-[width] duration-200 ease-out", volumeHover ? "w-20" : "w-0")}>
                <input
                  type="range"
                  min={0}
                  max={1}
                  step={0.01}
                  value={muted ? 0 : volume}
                  onChange={onVolumeInput}
                  onClick={stop}
                  className="h-6 w-20 shrink-0 cursor-pointer accent-red-600"
                />
              </div>
              <button onClick={onMuteButtonClick} className="relative z-10 flex h-8 w-8 items-center justify-center text-white/80 transition-colors hover:text-white">
                <VolumeIcon className="h-[18px] w-[18px]" strokeWidth={2} />
              </button>
            </div>
            {/* YouTube's CC button: one click on/off, and "on" is simply the first track in the list -
                picking a specific one (or adding a file) lives in the settings menu. Always there,
                greyed out and inert while there is nothing to turn on. */}
            <button
              onClick={(e) => { stop(e); setSelectedSubtitleId(selectedSubtitleId ? null : subtitleOptions[0].id); }}
              disabled={subtitleOptions.length === 0}
              title={t("watch.settings.subtitles")}
              aria-pressed={!!selectedSubtitleId}
              className={cn(
                "relative flex h-8 w-8 shrink-0 items-center justify-center transition-colors",
                subtitleOptions.length === 0 ? "cursor-default text-white/25" : selectedSubtitleId ? "text-white" : "text-white/80 hover:text-white",
              )}
            >
              <Captions className="h-[18px] w-[18px]" strokeWidth={2} />
              <span className={cn("absolute bottom-0.5 h-[2px] w-4 rounded-full bg-accent transition-opacity", selectedSubtitleId ? "opacity-100" : "opacity-0")} />
            </button>
            {(episodesLoading || !episodes || episodes.length > 1) && (
              <div ref={episodeListRef} className="relative">
                <button
                  onClick={(e) => { stop(e); onOpenEpisodes?.(); setEpisodeListOpen((v) => !v); }}
                  className={cn("flex h-8 w-8 shrink-0 items-center justify-center transition-colors", episodeListOpen ? "text-white" : "text-white/80 hover:text-white")}
                >
                  <ListVideo className="h-[18px] w-[18px]" strokeWidth={2} />
                </button>
                {episodeListOpen && (
                  <div onClick={stop} className="absolute bottom-full right-0 z-20 mb-3 overflow-hidden rounded-xl border border-white/10 bg-[#1d1c22] shadow-2xl">
                    {episodeListPanel}
                  </div>
                )}
              </div>
            )}
            <button
              onClick={togglePip}
              className={cn("flex h-8 w-8 shrink-0 items-center justify-center transition-colors", isPip ? "text-white" : "text-white/80 hover:text-white")}
            >
              <PictureInPicture2 className="h-[18px] w-[18px]" strokeWidth={2} />
            </button>
            <div ref={settingsRef} className="relative">
              <button
                onClick={(e) => { stop(e); setSettingsOpen((v) => !v); }}
                className={cn("flex h-8 w-8 shrink-0 items-center justify-center transition-colors", settingsOpen ? "text-white" : "text-white/80 hover:text-white")}
              >
                <Settings className="h-[18px] w-[18px]" strokeWidth={2} />
              </button>
              {settingsOpen && (
                <div onClick={stop} className="absolute bottom-full right-0 z-20 mb-3 overflow-hidden rounded-xl border border-white/10 bg-[#1d1c22] shadow-2xl">
                  {settingsMenu}
                </div>
              )}
            </div>
            <button onClick={toggleFullscreen} className="flex h-8 w-8 shrink-0 items-center justify-center text-white/80 transition-colors hover:text-white">
              {isFullscreen ? <Minimize className="h-[18px] w-[18px]" strokeWidth={2} /> : <Maximize className="h-[18px] w-[18px]" strokeWidth={2} />}
            </button>
          </div>
        </div>
      </div>
    </>
  );
}
