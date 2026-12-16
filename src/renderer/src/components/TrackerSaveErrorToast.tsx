import { useEffect } from "react";
import { AnimatePresence, motion } from "motion/react";
import { useTranslation } from "react-i18next";
import { AlertCircle, X } from "lucide-react";
import { trackerName } from "@/lib/trackers";
import { useTrackerSaveErrorStore } from "@/stores/trackerSaveErrorStore";

const DISPLAY_MS = 6000;

/** A save to a tracker that failed after the card that made it was closed (see TrackerEntryControls). */
export function TrackerSaveErrorToast() {
  const { t } = useTranslation();
  const current = useTrackerSaveErrorStore((s) => s.queue[0]);
  const dismiss = useTrackerSaveErrorStore((s) => s.dismiss);

  useEffect(() => {
    if (!current) return;
    const timer = setTimeout(dismiss, DISPLAY_MS);
    return () => clearTimeout(timer);
  }, [current, dismiss]);

  return (
    <div className="pointer-events-none fixed inset-x-0 bottom-6 z-[100] flex justify-center px-4 mobile:bottom-[calc(var(--tabbar-space)+0.75rem)]">
      <AnimatePresence mode="wait">
        {current && (
          <motion.div
            key={current.id}
            initial={{ y: 16, opacity: 0 }}
            animate={{ y: 0, opacity: 1 }}
            exit={{ y: 16, opacity: 0, transition: { duration: 0.2, ease: "easeIn" } }}
            transition={{ type: "spring", stiffness: 380, damping: 34 }}
            role="alert"
            className="pointer-events-auto flex max-w-md items-start gap-3 rounded-2xl border border-border bg-surface px-3.5 py-3 shadow-2xl"
          >
            <AlertCircle className="mt-0.5 h-4 w-4 shrink-0 text-rose-500" strokeWidth={2.25} />
            <div className="min-w-0 flex-1 text-sm">
              <p className="font-medium text-text">{t("trackers.notSavedTo", { name: trackerName(current.tracker) })}</p>
              <p className="mt-0.5 select-text break-words text-xs text-muted">{current.message}</p>
            </div>
            <button onClick={dismiss} aria-label={t("common.close")} className="-mr-1 rounded-md p-1 text-muted transition-colors hover:bg-text/[.06] hover:text-text">
              <X className="h-4 w-4" strokeWidth={2} />
            </button>
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  );
}
