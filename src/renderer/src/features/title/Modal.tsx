import { createPortal } from "react-dom";
import { motion, useIsPresent } from "motion/react";
import { X } from "lucide-react";
import { cn } from "@/lib/cn";
import { useBackHandler } from "@/lib/mobile";
import { PAGE_AREA } from "@/components/pageArea";

// Same click-outside-to-dismiss + spring-in card as sources.tsx's own Modal (AddRepositoryDialog/
// RemoveRepositoryDialog) - not shared between the two files since it's a handful of lines and each
// route otherwise has zero coupling to the other. Portaled to document.body, unlike that one -
// an ancestor with `backdrop-filter`/`filter`/`transform` becomes the containing block for
// `position: fixed` descendants, which once made this dialog centre itself against the whole
// scrollable page instead of the window. This page no longer applies one, but the portal stays: it
// keeps the dialog out of the page's own stacking and scroll context. Same as SearchFiltersPanel.
export function Modal({ onDismiss, children, className }: { onDismiss: () => void; children: React.ReactNode; className?: string }) {
  const present = useIsPresent();
  useBackHandler(present, onDismiss);
  return createPortal(
    <motion.div
      initial={{ opacity: 0 }}
      animate={{ opacity: 1 }}
      exit={{ opacity: 0 }}
      transition={{ duration: 0.15 }}
      className={cn("fixed inset-0 z-50", !present && "pointer-events-none")}
      onClick={onDismiss}
    >
      <div className={cn("absolute bg-black/60", PAGE_AREA)} />
      <div className={cn("absolute flex items-center justify-center p-4", PAGE_AREA)}>
        {/* No `scale` - see LibraryButton above for why. */}
        <motion.div
          initial={{ opacity: 0, y: 6 }}
          animate={{ opacity: 1, y: 0 }}
          exit={{ opacity: 0, y: 6 }}
          transition={{ type: "spring", stiffness: 420, damping: 32 }}
          onClick={(e) => e.stopPropagation()}
          className={cn("w-full max-w-sm rounded-2xl border border-border bg-surface p-5 shadow-2xl", className)}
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
