import { AnimatePresence, motion } from "motion/react";
import { useResizeProxyFallback } from "@/components/PosterImage";

/**
 * A poster, blurred and faded out down the page: the top of home takes on the colours of the slide on
 * screen, and the catalog's those of the title it starts with, instead of a flat background.
 */
export function PosterBackdrop({ posterUrl }: { posterUrl: string | null }) {
  const [src, onError] = useResizeProxyFallback(posterUrl ?? undefined);
  return (
    <div aria-hidden className="pointer-events-none absolute inset-x-0 top-0 h-[1500px] overflow-hidden" style={{ maskImage: "linear-gradient(to bottom, black 35%, transparent)" }}>
      <AnimatePresence>
        {src && (
          <motion.img
            key={src}
            src={src}
            onError={onError}
            alt=""
            initial={{ opacity: 0 }}
            animate={{ opacity: 0.32 }}
            exit={{ opacity: 0 }}
            transition={{ duration: 1.2, ease: "easeOut" }}
            className="absolute inset-0 h-full w-full scale-125 object-cover blur-[90px] saturate-150"
          />
        )}
      </AnimatePresence>
    </div>
  );
}
