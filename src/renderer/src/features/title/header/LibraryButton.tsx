import { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { useTranslation } from "react-i18next";
import { AnimatePresence, motion } from "motion/react";
import { Bookmark, Check, X } from "lucide-react";
import { BottomSheet, SheetOption } from "@/components/BottomSheet";
import { cn } from "@/lib/cn";
import { isMobile } from "@/lib/mobile";
import { usePopoverTheme } from "@/lib/usePopoverTheme";
import { ASSIGNABLE_LIBRARY_CATEGORIES, LIBRARY_CATEGORY_ICONS, LIBRARY_CATEGORY_LABEL_KEYS } from "@/lib/libraryCategories";
import type { LibraryCategory } from "@shared/types";

export function LibraryButton({ category, onSelect, onRemove }: { category: LibraryCategory | null; onSelect: (category: LibraryCategory) => void; onRemove: () => void }) {
  const { t } = useTranslation();
  const [open, setOpen] = useState(false);
  const popoverTheme = usePopoverTheme();
  // The menu is portaled to the body and pinned by coordinates: the page's header is an isolated
  // stacking context, so a menu inside it went under the episodes below (and its backdrop did not
  // cover them, leaving them clickable through it).
  const buttonRef = useRef<HTMLButtonElement>(null);
  const [anchor, setAnchor] = useState<{ top: number; left: number } | null>(null);
  const toggle = () => {
    if (open) return setOpen(false);
    const rect = buttonRef.current?.getBoundingClientRect();
    if (rect) setAnchor({ top: rect.bottom + 6, left: rect.left });
    setOpen(true);
  };
  // Pinned coordinates would leave the menu behind once the page scrolls: close it instead.
  useEffect(() => {
    if (!open || isMobile) return;
    const close = () => setOpen(false);
    window.addEventListener("scroll", close, true);
    return () => window.removeEventListener("scroll", close, true);
  }, [open]);
  const Icon = category ? LIBRARY_CATEGORY_ICONS[category] : Bookmark;
  if (isMobile) {
    return (
      <>
        <button
          onClick={() => setOpen(true)}
          aria-label={category ? t("detail.removeFromLibrary") : t("detail.addToLibrary")}
          className={cn("flex h-13 w-13 shrink-0 items-center justify-center rounded-full border shadow-[0_10px_30px_rgba(0,0,0,0.5)] active:scale-95", category ? "border-accent/40 bg-[rgb(var(--color-accent)/0.22)] text-accent-text" : "border-border bg-app-popover text-text")}
        >
          {/* Filled only where the shape is made to be filled: an eye, a clock or a check in a circle
              filled solid turned into a blob. */}
          <Icon className={cn("h-5 w-5", category === "favorite" && "fill-current")} strokeWidth={2} />
        </button>
        <BottomSheet prewarm open={open} onClose={() => setOpen(false)} title={category ? t(LIBRARY_CATEGORY_LABEL_KEYS[category]) : t("detail.addToLibrary")}>
          {ASSIGNABLE_LIBRARY_CATEGORIES.map((option) => {
            const OptionIcon = LIBRARY_CATEGORY_ICONS[option];
            return <SheetOption key={option} icon={<OptionIcon className="h-5 w-5" strokeWidth={2} />} label={t(LIBRARY_CATEGORY_LABEL_KEYS[option])} selected={option === category} onClick={() => { onSelect(option); setOpen(false); }} />;
          })}
          {category && <SheetOption danger icon={<X className="h-5 w-5" strokeWidth={2} />} label={t("detail.removeFromLibrary")} onClick={() => { onRemove(); setOpen(false); }} />}
        </BottomSheet>
      </>
    );
  }
  return (
    <div className="relative">
      <button
        ref={buttonRef}
        onClick={toggle}
        className={cn("inline-flex h-12 w-12 items-center justify-center rounded-full border backdrop-blur-md transition-colors", category ? "border-accent/40 bg-accent/20 text-accent-text" : "border-text/15 bg-text/[.07] text-text/85 hover:bg-text/[.14] hover:text-text")}
        aria-label={category ? t("detail.removeFromLibrary") : t("detail.addToLibrary")}
      >
        <Icon className="h-[18px] w-[18px]" strokeWidth={2} />
      </button>
      {createPortal(
      <AnimatePresence>
        {open && anchor && (
          <>
            <div className="fixed inset-0 z-100" onClick={() => setOpen(false)} />
            {/* No `scale` here - animating a transform:scale() on a block full of small bold text
                makes Chromium re-rasterize the glyphs at a slightly different subpixel size every
                frame, which reads as the text (and icons next to it) faintly shimmering/shifting
                while the panel is still settling in. A plain fade + slide has no such effect since
                nothing's actually changing size, just position. */}
            <motion.div
              initial={{ opacity: 0, y: -4 }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0, y: -4 }}
              transition={{ type: "spring", stiffness: 500, damping: 45 }}
              className="fixed z-100 w-56 overflow-hidden rounded-xl border border-border bg-app-popover shadow-2xl"
              style={{ ...popoverTheme, top: anchor.top, left: anchor.left }}
            >
              {ASSIGNABLE_LIBRARY_CATEGORIES.map((option) => {
                const OptionIcon = LIBRARY_CATEGORY_ICONS[option];
                return (
                  <button
                    key={option}
                    onClick={() => { onSelect(option); setOpen(false); }}
                    className="flex w-full items-center gap-3 px-3.5 py-2.5 text-left text-sm text-text transition-colors hover:bg-text/6"
                  >
                    <OptionIcon className="h-4 w-4 shrink-0 text-muted" strokeWidth={2} />
                    <span className="flex-1">{t(LIBRARY_CATEGORY_LABEL_KEYS[option])}</span>
                    {option === category && <Check className="h-4 w-4 shrink-0 text-accent-text" strokeWidth={2.5} />}
                  </button>
                );
              })}
              {category && (
                <button
                  onClick={() => { onRemove(); setOpen(false); }}
                  className="flex w-full items-center gap-3 border-t border-border px-3.5 py-2.5 text-left text-sm text-rose-400 transition-colors hover:bg-text/6"
                >
                  <X className="h-4 w-4 shrink-0" strokeWidth={2} />
                  {t("detail.removeFromLibrary")}
                </button>
              )}
            </motion.div>
          </>
        )}
      </AnimatePresence>,
      document.body,
      )}
    </div>
  );
}
