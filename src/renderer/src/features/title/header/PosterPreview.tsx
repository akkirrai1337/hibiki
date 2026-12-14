import { useEffect } from "react";
import { createPortal } from "react-dom";
import { useTranslation } from "react-i18next";
import { motion, useIsPresent } from "motion/react";
import { X } from "lucide-react";
import { SmoothImage } from "@/components/SmoothImage";
import { originalOfResizedImage } from "@/lib/imageProxy";
import { cn } from "@/lib/cn";
import { useBackHandler } from "@/lib/mobile";

// Kept in a portal because this page can itself apply backdrop-filter for background themes.
// That CSS property turns fixed descendants into page-relative elements, which makes an image
// viewer drift away from the viewport after the details page has been scrolled.
export function PosterPreview({ posterUrl, title, onClose }: { posterUrl: string; title: string; onClose: () => void }) {
  const { t } = useTranslation();
  // Once closing, the overlay lets touches through: its picture's spring kept it on the page, taking
  // every tap, for most of a second after the close.
  const present = useIsPresent();
  useBackHandler(present, onClose);

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") onClose();
    };
    document.addEventListener("keydown", onKeyDown);
    return () => document.removeEventListener("keydown", onKeyDown);
  }, [onClose]);

  return createPortal(
    <motion.div
      initial={{ opacity: 0 }}
      animate={{ opacity: 1 }}
      exit={{ opacity: 0 }}
      transition={{ duration: 0.18 }}
      role="dialog"
      aria-modal="true"
      aria-label={title}
      className={cn("fixed inset-x-0 bottom-0 top-10 z-[100] flex items-center justify-center bg-black/[.78] p-8 backdrop-blur-sm mobile:top-0 mobile:px-4 mobile:pb-[calc(1rem+var(--safe-bottom))] mobile:pt-[calc(1rem+var(--safe-top))]", !present && "pointer-events-none")}
      onClick={onClose}
    >
      <motion.div
        initial={{ opacity: 0, scale: 0.94 }}
        animate={{ opacity: 1, scale: 1 }}
        exit={{ opacity: 0, scale: 0.94, transition: { duration: 0.18, ease: "easeIn" } }}
        transition={{ type: "spring", stiffness: 360, damping: 30 }}
        // Click-through: only the image and the button take clicks, so the empty space around them
        // reaches the overlay and closes the preview.
        className="pointer-events-none relative flex h-full w-full items-center justify-center"
      >
        {/* Full screen is what the original is for: a source that sends its posters resized for the
            cards (lib/imageProxy.ts) gets them at full size here, opened on purpose. */}
        <SmoothImage src={originalOfResizedImage(posterUrl) ?? posterUrl} alt={title} className="pointer-events-auto max-h-full max-w-full rounded-xl object-contain shadow-2xl" />
        <button
          type="button"
          onClick={onClose}
          aria-label={t("detail.back")}
          title={t("detail.back")}
          className="pointer-events-auto absolute right-0 top-0 flex h-10 w-10 items-center justify-center rounded-xl bg-black/45 text-white/80 shadow-lg backdrop-blur-sm transition-colors hover:bg-black/65 hover:text-white focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent"
        >
          <X className="h-5 w-5" strokeWidth={2.5} />
        </button>
      </motion.div>
    </motion.div>,
    document.body,
  );
}
