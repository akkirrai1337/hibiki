import { useCallback, useEffect, useState } from "react";
import { AnimatePresence, motion, useReducedMotion } from "motion/react";
import { originalOfResizedImage } from "@/lib/imageProxy";

const WIDTH = 48;
const HEIGHT = 64;
const CACHE_SIZE = 8;
const backdrops = new Map<string, Promise<HTMLCanvasElement | null>>();

async function renderBackdrop(url: string): Promise<HTMLCanvasElement | null> {
  const image = new Image();
  image.fetchPriority = "low";
  image.src = url;
  try {
    await image.decode();
  } catch {
    const original = originalOfResizedImage(url);
    if (!original) return null;
    image.src = original;
    await image.decode();
  }
  if (!image.naturalWidth || !image.naturalHeight) return null;

  const canvas = document.createElement("canvas");
  canvas.width = WIDTH;
  canvas.height = HEIGHT;
  const context = canvas.getContext("2d");
  if (!context) return null;
  const scale = Math.max(WIDTH / image.naturalWidth, HEIGHT / image.naturalHeight) * 1.25;
  const width = image.naturalWidth * scale;
  const height = image.naturalHeight * scale;
  // Blur a small bitmap once. Filtering a viewport-wide layer on each carousel fade costs
  // considerably more work, especially on the phone. No canvas readback is needed for remote art.
  context.filter = "blur(4px) saturate(1.5)";
  context.drawImage(image, (WIDTH - width) / 2, (HEIGHT - height) / 2, width, height);
  return canvas;
}

function backdropFor(url: string): Promise<HTMLCanvasElement | null> {
  const cached = backdrops.get(url);
  if (cached) return cached;
  const pending = renderBackdrop(url).catch(() => null);
  backdrops.set(url, pending);
  if (backdrops.size > CACHE_SIZE) backdrops.delete(backdrops.keys().next().value!);
  void pending.then((canvas) => {
    if (!canvas && backdrops.get(url) === pending) backdrops.delete(url);
  });
  return pending;
}

/**
 * A poster, blurred and faded out down the page: the top of home takes on the colours of the slide on
 * screen, and the catalog's those of the title it starts with, instead of a flat background.
 */
export function PosterBackdrop({ posterUrl }: { posterUrl: string | null }) {
  const reduced = useReducedMotion();
  const [layer, setLayer] = useState<{ url: string; bitmap: HTMLCanvasElement } | null>(null);
  const paint = useCallback((canvas: HTMLCanvasElement | null) => {
    if (!canvas || !layer) return;
    const context = canvas.getContext("2d");
    context?.clearRect(0, 0, WIDTH, HEIGHT);
    context?.drawImage(layer.bitmap, 0, 0);
  }, [layer]);
  useEffect(() => {
    if (!posterUrl) {
      setLayer(null);
      return;
    }
    let current = true;
    void backdropFor(posterUrl).then((bitmap) => {
      if (current) setLayer(bitmap ? { url: posterUrl, bitmap } : null);
    });
    return () => { current = false; };
  }, [posterUrl]);
  return (
    <div aria-hidden className="pointer-events-none absolute inset-x-0 top-0 h-[1500px] overflow-hidden" style={{ maskImage: "linear-gradient(to bottom, black 35%, transparent)" }}>
      <AnimatePresence>
        {layer && (
          <motion.canvas
            key={layer.url}
            ref={paint}
            width={WIDTH}
            height={HEIGHT}
            initial={{ opacity: 0 }}
            animate={{ opacity: 0.32 }}
            exit={{ opacity: 0 }}
            transition={{ duration: reduced ? 0 : 1.2, ease: "easeOut" }}
            className="absolute inset-0 h-full w-full"
          />
        )}
      </AnimatePresence>
    </div>
  );
}
