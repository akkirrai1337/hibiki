// The player's small on-screen overlays: streak toast, player-switch toast, seek arrow.
import { useTranslation } from "react-i18next";
import { AnimatePresence, motion } from "motion/react";
import { ChevronLeft, ChevronRight, TriangleAlert } from "lucide-react";
import { StreakBadge } from "@/components/StreakBadge";

// A quick overshoot on the way in (it's an accomplishment, it should feel a little bouncy) and a
// plain ease-in on the way out (it's just tidying up, no reason to draw it out) - same shape as
// the one-off demo this was designed against, now the real thing.
const streakToastVariants = {
  hidden: { y: "-140%", opacity: 0 },
  visible: { y: 0, opacity: 1, transition: { duration: 0.48, ease: [0.16, 0.9, 0.3, 1.15] } },
  exit: { y: "-140%", opacity: 0, transition: { duration: 0.42, ease: [0.5, 0, 0.75, 0] } },
} as const;

// Bottom-right, unlike StreakToast's top-center - a celebration earns the center of attention, an
// error-recovery notice should read as a quiet aside instead of interrupting the video the same way.
export function PlayerSwitchToast({ toast }: { toast: { fromLabel: string; toLabel: string } | null | undefined }) {
  const { t } = useTranslation();
  return (
    <AnimatePresence>
      {toast && (
        <motion.div
          key={`${toast.fromLabel}->${toast.toLabel}`}
          initial={{ opacity: 0, y: 12 }}
          animate={{ opacity: 1, y: 0 }}
          exit={{ opacity: 0, y: 12, transition: { duration: 0.2, ease: "easeIn" } }}
          transition={{ type: "spring", stiffness: 380, damping: 34 }}
          className="pointer-events-none absolute bottom-20 right-5 z-10 flex max-w-xs items-center gap-2.5 rounded-xl border border-white/10 bg-black/80 px-3.5 py-2.5 shadow-2xl backdrop-blur-xs"
        >
          <TriangleAlert className="h-4 w-4 shrink-0 text-amber-400" strokeWidth={2} />
          <div className="min-w-0">
            <p className="text-xs font-semibold text-white">{t("watch.playerSwitchedToast")}</p>
            <p className="truncate text-[11px] text-zinc-400">{toast.fromLabel} → {toast.toLabel}</p>
          </div>
        </motion.div>
      )}
    </AnimatePresence>
  );
}

/** The episode was downloaded once, but its file is gone: said once, as it starts online instead. */
export function MissingDownloadToast({ visible }: { visible: boolean }) {
  const { t } = useTranslation();
  return (
    <AnimatePresence>
      {visible && (
        <motion.div
          initial={{ opacity: 0, y: 12 }}
          animate={{ opacity: 1, y: 0 }}
          exit={{ opacity: 0, y: 12, transition: { duration: 0.2, ease: "easeIn" } }}
          transition={{ type: "spring", stiffness: 380, damping: 34 }}
          className="pointer-events-none absolute bottom-20 right-5 z-10 flex max-w-xs items-center gap-2.5 rounded-xl border border-white/10 bg-black/80 px-3.5 py-2.5 shadow-2xl backdrop-blur-xs"
        >
          <TriangleAlert className="h-4 w-4 shrink-0 text-amber-400" strokeWidth={2} />
          <div className="min-w-0">
            <p className="text-xs font-semibold text-white">{t("watch.downloadMissingTitle")}</p>
            <p className="text-[11px] text-zinc-400">{t("watch.downloadMissingText")}</p>
          </div>
        </motion.div>
      )}
    </AnimatePresence>
  );
}

export function StreakToast({ streak }: { streak: { current: number; best: number } | null | undefined }) {
  return (
    <AnimatePresence>
      {streak && (
        <motion.div
          key={streak.current}
          variants={streakToastVariants}
          initial="hidden"
          animate="visible"
          exit="exit"
          className="pointer-events-none absolute inset-x-0 top-5 z-10 flex justify-center"
        >
          {/* `playOnMount` because this component only ever mounts as a reaction to the streak
              just changing - unlike the profile page's badge, there's no "just loading the page"
              case here to suppress the pop/burst/rotate animation for. */}
          <StreakBadge current={streak.current} best={streak.best} atRisk={false} playOnMount />
        </motion.div>
      )}
    </AnimatePresence>
  );
}

// Cheap drop shadow (a black copy offset one pixel behind a white one) rather than a filter/
// text-shadow, matching how the Android app draws its own seek arrow.
export function SeekArrowIcon({ direction }: { direction: "back" | "forward" }) {
  const Icon = direction === "back" ? ChevronLeft : ChevronRight;
  return (
    <span className="relative inline-flex h-7 w-7 items-center justify-center">
      <Icon className="absolute h-7 w-7 translate-x-px translate-y-px text-black/70" strokeWidth={2.5} />
      <Icon className="absolute h-7 w-7 text-white" strokeWidth={2.5} />
    </span>
  );
}
