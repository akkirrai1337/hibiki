// The hue a title's fallback poster takes: the same title always lands on the same color, so a
// card keeps its identity between visits even when the poster never loads.
function titleHue(title: string): number {
  let hash = 0;
  for (let index = 0; index < title.length; index++) hash = (hash * 31 + title.charCodeAt(index)) | 0;
  return Math.abs(hash) % 360;
}

/**
 * Stands in for a card's poster when there is none or it failed to load: a soft wash in a color
 * the title picks for itself, with a quiet glass caption.
 *
 * Decorative on purpose - the title is already written right under the card - so screen readers
 * skip it and the link keeps the title as its accessible name.
 */
export function PosterFallback({ title, caption }: { title: string; caption?: string }) {
  const hue = titleHue(title);
  return (
    <div
      aria-hidden
      className="relative flex h-full w-full select-none items-center justify-center overflow-hidden px-3"
      style={{
        background: [
          `radial-gradient(140% 110% at 18% -10%, hsl(${hue} 68% 55% / 0.34), transparent 62%)`,
          `radial-gradient(120% 100% at 88% 110%, hsl(${(hue + 52) % 360} 60% 45% / 0.26), transparent 58%)`,
        ].join(", "),
      }}
    >
      {/* A glow of the title's own color, so the caption reads as floating above the wash. */}
      <span className="absolute inset-0 m-auto h-24 w-24 rounded-full opacity-60 blur-2xl" style={{ background: `hsl(${hue} 70% 60% / 0.5)` }} />
      {caption && (
        // Liquid glass: a translucent, blurred and saturated pane with a lit rim.
        <span className="relative rounded-full border border-white/20 bg-white/[.08] px-3 py-1.5 text-center text-[10px] font-semibold uppercase tracking-[.16em] text-muted shadow-[inset_0_1px_0_rgba(255,255,255,.25),0_8px_18px_-10px_rgba(0,0,0,.5)] backdrop-blur-md backdrop-saturate-150">
          {caption}
        </span>
      )}
    </div>
  );
}
