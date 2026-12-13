// One color for a poster: what the title page's header is tinted with when the title has no wide
// background art (a blur of a busy poster came out as muddy blotches). Read from a 12x18 copy of the
// poster from wsrv.nl, the resizing service the app already sends logos and heavy posters through: it
// serves pictures with CORS, so the canvas may read them. Kept per poster for the session; a poster
// that can't be read gives null and the header goes untinted.
import { useEffect, useState } from "react";
import { originalOfResizedImage } from "@/lib/imageProxy";

export type Rgb = [number, number, number];

const cache = new Map<string, Rgb | null>();

/**
 * The poster's color from its pixels: an average that leans on its vivid pixels, so a poster of mostly
 * grey with a red coat comes out red rather than grey. Near-black and near-white pixels count for little.
 */
export function tintOf(data: ArrayLike<number>): Rgb | null {
  let r = 0, g = 0, b = 0, total = 0;
  for (let i = 0; i + 3 < data.length; i += 4) {
    if (data[i + 3] < 128) continue;
    const pr = data[i], pg = data[i + 1], pb = data[i + 2];
    const max = Math.max(pr, pg, pb), min = Math.min(pr, pg, pb);
    const saturation = max === 0 ? 0 : (max - min) / max;
    const light = max / 255;
    const weight = 0.05 + saturation * saturation * (light > 0.12 && light < 0.97 ? 1 : 0.1);
    r += pr * weight; g += pg * weight; b += pb * weight; total += weight;
  }
  if (total === 0) return null;
  return [Math.round(r / total), Math.round(g / total), Math.round(b / total)];
}

function smallCopy(posterUrl: string): string {
  const original = originalOfResizedImage(posterUrl) ?? posterUrl;
  return `https://wsrv.nl/?url=${encodeURIComponent(original)}&w=12&h=18&fit=cover&output=png`;
}

/** The poster's color, or null while it is being read and when it can't be. */
export function usePosterTint(posterUrl: string | null | undefined): Rgb | null {
  const [tint, setTint] = useState<Rgb | null>(() => (posterUrl ? cache.get(posterUrl) ?? null : null));
  useEffect(() => {
    if (!posterUrl) { setTint(null); return; }
    if (cache.has(posterUrl)) { setTint(cache.get(posterUrl) ?? null); return; }
    let cancelled = false;
    const image = new Image();
    image.crossOrigin = "anonymous";
    image.onload = () => {
      let result: Rgb | null = null;
      try {
        const canvas = document.createElement("canvas");
        canvas.width = 12;
        canvas.height = 18;
        const context = canvas.getContext("2d", { willReadFrequently: true });
        if (context) {
          context.drawImage(image, 0, 0, 12, 18);
          result = tintOf(context.getImageData(0, 0, 12, 18).data);
        }
      } catch {
        result = null;
      }
      cache.set(posterUrl, result);
      if (!cancelled) setTint(result);
    };
    image.onerror = () => {
      cache.set(posterUrl, null);
      if (!cancelled) setTint(null);
    };
    image.src = smallCopy(posterUrl);
    return () => { cancelled = true; };
  }, [posterUrl]);
  return tint;
}
