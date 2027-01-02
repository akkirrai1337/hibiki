import { createPortal } from "react-dom";
import { useEffect, useRef } from "react";
import { motion, useIsPresent } from "motion/react";
import { cn } from "@/lib/cn";
import { X } from "lucide-react";
import { PAGE_AREA } from "@/components/pageArea";
import { useBackHandler } from "@/lib/mobile";
import { useTranslation } from "react-i18next";

/** The app's one centered dialog shell: a click-to-dismiss scrim, a close button, and whatever the
 * caller puts inside. Wrap it in AnimatePresence so the exit transition actually plays.
 *
 * Drawn into the body: opened from inside a part of the page with a stacking context of its own (a
 * title page's header is `isolate`), its z-index would only count there, and later parts of the page
 * painted over it. Taller than the window, it scrolls. */
export function Modal({ onDismiss, children, wide, className }: { onDismiss: () => void; children: React.ReactNode; /** For a card with a poster and a text beside it, not a question. */ wide?: boolean; className?: string }) {
  // Leaving, it lets touches through at once: the card's spring kept the closed dialog's scrim on
  // the page, swallowing taps, for most of a second.
  const present = useIsPresent();
  const { t } = useTranslation();
  const panelRef = useRef<HTMLDivElement>(null);
  const dismissRef = useRef(onDismiss);
  dismissRef.current = onDismiss;
  useBackHandler(present, onDismiss);

  useEffect(() => {
    const panel = panelRef.current;
    if (!present || !panel) return;
    const previous = document.activeElement;
    const tabbable = () => [...panel.querySelectorAll<HTMLElement>('button:not(:disabled), [href], input:not(:disabled), select:not(:disabled), textarea:not(:disabled), [tabindex]:not([tabindex="-1"])')]
      .filter((element) => element.tabIndex >= 0 && !element.closest("[hidden], [inert]"));
    const topmost = () => [...document.querySelectorAll("[data-app-modal]")].at(-1) === panel;
    const focusFirst = () => (tabbable()[0] ?? panel).focus({ preventScroll: true });
    focusFirst();
    const onFocus = (event: FocusEvent) => {
      if (topmost() && event.target instanceof Node && !panel.contains(event.target)) focusFirst();
    };
    const onKey = (event: KeyboardEvent) => {
      if (!topmost() || event.defaultPrevented || event.isComposing) return;
      if (event.key === "Escape") {
        event.preventDefault();
        event.stopPropagation();
        dismissRef.current();
      } else if (event.key === "Tab") {
        const controls = tabbable();
        const first = controls[0] ?? panel;
        const last = controls.at(-1) ?? panel;
        if (!panel.contains(document.activeElement)
          || document.activeElement === (event.shiftKey ? first : last)
          || document.activeElement === panel) {
          event.preventDefault();
          (event.shiftKey ? last : first).focus({ preventScroll: true });
        }
      }
    };
    document.addEventListener("focusin", onFocus);
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("focusin", onFocus);
      document.removeEventListener("keydown", onKey);
      if (previous instanceof HTMLElement && previous.isConnected) previous.focus({ preventScroll: true });
    };
  }, [present]);
  return createPortal(
    <motion.div
      initial={{ opacity: 0 }}
      animate={{ opacity: 1 }}
      exit={{ opacity: 0 }}
      transition={{ duration: 0.15 }}
      className={cn("fixed inset-0 z-50 mobile:z-90", !present && "pointer-events-none")}
      onClick={onDismiss}
    >
      <div className={cn("absolute bg-black/60", PAGE_AREA)} />
      <div className={cn("absolute flex items-center justify-center p-4", PAGE_AREA)}>
        {/* No `scale` - see LibraryButton in anime.$sourceId.$animeId.tsx for why. */}
        <motion.div
          ref={panelRef}
          role="dialog"
          aria-modal={present}
          data-app-modal={present ? "" : undefined}
          tabIndex={-1}
          initial={{ opacity: 0, y: 6 }}
          animate={{ opacity: 1, y: 0 }}
          exit={{ opacity: 0, y: 6 }}
          transition={{ type: "spring", stiffness: 420, damping: 32 }}
          onClick={(e) => e.stopPropagation()}
          className={cn("max-h-full w-full overflow-y-auto rounded-2xl border border-border bg-surface p-5 shadow-2xl", wide ? "max-w-2xl" : "max-w-sm", className)}
        >
          <button type="button" aria-label={t("common.cancel")} onClick={onDismiss} className="float-right -mr-1 -mt-1 flex h-7 w-7 items-center justify-center rounded-lg text-muted transition-colors hover:bg-text/6 hover:text-text">
            <X className="h-4 w-4" strokeWidth={2} />
          </button>
          {children}
        </motion.div>
      </div>
    </motion.div>,
    document.body,
  );
}
