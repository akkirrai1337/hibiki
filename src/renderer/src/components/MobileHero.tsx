import { usePageVisible } from "@/lib/mobile";
import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { Radio, Star } from "lucide-react";
import type { HeroSlide } from "@/components/Hero";
import { PosterImage, useResizeProxyFallback } from "@/components/PosterImage";
import { cn } from "@/lib/cn";

const INTERVAL_MS = 7000;
// How far a finger has to travel, as a share of the hero's width, before letting go turns the slide.
const SWIPE_THRESHOLD = 0.18;
/** Sideways travel (px) under which a gesture still counts as a tap. */
const TAP_SLOP = 16;

const HERO_ART_MASK: React.CSSProperties = {
  maskImage: "linear-gradient(to bottom, #000 35%, rgba(0,0,0,0.35) 72%, transparent)",
  WebkitMaskImage: "linear-gradient(to bottom, #000 35%, rgba(0,0,0,0.35) 72%, transparent)",
};

/**
 * The phone's hero: the poster fills the top of the screen, running under the status bar, with the
 * title and the one action at the bottom where a thumb reaches. Slides follow the finger and turn
 * on a swipe; between touches they advance on their own, as on desktop.
 */
export function MobileHero({ slides, label, sourceName, onSlideChange }: { slides: HeroSlide[]; label: string; sourceName: string; onSlideChange?: (slide: HeroSlide) => void }) {
  const { t } = useTranslation();
  const [index, setIndex] = useState(0);
  const [touching, setTouching] = useState(false);
  const viewport = useRef<HTMLDivElement>(null);
  const [inView, setInView] = useState(true);
  useEffect(() => {
    if (!viewport.current || typeof IntersectionObserver === "undefined") return;
    const observer = new IntersectionObserver(([entry]) => setInView(entry.isIntersecting));
    observer.observe(viewport.current);
    return () => observer.disconnect();
  }, []);
  const pageVisible = usePageVisible();
  const visible = pageVisible && inView;
  const slideKey = slides.map((slide) => slide.key).join(",");
  // Artwork only for the slide on screen and the ones a swipe reaches next. Every slide's picture
  // used to download on open, most of them for slides nobody swiped to. Once shown, a slide keeps
  // its picture, so swiping back never flashes an empty one.
  const [shownKeys, setShownKeys] = useState<ReadonlySet<string>>(() => new Set());
  const nearCurrent = (i: number) => Math.abs(i - index) <= 1;
  useEffect(() => {
    const keys = slides.filter((_, i) => nearCurrent(i)).map((slide) => slide.key);
    setShownKeys((shown) => keys.every((key) => shown.has(key)) ? shown : new Set([...shown, ...keys]));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [index, slideKey]);
  const track = useRef<HTMLDivElement>(null);
  const drag = useRef<{ x: number; y: number; dx: number; horizontal: boolean | null } | null>(null);
  // Set by a swipe, so the click the browser sends after it does not also open the slide.
  const swiped = useRef(false);
  const pendingTap = useRef<number | null>(null);
  useEffect(() => setIndex(0), [slideKey]);

  useEffect(() => {
    if (!visible || touching || slides.length <= 1) return;
    const id = setTimeout(() => setIndex((i) => (i + 1) % slides.length), INTERVAL_MS);
    return () => clearTimeout(id);
  }, [visible, touching, index, slides.length, slideKey]);

  // The track follows the finger directly (no React render per move); letting go snaps it to a slide
  // through the CSS transition on `transform`.
  const place = (dx: number, animated: boolean) => {
    const el = track.current;
    if (!el) return;
    el.style.transition = animated ? "transform 380ms cubic-bezier(.2,.8,.2,1)" : "none";
    el.style.transform = `translate3d(calc(${-index * 100}% + ${dx}px), 0, 0)`;
  };
  useLayoutEffect(() => {
    if (!drag.current) place(0, true);
  // Reposition only when the selected slide changes. A data update must not snap an active drag.
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [index]);

  const current = slides[Math.min(index, slides.length - 1)];
  // Lets the page tint itself after the slide on screen (the home page's backdrop), as on desktop.
  useEffect(() => { if (current) onSlideChange?.(current); }, [current, onSlideChange]);
  if (!current) return null;

  return (
    <div
      ref={viewport}
      className="relative -mt-[var(--safe-top)] overflow-hidden"
      // pan-y: the page still scrolls vertically under a finger; sideways movement comes here.
      style={{ height: "calc(min(60vh, 540px) + var(--safe-top))", minHeight: 420, touchAction: "pan-y" }}
      onPointerDown={(event) => {
        drag.current = { x: event.clientX, y: event.clientY, dx: 0, horizontal: null };
        swiped.current = false;
        setTouching(true);
      }}
      onPointerMove={(event) => {
        const state = drag.current;
        if (!state) return;
        const dx = event.clientX - state.x;
        const dy = event.clientY - state.y;
        // Decide once per gesture whether it is a swipe or the start of a vertical scroll.
        if (state.horizontal === null && Math.abs(dx) + Math.abs(dy) > 8) state.horizontal = Math.abs(dx) > Math.abs(dy);
        if (!state.horizontal) return;
        // Resistance past the first and last slide.
        const atEdge = (index === 0 && dx > 0) || (index === slides.length - 1 && dx < 0);
        state.dx = atEdge ? dx / 3 : dx;
        place(state.dx, false);
      }}
      onPointerUp={(event) => {
        const state = drag.current;
        drag.current = null;
        setTouching(false);
        // A tap whose finger slid a little is still a tap: the button under it must open. The browser
        // sends no click once the finger has moved past its own small slop, so the tap is clicked
        // here - unless the browser's click turns up after all (see onClickCapture).
        if (state && state.horizontal !== null && Math.hypot(event.clientX - state.x, event.clientY - state.y) < TAP_SLOP) {
          place(0, true);
          const target = (event.target as Element).closest<HTMLElement>("a, button");
          if (target) {
            pendingTap.current = window.setTimeout(() => {
              pendingTap.current = null;
              target.click();
            }, 60);
          }
          return;
        }
        if (!state?.horizontal) return;
        swiped.current = true;
        const width = event.currentTarget.clientWidth || 1;
        if (state.dx < -width * SWIPE_THRESHOLD && index < slides.length - 1) setIndex(index + 1);
        else if (state.dx > width * SWIPE_THRESHOLD && index > 0) setIndex(index - 1);
        else place(0, true);
      }}
      onPointerCancel={() => {
        drag.current = null;
        setTouching(false);
        place(0, true);
      }}
      onClickCapture={(event) => {
        if (pendingTap.current !== null) {
          window.clearTimeout(pendingTap.current);
          pendingTap.current = null;
        }
        if (!swiped.current) return;
        swiped.current = false;
        event.preventDefault();
        event.stopPropagation();
      }}
    >
      {/* The fade stays in the viewport while the art moves behind it. All slides share one mask. */}
      <div aria-hidden className="absolute inset-0 overflow-hidden" style={HERO_ART_MASK}>
        {/* A title can cover Home without removing it. Keep the visible track's layer in that
            case so Back doesn't allocate it again in the middle of the page transition. */}
        <div ref={track} className={cn("flex h-full", inView && "will-change-transform")}>
          {slides.map((slide, i) => (
            <div key={slide.key} className="relative h-full w-full shrink-0">
              {slide.posterUrl && (nearCurrent(i) || shownKeys.has(slide.key)) && <PosterImage src={slide.posterUrl} alt="" draggable={false} fetchPriority={i === index ? "high" : "low"} className="absolute inset-0 h-full w-full object-cover object-[center_18%]" />}
            </div>
          ))}
        </div>
      </div>
      {/* Status-bar legibility at the top; under the text, a wash of the page colour that is gone
          again by the bottom edge, so that edge meets the page with no seam. */}
      <div className="pointer-events-none absolute inset-x-0 top-0 h-28 bg-gradient-to-b from-black/60 to-transparent" />
      <div className="pointer-events-none absolute inset-0" style={{ background: "linear-gradient(to bottom, transparent 30%, rgb(var(--color-bg) / 0.6) 68%, rgb(var(--color-bg) / 0.35) 88%, transparent)" }} />

      <div className="absolute inset-x-0 bottom-0 px-4 pb-4">
        <div className="mb-2 flex items-center gap-1.5 text-[10.5px] font-bold uppercase tracking-[.14em] text-accent-text">
          {label}
          <span className="flex h-3.5 w-3.5 shrink-0 items-center justify-center overflow-hidden rounded-full bg-white/15">
            {current.sourceIconUrl ? <img src={current.sourceIconUrl} alt="" className="h-full w-full object-cover" /> : <Radio className="h-2 w-2 text-zinc-300" strokeWidth={2} />}
          </span>
          <span className="truncate">{sourceName}</span>
        </div>
        <h1 className="line-clamp-2 text-[28px] font-bold leading-[1.08] tracking-[-.03em] text-text">{current.title}</h1>
        <div className="mt-2 flex items-center gap-1.5 overflow-hidden whitespace-nowrap text-[13px] text-text/75">
          {current.rating && <span className="flex shrink-0 items-center gap-1 font-semibold text-amber-400"><Star className="h-3 w-3 fill-current" strokeWidth={0} />{formatRating(current.rating.value)}</span>}
          {[current.type?.toUpperCase() || t("common.typeFallback"), current.year, ...(current.genres ?? []).slice(0, 2)].filter(Boolean).map((part, i) => (
            <span key={i} className={cn("truncate", i === 0 && !current.rating ? "" : "before:mr-1.5 before:text-text/40 before:content-['·']")}>{part}</span>
          ))}
        </div>
        <div className="mt-4 flex items-end justify-between gap-3">
          <div className="shrink-0 [&>a]:rounded-full [&>a]:px-6">{current.action}</div>
          {/* The slides as small posters, as on desktop: the one on screen bigger, with its time left as
              a bar; a tap on another goes to it. */}
          {slides.length > 1 && (
            <div className="flex min-w-0 items-end justify-end gap-1 overflow-hidden">
              {slides.map((slide, i) => (
                <MobileHeroThumb key={slide.key} slide={slide} active={i === index} index={index} running={visible && !touching} onClick={() => setIndex(i)} label={`${i + 1}`} />
              ))}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}

function MobileHeroThumb({ slide, active, index, running, onClick, label }: { slide: HeroSlide; active: boolean; index: number; running: boolean; onClick: () => void; label: string }) {
  const [src, onError] = useResizeProxyFallback(slide.posterUrl ?? undefined);
  return (
    <button
      type="button"
      onClick={onClick}
      aria-label={label}
      aria-pressed={active}
      className="relative h-[54px] w-[clamp(1.875rem,9.75vw,2.375rem)] shrink-0 rounded-lg"
    >
      {/* Keep the tap targets in place when the active thumbnail changes size. */}
      <span className={cn(
        "absolute inset-0 origin-bottom overflow-hidden rounded-lg bg-white/10 transition-[transform,opacity] duration-300 motion-reduce:transition-none",
        active ? "opacity-100" : "scale-[0.81] opacity-55",
      )}>
        {src && <img src={src} onError={onError} decoding="async" alt="" draggable={false} className="h-full w-full object-cover" />}
        <span className={cn("pointer-events-none absolute inset-0 rounded-lg ring-inset", active ? "ring-2 ring-white" : "ring-1 ring-white/15")} />
        <span className="absolute inset-x-0 bottom-0 h-[3px] bg-white/20">
          {/* Restarts with the timer: a touch holds the slide, letting go gives it a full interval again. */}
          {active && running && <span key={index} style={{ animationDuration: `${INTERVAL_MS}ms` }} className="block h-full w-full origin-left animate-[hero-progress_linear_forwards] bg-white" />}
        </span>
      </span>
    </button>
  );
}

function formatRating(value: number): string {
  return Number.isInteger(value) ? String(value) : value.toFixed(2).replace(/0$/, "");
}
