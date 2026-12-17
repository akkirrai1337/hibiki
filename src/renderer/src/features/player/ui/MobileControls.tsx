import { useTranslation } from "react-i18next";
import type { Dispatch, ReactNode, RefObject, SetStateAction } from "react";
import { AnimatePresence, motion } from "motion/react";
import { Captions, Expand, ListVideo, Mic, Pause, PictureInPicture2, Play, Settings, Shrink, SkipBack, SkipForward } from "lucide-react";
import type { PlayerLink } from "@shared/types";
import { cn } from "@/lib/cn";
import { stop, formatTime } from "../playerUtils";

export interface MobileTopActionsProps {
  showPip: boolean;
  enterPip: () => void;
  link: PlayerLink | undefined;
  unplayable: boolean | undefined;
  openSettings: () => void;
}

/** Up top beside the title, as YouTube keeps them: picture-in-picture and the settings. */
export function MobileTopActions({ showPip, enterPip, link, unplayable, openSettings }: MobileTopActionsProps) {
  const { t } = useTranslation();
  return (
    <div className="ml-auto flex shrink-0 items-center gap-1">
    {showPip && (
      <button onClick={(e) => { stop(e); enterPip(); }} disabled={!link || !!unplayable} aria-label={t("watch.player.pictureInPicture")} className={cn("flex h-10 w-10 items-center justify-center rounded-full", !link || unplayable ? "text-white/25" : "text-white active:bg-white/10")}>
        <PictureInPicture2 className="h-[22px] w-[22px]" strokeWidth={2} />
      </button>
    )}
    <button onClick={(e) => { stop(e); openSettings(); }} aria-label={t("nav.settings")} className="flex h-10 w-10 items-center justify-center rounded-full text-white active:bg-white/10">
      <Settings className="h-[22px] w-[22px]" strokeWidth={2} />
    </button>
  </div>
  );
}

export interface MobileQuickActionsProps {
  /** Null when there is no list to open (a single episode). */
  openEpisodes: (() => void) | null;
  /** The dub playing now, and opening the settings straight at the dub list; null with nothing to pick. */
  dub: { title: string; open: () => void } | null;
  subtitlesOn: boolean;
  /** Null with no subtitles to show. */
  toggleSubtitles: (() => void) | null;
  videoFill: boolean;
  toggleFill: () => void;
}

/**
 * The row under the seek bar: what is reached for while watching, one tap each, as on YouTube - round
 * icon buttons, their names for the screen reader. The dub alone keeps its words: which one is
 * playing is the point of it.
 */
export function MobileQuickActions({ openEpisodes, dub, subtitlesOn, toggleSubtitles, videoFill, toggleFill }: MobileQuickActionsProps) {
  const { t } = useTranslation();
  return (
    <div className="no-scrollbar -mx-1 flex items-center gap-2 overflow-x-auto px-1 pb-1">
      {openEpisodes && <QuickPill icon={ListVideo} label={t("detail.episodes")} onClick={openEpisodes} iconOnly />}
      {toggleSubtitles && <QuickPill icon={Captions} label={t("watch.settings.subtitles")} onClick={toggleSubtitles} active={subtitlesOn} iconOnly />}
      <QuickPill icon={videoFill ? Shrink : Expand} label={t("watch.player.fillToggle")} onClick={toggleFill} active={videoFill} iconOnly />
      {/* Last: the one with words closes the row after the round icons. */}
      {dub && <QuickPill icon={Mic} label={dub.title} onClick={dub.open} />}
    </div>
  );
}

function QuickPill({ icon: Icon, label, onClick, active, iconOnly }: { icon: typeof Mic; label: string; onClick: () => void; active?: boolean; iconOnly?: boolean }) {
  return (
    <button
      onClick={(e) => { stop(e); onClick(); }}
      aria-pressed={active}
      aria-label={iconOnly ? label : undefined}
      className={cn(
        "flex h-9 shrink-0 items-center justify-center rounded-full text-[13px] font-semibold transition-colors",
        iconOnly ? "w-9" : "gap-2 px-3.5",
        active ? "bg-white text-black active:bg-white/85" : "bg-white/14 text-white active:bg-white/24",
      )}
    >
      <Icon className="h-[17px] w-[17px] shrink-0" strokeWidth={2} />
      {!iconOnly && <span className="max-w-[11rem] truncate">{label}</span>}
    </button>
  );
}

