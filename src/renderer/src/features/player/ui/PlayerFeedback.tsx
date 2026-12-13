import { useTranslation } from "react-i18next";
import { AnimatePresence, motion } from "motion/react";
import { ChevronsLeft, ChevronsRight, Expand, FastForward, Shrink, Pause, Play, Timer } from "lucide-react";
import { formatSubtitleDelay } from "@/lib/subtitleDelay";
import { cn } from "@/lib/cn";
import { isMobile } from "@/lib/mobile";
import { FLASH_DURATION_MS } from "../constants";
import { SeekArrowIcon } from "../overlays";

export interface PlayerFeedbackProps {
  zoomNotice: { kind: "fill" | "fit" | "zoom"; scale: number; id: number; } | null;
  subtitleDelayNotice: { ms: number; id: number; } | null;
  fastForwardActive: boolean;
  centerFlash: { id: number; icon: "play" | "pause"; } | null;
  seekFlash: { streakId: number; direction: "back" | "forward"; totalSeconds: number; pulse: number; } | null;
}

export function PlayerFeedback({ zoomNotice, subtitleDelayNotice, fastForwardActive, centerFlash, seekFlash }: PlayerFeedbackProps) {
  const { t, i18n } = useTranslation();
  return (
    <>
      <AnimatePresence>
        {zoomNotice && (
          <motion.div
            key={zoomNotice.id}
            initial={{ opacity: 0, scale: 0.92 }}
            animate={{ opacity: 1, scale: 1 }}
            exit={{ opacity: 0, scale: 0.96 }}
            transition={{ duration: 0.15, ease: "easeOut" }}
            className="pointer-events-none absolute inset-x-0 top-7 z-10 flex justify-center"
          >
            <div className="flex items-center gap-2 rounded-2xl bg-black/70 px-3 py-[7px] text-base font-medium text-white">
              {zoomNotice.kind === "fit" ? <Shrink className="h-[18px] w-[18px]" strokeWidth={2} /> : <Expand className="h-[18px] w-[18px]" strokeWidth={2} />}
              {zoomNotice.kind === "zoom" ? `${zoomNotice.scale.toFixed(1)}×` : t(zoomNotice.kind === "fill" ? "watch.player.zoomFill" : "watch.player.zoomFit")}
            </div>
          </motion.div>
        )}
      </AnimatePresence>

      {/* The same pill as the zoom one above, for a shift made with Z/X or the timing page. */}
      <AnimatePresence>
        {subtitleDelayNotice && (
          <motion.div
            key={subtitleDelayNotice.id}
            initial={{ opacity: 0, scale: 0.92 }}
            animate={{ opacity: 1, scale: 1 }}
            exit={{ opacity: 0, scale: 0.96 }}
            transition={{ duration: 0.15, ease: "easeOut" }}
            className="pointer-events-none absolute inset-x-0 top-7 z-10 flex justify-center"
          >
            <div className="flex items-center gap-2 rounded-2xl bg-black/70 px-3 py-[7px] text-base font-medium tabular-nums text-white">
              <Timer className="h-[18px] w-[18px]" strokeWidth={2} />
              {t("watch.subtitleDelay.notice", { value: formatSubtitleDelay(subtitleDelayNotice.ms, i18n.language, t("watch.subtitleDelay.secondsUnit")) })}
            </div>
          </motion.div>
        )}
      </AnimatePresence>

      {/* Mirrors the Android app's hold-to-fast-forward chip exactly: top-center, a dark rounded
          pill with "2×" then a fast-forward icon, fade+scale in/out. */}
      <AnimatePresence>
        {fastForwardActive && (
          <motion.div
            initial={{ opacity: 0, scale: 0.92 }}
            animate={{ opacity: 1, scale: 1 }}
            exit={{ opacity: 0, scale: 0.96 }}
            transition={{ duration: 0.15, ease: "easeOut" }}
            className="pointer-events-none absolute inset-x-0 top-7 z-10 flex justify-center"
          >
            <div className="flex items-center gap-[3px] rounded-2xl bg-black/70 py-[7px] pl-3 pr-2.5">
              <span className="text-base font-medium text-white">2×</span>
              <FastForward className="h-[19px] w-[19px] fill-white text-white" strokeWidth={0} />
            </div>
          </motion.div>
        )}
      </AnimatePresence>

      {/* Not on the phone: there the big play/pause button itself already says what happened. */}
      <AnimatePresence>
        {!isMobile && centerFlash && (
          <motion.div
            key={centerFlash.id}
            initial={{ opacity: 0.9, scale: 0.7 }}
            animate={{ opacity: 0, scale: 1.35 }}
            transition={{ duration: FLASH_DURATION_MS / 1000, ease: "easeOut" }}
            className="pointer-events-none absolute inset-0 z-10 flex items-center justify-center"
          >
            <div className="flex h-20 w-20 items-center justify-center rounded-full bg-black/60">
              {centerFlash.icon === "play" ? (
                <Play className="ml-1 h-9 w-9 fill-white text-white" strokeWidth={0} />
              ) : (
                <Pause className="h-9 w-9 fill-white text-white" strokeWidth={0} />
              )}
            </div>
          </motion.div>
        )}
      </AnimatePresence>

      {/* Matches the Android app's double-tap seek overlay: a plain arrow (drawn twice, offset
          black copy behind a white one for a cheap drop-shadow) next to a signed "+5"/"-5", no
          pill background. The arrow sits in its own fixed-size, absolutely-positioned slot with
          its own nested AnimatePresence keyed by `pulse` - each additional press within the
          accumulation window swaps in a fresh arrow that slides in from center as the previous
          one slides out to the edge, all in that same slot, which is what makes spamming the key
          read as one continuously "nudged" arrow instead of a pile of separately-timed icons each
          fading out on their own (the previous bug). The outer fade is keyed by `streakId`
          instead, which only changes when a new streak starts - it stays mounted (and its own
          auto-hide timer keeps getting pushed back, see the effect above) across every pulse in
          the same streak. */}
      {/* Phone: the double tap's answer fills the side that was tapped - a soft arc with the arrows and
          the running total centred in it, the way a phone's own video players show it. */}
      <AnimatePresence>
        {isMobile && seekFlash && (
          <motion.div
            key={seekFlash.streakId}
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            transition={{ duration: 0.18, ease: "easeOut" }}
            className={cn(
              "pointer-events-none absolute inset-y-0 z-10 flex w-[36%] flex-col items-center justify-center gap-1.5 bg-white/[.07]",
              seekFlash.direction === "back" ? "left-0 rounded-r-[50%]" : "right-0 rounded-l-[50%]",
            )}
          >
            <motion.span key={seekFlash.pulse} initial={{ opacity: 0.4, scale: 0.85 }} animate={{ opacity: 1, scale: 1 }} transition={{ duration: 0.18 }}>
              {seekFlash.direction === "back" ? <ChevronsLeft className="h-9 w-9 text-white" strokeWidth={2.25} /> : <ChevronsRight className="h-9 w-9 text-white" strokeWidth={2.25} />}
            </motion.span>
            <span className="text-[15px] font-semibold tabular-nums text-white [text-shadow:0_1px_6px_rgba(0,0,0,0.6)]">
              {seekFlash.direction === "back" ? "−" : "+"}{seekFlash.totalSeconds}
            </span>
          </motion.div>
        )}
      </AnimatePresence>
      <AnimatePresence>
        {!isMobile && seekFlash && (
          <motion.div
            key={seekFlash.streakId}
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            transition={{ duration: 0.18, ease: "easeOut" }}
            className={cn(
              "pointer-events-none absolute top-1/2 z-10 flex -translate-y-1/2 items-center gap-1",
              seekFlash.direction === "back" ? "left-14" : "right-14",
            )}
          >
            {seekFlash.direction === "back" && (
              <span className="relative h-7 w-7">
                <AnimatePresence initial={false}>
                  <motion.span
                    key={seekFlash.pulse}
                    className="absolute inset-0"
                    initial={{ opacity: 0, x: 16 }}
                    animate={{ opacity: 1, x: 0 }}
                    exit={{ opacity: 0, x: -16 }}
                    transition={{ duration: 0.18, ease: "easeOut" }}
                  >
                    <SeekArrowIcon direction="back" />
                  </motion.span>
                </AnimatePresence>
              </span>
            )}
            {/* Measured directly against the real rendered lucide icon (React DevTools-mounted in
                a live copy of this page, not a hand-copied SVG approximation): the digit's ink
                sits lower than the arrow's, box-centering notwithstanding - font metrics, not
                something line-height/leading fixes. The exact offset shifts slightly with the
                window's device pixel ratio (font hinting snaps to the device grid, SVG doesn't),
                so this errs a little past the 1x measurement rather than under-correcting again. */}
            <span className="[transform:translateY(-4px)] text-2xl leading-none font-bold tabular-nums text-white [text-shadow:2px_2px_10px_rgba(0,0,0,0.7)]">
              {seekFlash.direction === "back" ? "−" : "+"}
              {seekFlash.totalSeconds}
            </span>
            {seekFlash.direction === "forward" && (
              <span className="relative h-7 w-7">
                <AnimatePresence initial={false}>
                  <motion.span
                    key={seekFlash.pulse}
                    className="absolute inset-0"
                    initial={{ opacity: 0, x: -16 }}
                    animate={{ opacity: 1, x: 0 }}
                    exit={{ opacity: 0, x: 16 }}
                    transition={{ duration: 0.18, ease: "easeOut" }}
                  >
                    <SeekArrowIcon direction="forward" />
                  </motion.span>
                </AnimatePresence>
              </span>
            )}
          </motion.div>
        )}
      </AnimatePresence>
    </>
  );
}
