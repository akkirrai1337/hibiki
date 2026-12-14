import { useState } from "react";
import { useTranslation } from "react-i18next";
import { AnimatePresence, motion } from "motion/react";
import { Bookmark, Check, X } from "lucide-react";
import { BottomSheet, SheetOption } from "@/components/BottomSheet";
import { cn } from "@/lib/cn";
import { isMobile, useBackHandler } from "@/lib/mobile";
import { ASSIGNABLE_LIBRARY_CATEGORIES, LIBRARY_CATEGORY_ICONS, LIBRARY_CATEGORY_LABEL_KEYS } from "@/lib/libraryCategories";
import type { LibraryCategory } from "@shared/types";

export function LibraryButton({ category, onSelect, onRemove }: { category: LibraryCategory | null; onSelect: (category: LibraryCategory) => void; onRemove: () => void }) {
  const { t } = useTranslation();
  const [open, setOpen] = useState(false);
  useBackHandler(open, () => setOpen(false));
  const Icon = category ? LIBRARY_CATEGORY_ICONS[category] : Bookmark;
  if (isMobile) {
    return (
      <>
        <button
          onClick={() => setOpen(true)}
          aria-label={category ? t("detail.removeFromLibrary") : t("detail.addToLibrary")}
          className={cn("flex h-[3.25rem] w-[3.25rem] shrink-0 items-center justify-center rounded-full border shadow-[0_10px_30px_rgba(0,0,0,0.5)] active:scale-95", category ? "border-accent/40 bg-[rgb(var(--color-accent)/0.22)] text-accent-text" : "border-border bg-app-popover text-text")}
        >
          {/* Filled only where the shape is made to be filled: an eye, a clock or a check in a circle
              filled solid turned into a blob. */}
          <Icon className={cn("h-5 w-5", category === "favorite" && "fill-current")} strokeWidth={2} />
        </button>
        <BottomSheet open={open} onClose={() => setOpen(false)} title={category ? t(LIBRARY_CATEGORY_LABEL_KEYS[category]) : t("detail.addToLibrary")}>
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
        onClick={() => setOpen((v) => !v)}
        className={cn("inline-flex h-12 w-12 items-center justify-center rounded-full border backdrop-blur-md transition-colors", category ? "border-accent/40 bg-accent/20 text-accent-text" : "border-white/15 bg-white/[.07] text-white/85 hover:bg-white/[.14] hover:text-white")}
        aria-label={category ? t("detail.removeFromLibrary") : t("detail.addToLibrary")}
      >
        <Icon className="h-[18px] w-[18px]" strokeWidth={2} />
      </button>
      <AnimatePresence>
        {open && (
          <>
            <div className="fixed inset-0 z-40" onClick={() => setOpen(false)} />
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
              className="absolute left-0 top-[54px] z-50 w-56 overflow-hidden rounded-xl border border-border bg-surface shadow-2xl"
            >
              {ASSIGNABLE_LIBRARY_CATEGORIES.map((option) => {
                const OptionIcon = LIBRARY_CATEGORY_ICONS[option];
                return (
                  <button
                    key={option}
                    onClick={() => { onSelect(option); setOpen(false); }}
                    className="flex w-full items-center gap-3 px-3.5 py-2.5 text-left text-sm text-text transition-colors hover:bg-text/[.06]"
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
                  className="flex w-full items-center gap-3 border-t border-border px-3.5 py-2.5 text-left text-sm text-rose-400 transition-colors hover:bg-text/[.06]"
                >
                  <X className="h-4 w-4 shrink-0" strokeWidth={2} />
                  {t("detail.removeFromLibrary")}
                </button>
              )}
            </motion.div>
          </>
        )}
      </AnimatePresence>
    </div>
  );
}