export interface MobileControlsProps {
  controlsVisible: boolean;
  playbackError: string | null;
  unplayable: boolean | undefined;
  onPrevEpisode: (() => void) | undefined;
  togglePlay: () => void;
  wake: () => void;
  busy: boolean;
  playing: boolean;
  onNextEpisode: (() => void) | undefined;
  bottomBarRef: RefObject<HTMLDivElement | null>;
  stopOnControl: (e: React.SyntheticEvent) => void;
  timeLabelChars: number;
  displayCurrentTime: number;
  seeking: boolean;
  hoverRatio: number | null;
  duration: number;
  seekBarRef: RefObject<HTMLDivElement | null>;
  onSeekPointerDown: (e: React.PointerEvent) => void;
  bufferedPercent: number;
  playedPercent: number;
  toggleRemainingTime: () => void;
  showRemainingTime: boolean;
  displayDuration: number;
  settingsOpen: boolean;
  episodeListOpen: boolean;
  setSettingsOpen: Dispatch<SetStateAction<boolean>>;
  setEpisodeListOpen: Dispatch<SetStateAction<boolean>>;
  settingsRef: RefObject<HTMLDivElement | null>;
  episodeListRef: RefObject<HTMLDivElement | null>;
  settingsMenu: ReactNode;
  episodeListPanel: ReactNode;
  /** The row under the seek bar (MobileQuickActions). */
  quickActions: ReactNode;
}

