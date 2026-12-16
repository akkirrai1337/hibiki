import { createPortal } from "react-dom";
import { motion, useIsPresent } from "motion/react";
import { cn } from "@/lib/cn";
import { X } from "lucide-react";
import { PAGE_AREA } from "@/components/pageArea";

/** The app's one centered dialog shell: a click-to-dismiss scrim, a close button, and whatever the
 * caller puts inside. Wrap it in AnimatePresence so the exit transition actually plays.
 *
 * Drawn into the body: opened from inside a part of the page with a stacking context of its own (a
 * title page's header is `isolate`), its z-index would only count there, and later parts of the page
 * painted over it. Taller than the window, it scrolls. */
export function Modal({ onDismiss, children, wide }: { onDismiss: () => void; children: React.ReactNode; /** For a card with a poster and a text beside it, not a question. */ wide?: boolean }) {
  // Leaving, it lets touches through at once: the card's spring kept the closed dialog's scrim on
  // the page, swallowing taps, for most of a second.
  const present = useIsPresent();
  return createPortal(
    <motion.div
      initial={{ opacity: 0 }}
      animate={{ opacity: 1 }}
      exit={{ opacity: 0 }}
      transition={{ duration: 0.15 }}
      className={cn("fixed inset-0 z-50 mobile:z-[90]", !present && "pointer-events-none")}
      onClick={onDismiss}
    >
      <div className={cn("absolute bg-black/60", PAGE_AREA)} />
      <div className={cn("absolute flex items-center justify-center p-4", PAGE_AREA)}>
        {/* No `scale` - see LibraryButton in anime.$sourceId.$animeId.tsx for why. */}
        <motion.div
          initial={{ opacity: 0, y: 6 }}
          animate={{ opacity: 1, y: 0 }}
          exit={{ opacity: 0, y: 6 }}
          transition={{ type: "spring", stiffness: 420, damping: 32 }}
          onClick={(e) => e.stopPropagation()}
          className={cn("max-h-full w-full overflow-y-auto rounded-2xl border border-border bg-surface p-5 shadow-2xl", wide ? "max-w-2xl" : "max-w-sm")}
        >
          <button onClick={onDismiss} className="float-right -mr-1 -mt-1 flex h-7 w-7 items-center justify-center rounded-lg text-muted transition-colors hover:bg-text/[.06] hover:text-text">
            <X className="h-4 w-4" strokeWidth={2} />
          </button>
          {children}
        </motion.div>
      </div>
    </motion.div>,
    document.body,
  );
}