export function MobileControls({ controlsVisible, playbackError, unplayable, onPrevEpisode, togglePlay, wake, busy, playing, onNextEpisode, bottomBarRef, stopOnControl, timeLabelChars, displayCurrentTime, seeking, hoverRatio, duration, seekBarRef, onSeekPointerDown, bufferedPercent, playedPercent, toggleRemainingTime, showRemainingTime, displayDuration, settingsOpen, episodeListOpen, setSettingsOpen, setEpisodeListOpen, settingsRef, episodeListRef, settingsMenu, episodeListPanel, quickActions }: MobileControlsProps) {
  const { t } = useTranslation();
  return (
    <>
    {/* Gone while an error is up: the error's own message and retry take the middle of the screen. */}
    <div className={cn("pointer-events-none absolute inset-0 z-5 flex items-center justify-center gap-12 transition-opacity duration-300", controlsVisible ? "opacity-100" : "opacity-0", (playbackError || unplayable) && "hidden")}>
      <button
        onClick={(e) => { stop(e); onPrevEpisode?.(); }}
        disabled={!onPrevEpisode}
        aria-label={t("watch.player.previousEpisode", { defaultValue: "Previous episode" })}
        className={cn("flex h-12 w-12 items-center justify-center rounded-full bg-black/40", controlsVisible && "pointer-events-auto", onPrevEpisode ? "text-white active:bg-black/60" : "text-white/25")}
      >
        <SkipBack className="h-6 w-6 fill-current" strokeWidth={1.5} />
      </button>
      {/* The spinner takes this spot while there is nothing to play yet. */}
      <button
        onClick={(e) => { stop(e); togglePlay(); wake(); }}
        className={cn("flex h-16 w-16 items-center justify-center rounded-full bg-black/45 text-white active:bg-black/65", controlsVisible && !busy && "pointer-events-auto", busy && "invisible")}
      >
        {playing ? <Pause className="h-8 w-8 fill-current" strokeWidth={0} /> : <Play className="ml-1 h-8 w-8 fill-current" strokeWidth={0} />}
      </button>
      <button
        onClick={(e) => { stop(e); onNextEpisode?.(); }}
        disabled={!onNextEpisode}
        aria-label={t("watch.player.nextEpisode", { defaultValue: "Next episode" })}
        className={cn("flex h-12 w-12 items-center justify-center rounded-full bg-black/40", controlsVisible && "pointer-events-auto", onNextEpisode ? "text-white active:bg-black/60" : "text-white/25")}
      >
        <SkipForward className="h-6 w-6 fill-current" strokeWidth={1.5} />
      </button>
    </div>
    <div
      ref={bottomBarRef}
      className={cn("absolute inset-x-0 bottom-0 z-6 bg-linear-to-t from-black/80 to-transparent pt-10 transition-opacity duration-300", controlsVisible ? "opacity-100" : "pointer-events-none opacity-0")}
      style={{ paddingLeft: "max(1.25rem, var(--safe-left))", paddingRight: "max(1.25rem, var(--safe-right))", paddingBottom: "max(0.375rem, var(--safe-bottom))" }}
      onClick={stopOnControl}
    >
      <div className="flex items-center gap-3">
        <span className="shrink-0 text-left text-[13px] font-medium tabular-nums text-zinc-100" style={{ minWidth: `${timeLabelChars}ch` }}>{formatTime(displayCurrentTime)}</span>
        {/* A tall strip to land a thumb on; the visible track stays thin, the thumb always shown. */}
        <div className="relative min-w-0 flex-1">
          {seeking && hoverRatio !== null && duration > 0 && (
            <div className="absolute bottom-full mb-1 -translate-x-1/2 rounded-md bg-red-600 px-2 py-1 text-xs font-bold tabular-nums text-white shadow-lg" style={{ left: `${hoverRatio * 100}%` }}>
              {formatTime(hoverRatio * duration)}
            </div>
          )}
          <div ref={seekBarRef} onPointerDown={onSeekPointerDown} className="relative flex h-9 touch-none items-center">
            <div className="relative h-[3px] w-full overflow-hidden rounded-full bg-white/25 shadow-[0_1px_3px_rgba(0,0,0,0.7)]">
              <div className="absolute inset-0 origin-left bg-white/45" style={{ transform: `scaleX(${bufferedPercent / 100})` }} />
              <div className="absolute inset-0 origin-left bg-red-600" style={{ transform: `scaleX(${playedPercent / 100})` }} />
            </div>
            <div className="pointer-events-none absolute inset-x-0 flex items-center" style={{ transform: `translateX(${playedPercent}%)` }}>
              <div className={cn("h-3 w-3 -translate-x-1/2 rounded-full bg-red-600 shadow-[0_1px_4px_rgba(0,0,0,0.8)] transition-transform", seeking && "scale-[1.3333]")} />
            </div>
          </div>
        </div>
        <button onClick={(e) => { stop(e); toggleRemainingTime(); }} className="shrink-0 py-2 text-right text-[13px] font-medium tabular-nums text-zinc-100" style={{ minWidth: `${timeLabelChars + 1}ch` }}>
          {showRemainingTime ? `-${formatTime(Math.max(0, displayDuration - displayCurrentTime))}` : formatTime(displayDuration)}
        </button>
      </div>
      {quickActions}
    </div>
    <AnimatePresence>
      {(settingsOpen || episodeListOpen) && (
        // A window in the middle of the screen, over the dimmed video - the settings and the episode
        // list alike - rather than a panel pushed in from the side.
        <motion.div
          key="panel"
          className="absolute inset-0 z-30 flex items-center justify-center"
          style={{ paddingLeft: "max(1rem, var(--safe-left))", paddingRight: "max(1rem, var(--safe-right))", paddingTop: "max(0.75rem, var(--safe-top))", paddingBottom: "max(0.75rem, var(--safe-bottom))" }}
          onClick={stop}
        >
          <motion.div initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }} transition={{ duration: 0.15 }}
            className="absolute inset-0 bg-black/60" onClick={() => { setSettingsOpen(false); setEpisodeListOpen(false); }} />
          <motion.div
            // The menus' own refs, so their outside-click closing (see the effects above) knows taps
            // inside the window from taps on the dimmed video around it.
            ref={settingsOpen ? settingsRef : episodeListRef}
            // Opacity and one transform only, so WebView runs it without JS on every frame.
            initial={{ opacity: 0, transform: "scale(0.96)" }}
            animate={{ opacity: 1, transform: "scale(1)" }}
            exit={{ opacity: 0, transform: "scale(0.96)" }}
            transition={{ duration: 0.16, ease: "easeOut" }}
            data-player-panel=""
            className="relative max-h-full w-[min(420px,100%)] overflow-y-auto overscroll-contain rounded-2xl border border-white/10 bg-[#141418] py-2 shadow-2xl"
          >
            {settingsOpen ? settingsMenu : episodeListPanel}
          </motion.div>
        </motion.div>
      )}
    </AnimatePresence>
    </>
  );
}
