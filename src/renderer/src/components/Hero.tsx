import { usePageVisible } from "@/lib/mobile";
import { useCallback, useEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { AnimatePresence, motion } from "motion/react";
import { ChevronDown, Radio, Star } from "lucide-react";
import { useQueryClient } from "@tanstack/react-query";
import { GenreChip } from "@/components/GenreChip";
import { TitleLogoImage } from "@/features/title/header/TitleLogoImage";
import { prefetchTitleLogo, useArtSource, useTitleLogo } from "@/lib/titleLogo";
import { useResizeProxyFallback } from "@/components/PosterImage";
import { cn } from "@/lib/cn";
import { useUiStore } from "@/stores/uiStore";

/** The look of a hero's own call to action, so every caller's Link matches without the carousel
 * having to own the route it points at. The accent glow on hover is the one place this otherwise
 * black-and-white block borrows the app's own colour, instead of staying entirely neutral. */
export const HERO_ACTION_CLASS =
  "inline-flex items-center gap-2 rounded-xl bg-white px-5 py-3 text-sm font-bold text-zinc-900 shadow-[0_0_0_0_rgb(var(--color-accent)/0)] transition-[scale,box-shadow] hover:scale-[1.02] hover:shadow-[0_10px_30px_-6px_rgb(var(--color-accent)/0.55)] active:scale-[0.98]";

const HERO_INTERVAL_MS = 7000;
/** Right offset for the hero's corner elements (logo, thumbs): the page column's edge while the
 *  page-width setting is on, the plain `right-8` class otherwise. */
function heroEdgeStyle(centered: boolean): React.CSSProperties | undefined {
  return centered ? { right: "max(var(--page-pad-x), calc((100% - 1400px) / 2 + var(--page-pad-x)))" } : undefined;
}
const HERO_BOTTOM_FADE: React.CSSProperties = {
  maskImage: "linear-gradient(180deg, #000 55%, rgba(0,0,0,.6) 78%, transparent 100%)",
  WebkitMaskImage: "linear-gradient(180deg, #000 55%, rgba(0,0,0,.6) 78%, transparent 100%)",
};
// A hero genre chip's own look - see GenreChip for the shared open-the-catalog logic.
const HERO_GENRE_CHIP_CLASS = "rounded-full border border-accent/30 bg-accent/8 px-2.5 py-1 text-accent-text hover:border-accent/60 hover:bg-accent/16";

/**
 * One slide, as the carousel needs it: display fields plus where the slide leads.
 *
 * Deliberately not an AnimeTitle: a slide is display fields plus where it leads, whatever it was
 * built from.
 */
export interface HeroSlide {
  key: string;
  /** Which source this slide's own genre chips should open the catalog against. */
  sourceId: string;
  /** The title's id in that source: its wide cover and logo are looked up by it (and shared with the title page). */
  animeId: string;
  /** Shown next to the trending-on label - falls back to a plain icon when the source has none. */
  sourceIconUrl?: string | null;
  title: string;
  /** Over the carousel's own label, for a slide that is there for another reason (a personal pick). */
  label?: string;
  description?: string | null;
  posterUrl?: string | null;
  type?: string | null;
  year?: number | null;
  episodeCount?: number | null;
  /** Up to a handful - opens the catalog pre-filtered by the genre, same as the detail page's own
   * genre chips (see GenreChip), wherever the source actually has a matching filter option. */
  genres?: string[] | null;
  /** Whichever one rating the caller considers this slide's "main" one, if it has any at all. */
  rating?: { value: number; source: string } | null;
  /** The "open this" control, rendered by the caller so each keeps its own typed route and params -
   * so each keeps its own typed route and params. Use HERO_ACTION_CLASS on it. */
  action: React.ReactNode;
}

export function HeroCarousel({ slides, label, sourceName, onSlideChange }: { slides: HeroSlide[]; label: string; sourceName: string; onSlideChange?: (slide: HeroSlide) => void }) {
  const [index, setIndex] = useState(0);
  const [hovered, setHovered] = useState(false);
  const [inViewport, setInViewport] = useState(true);
  const centered = useUiStore((s) => s.centeredLayout);
  const edgeStyle = heroEdgeStyle(centered);
  const visible = usePageVisible();
  const paused = hovered || !visible || !inViewport;
  const slideKey = slides.map((slide) => slide.key).join(",");
  // The one source of truth for "when does the current slide end" - a wall-clock timestamp,
  // instead of a countdown that has to be manually decremented on every pause/resume/skip. The
  // previous version tracked a "remaining time" number and adjusted it from effect cleanups; that
  // had a real bug: clicking a dot (goTo) reset it to a fresh interval, but the timer effect's own
  // cleanup - closing over a `startedAt` from *before* the click - then subtracted the time since
  // that older start from the just-reset value, silently shrinking the new slide's dwell time down
  // to whatever was left of the old one. A deadline only ever gets set to "now + one full
  // interval" (on advance, on a click, on a fresh slide list) or shifted forward by exactly however
  // long a pause lasted - nothing reads or writes it from a stale closure, so it can't drift.
  const deadlineRef = useRef(Date.now() + HERO_INTERVAL_MS);
  const pausedAtRef = useRef<number | null>(null);
  useEffect(() => { setIndex(0); deadlineRef.current = Date.now() + HERO_INTERVAL_MS; }, [slideKey]);
  // A hidden page may never receive the matching mouse-leave.
  useEffect(() => { if (!visible || !inViewport) setHovered(false); }, [visible, inViewport]);
  useEffect(() => {
    if (paused) {
      pausedAtRef.current = Date.now();
      return;
    }
    // Resuming shifts the deadline forward by exactly how long the pause lasted, rather than
    // reconstructing "how much was left" by hand - the wall clock already knows the answer.
    if (pausedAtRef.current !== null) {
      deadlineRef.current += Date.now() - pausedAtRef.current;
      pausedAtRef.current = null;
    }
    if (slides.length <= 1) return;
    const id = setTimeout(() => {
      deadlineRef.current = Date.now() + HERO_INTERVAL_MS;
      setIndex((i) => (i + 1) % slides.length);
    }, Math.max(0, deadlineRef.current - Date.now()));
    return () => clearTimeout(id);
  }, [paused, index, slides.length, slideKey]);
  const current = slides[Math.min(index, slides.length - 1)];
  // The wide cover and the logo of the slide on screen and of the next one, asked for ahead of time.
  const queryClient = useQueryClient();
  const nextSlide = slides.length > 1 ? slides[(Math.min(index, slides.length - 1) + 1) % slides.length] : undefined;
  useEffect(() => {
    if (current) prefetchTitleLogo(queryClient, current.sourceId, current.animeId);
    if (nextSlide) prefetchTitleLogo(queryClient, nextSlide.sourceId, nextSlide.animeId);
  }, [queryClient, current?.sourceId, current?.animeId, nextSlide?.sourceId, nextSlide?.animeId]); // eslint-disable-line react-hooks/exhaustive-deps
  // Lets the page tint itself after the slide on screen (see the home page's backdrop).
  useEffect(() => { if (current) onSlideChange?.(current); }, [current, onSlideChange]);
  // A title with a one-line title/description needs less room than one with two - real, wanted
  // variation, not a bug. Left alone, that also meant the whole page below the hero visibly jumped
  // on every single slide change, whether or not anyone was even looking at the hero right then.
  // The section reports its own natural height up through `onHeightChange`, applied here as an
  // explicit, CSS-transitioned `height` on this wrapper (which - unlike the slide's own content -
  // never remounts, so it actually has something to transition *from*): a real slide-to-slide
  // difference now animates smoothly instead of jumping. `isVisibleRef`/`pendingHeightRef` below
  // additionally hold that update back while this carousel is scrolled out of view - a change still
  // happens on schedule underneath, but nothing below it moves until it can actually be seen
  // happening, which is the one part a smooth animation alone wouldn't have fixed.
  const [sectionHeight, setSectionHeight] = useState<number | null>(null);
  const containerRef = useRef<HTMLDivElement>(null);
  const isVisibleRef = useRef(true);
  const pendingHeightRef = useRef<number | null>(null);
  useEffect(() => {
    const el = containerRef.current;
    if (!el || typeof IntersectionObserver === "undefined") return;
    const observer = new IntersectionObserver(([entry]) => {
      isVisibleRef.current = entry.isIntersecting;
      setInViewport(entry.isIntersecting);
      if (entry.isIntersecting && pendingHeightRef.current !== null) {
        setSectionHeight(pendingHeightRef.current);
        pendingHeightRef.current = null;
      }
    });
    observer.observe(el);
    return () => observer.disconnect();
  }, []);
  const handleHeightChange = useCallback((height: number) => {
    if (isVisibleRef.current) setSectionHeight(height);
    else pendingHeightRef.current = height;
  }, []);
  if (!current) return null;
  const goTo = (i: number) => { deadlineRef.current = Date.now() + HERO_INTERVAL_MS; setIndex(i); };
  return <div
    ref={containerRef}
    className="relative overflow-hidden transition-[height] duration-300 ease-in-out"
    style={sectionHeight ? { height: sectionHeight } : undefined}
    onMouseEnter={() => setHovered(true)}
    onMouseLeave={() => setHovered(false)}
  >
    <AnimatePresence mode="wait">
      <motion.div key={current.key} initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }} transition={{ duration: 0.4, ease: "easeOut" }}>
        <Hero slide={current} label={label} sourceName={sourceName} paused={paused} onHeightChange={handleHeightChange} />
      </motion.div>
    </AnimatePresence>
    {slides.length > 1 && <div style={edgeStyle} className="absolute bottom-10 right-8 z-10 flex items-end gap-2.5">
      {slides.map((slide, i) => (
        <HeroThumb key={slide.key} slide={slide} active={i === index} index={index} paused={paused} onClick={() => goTo(i)} label={`${i + 1}`} />
      ))}
    </div>}
  </div>;
}
/** One slide as a small poster in the carousel's corner: the next ones to come, and a click to jump
 * to one. The showing slide is the bigger one, with the time left until the next as a bar. */
function HeroThumb({ slide, active, index, paused, onClick, label }: { slide: HeroSlide; active: boolean; index: number; paused: boolean; onClick: () => void; label: string }) {
  const [src, onError] = useResizeProxyFallback(slide.posterUrl ?? undefined);
  return (
    <button
      onClick={onClick}
      aria-label={label}
      title={slide.title}
      className={cn(
        "relative shrink-0 overflow-hidden rounded-xl bg-white/10 ring-1 transition-all duration-300",
        active ? "h-[124px] w-[88px] opacity-100 ring-2 ring-white" : "h-[104px] w-[74px] opacity-55 ring-white/15 hover:opacity-90",
      )}
    >
      {src && <img src={src} onError={onError} alt="" className="h-full w-full object-cover" />}
      <span className="absolute inset-x-0 bottom-0 h-[3px] bg-white/20">
        {active && (
          // Keyed on the slide index: a pause just freezes this bar in place, only a new slide restarts it.
          <span
            key={index}
            style={{ animationDuration: `${HERO_INTERVAL_MS}ms`, animationPlayState: paused ? "paused" : "running" }}
            className="block h-full w-full origin-left animate-[hero-progress_linear_forwards] bg-white"
          />
        )}
      </span>
    </button>
  );
}

function Hero({ slide, label, sourceName, paused, onHeightChange }: { slide: HeroSlide; label: string; sourceName: string; paused: boolean; onHeightChange: (height: number) => void }) {
  const { t } = useTranslation();
  // The artwork stays full-bleed, but everything drawn on it (text, action, logo, thumbs) lines up
  // with the rows below when the page-width setting is on - they are all centred in the same
  // 1400px column there.
  const centered = useUiStore((s) => s.centeredLayout);
  const edgeStyle = heroEdgeStyle(centered);
  // Reports this slide's own natural height up to HeroCarousel (see its own comment on
  // `sectionHeight`) - one observer here catches every reason this section's height can change
  // (a one vs. two-line title, a longer description, the read-more toggle, ...) instead of each
  // needing its own separate measurement plumbed up separately.
  const sectionRef = useRef<HTMLElement>(null);
  useEffect(() => {
    const el = sectionRef.current;
    if (!el) return;
    const observer = new ResizeObserver(() => onHeightChange(el.scrollHeight));
    observer.observe(el);
    return () => observer.disconnect();
  }, [onHeightChange]);
  const title = slide.title;
  const [descriptionOpen, setDescriptionOpen] = useState(false);
  const description = slide.description || t("catalog.heroFallbackDescription");
  const genres = (slide.genres ?? []).slice(0, 3);
  const [posterSrc, onPosterError] = useResizeProxyFallback(slide.posterUrl ?? undefined);
  // The title's wide cover and logo (the same lookup the title page uses): until the wide cover has
  // loaded the poster fills the slide as before, and stays when the title has none.
  const art = useTitleLogo(slide.sourceId, slide.animeId, true);
  const wide = useArtSource(art.logo?.background, "banner");
  return <section ref={sectionRef} className="relative isolate flex min-h-[clamp(540px,72vh,720px)] flex-col justify-end overflow-hidden pb-16 pt-24">
    {/* The picture dissolves at the bottom (a mask) into the page's tinted backdrop under it: fading it to a
        flat colour left a hard band where that colour met the tint. */}
    <div ref={wide.ref} className="absolute inset-0 -z-10 overflow-hidden opacity-75" style={HERO_BOTTOM_FADE}>
      {wide.src && (
        <img
          key={wide.src}
          src={wide.src}
          onLoad={wide.onLoad}
          onError={wide.onError}
          fetchPriority="high"
          alt=""
          decoding="async"
          style={{ animationDuration: `${HERO_INTERVAL_MS + 1000}ms`, animationPlayState: paused ? "paused" : "running" }}
          className={cn("absolute inset-0 h-full w-full animate-[hero-zoom_ease-out_forwards] object-cover object-[center_25%] transition-opacity duration-500 motion-reduce:animate-none motion-reduce:transition-none", wide.visible ? "opacity-100" : "opacity-0")}
        />
      )}
      {posterSrc && (
        <img
          src={posterSrc}
          onError={onPosterError}
          // The first thing on screen: ahead of the posters in the rows below it.
          fetchPriority="high"
          alt=""
          decoding="async"
          style={{ animationDuration: `${HERO_INTERVAL_MS + 1000}ms`, animationPlayState: paused ? "paused" : "running" }}
          className={cn("h-full w-full animate-[hero-zoom_ease-out_forwards] object-cover object-[center_25%] transition-opacity duration-500 motion-reduce:animate-none motion-reduce:transition-none", wide.visible && "opacity-0")}
        />
      )}
      <div className="absolute inset-0" style={{ backgroundImage: [
        "linear-gradient(180deg, #17161b 0px, transparent 64px)",
        "linear-gradient(90deg, rgba(23,22,27,.82) 0%, rgba(23,22,27,.54) 42%, rgba(23,22,27,.08) 100%)",
        "linear-gradient(0deg, rgba(23,22,27,.55) 0%, transparent 55%)",
      ].join(", ") }} />
    </div>
    {/* Low on the picture's right, above the little posters that turn the slides. */}
    <div style={edgeStyle} className="absolute bottom-[212px] right-8 z-10">
      <TitleLogoImage url={art.logo?.url} className="flex h-24 w-80 items-end justify-end" imageClassName="max-h-24 max-w-80 object-contain object-right-bottom" />
    </div>
    <div className={cn("mx-auto w-full px-(--page-pad-x)", centered && "max-w-[1400px]")}>
      <div className="max-w-[min(42rem,calc(100%-440px))]">
      <span className="mb-4 inline-flex items-center gap-1.5 rounded-full bg-white/10 py-1 pl-3 pr-3 text-[11px] font-bold uppercase tracking-[.14em] text-accent-text">
        {slide.label ?? label}
        <span className="flex h-4 w-4 shrink-0 items-center justify-center overflow-hidden rounded-full bg-white/15">
          {slide.sourceIconUrl ? <img src={slide.sourceIconUrl} alt="" className="h-full w-full object-cover" /> : <Radio className="h-2.5 w-2.5 text-zinc-300" strokeWidth={2} />}
        </span>
        {sourceName}
      </span>
      {/* Plain line-clamp, no measured/reserved height - a one-line title costs less room than a
          two-line one, same as a short description costs less than a long one, and that's fine:
          HeroCarousel's own wrapper (see its `sectionHeight`) is what smooths the resulting height
          difference into a transition instead of a jump, not this. */}
      <h1 className="line-clamp-2 max-w-xl select-text text-4xl font-bold leading-[1.05] tracking-[-.04em] text-white md:text-6xl md:leading-none">{title}</h1>
      <p className={cn("mt-5 max-w-lg select-text text-sm leading-6 text-zinc-200", !descriptionOpen && "line-clamp-3")}>{description}</p>
      {slide.description && <button onClick={() => setDescriptionOpen((value) => !value)} className="mt-2 inline-flex items-center gap-1 text-xs font-semibold text-zinc-300 transition hover:text-white">{descriptionOpen ? t("common.hideDescription") : t("common.readDescription")}<ChevronDown className={`h-3.5 w-3.5 transition-transform duration-300 ${descriptionOpen ? "rotate-180" : ""}`} strokeWidth={2.5} /></button>}
      <div className="mt-5 flex flex-wrap items-center gap-2 text-xs font-medium text-zinc-200">
        {slide.rating && (
          <span className="flex items-center gap-1 rounded-md bg-amber-400/15 px-2 py-1 font-bold text-amber-400">
            <Star className="h-3 w-3 fill-current" strokeWidth={0} />
            {formatHeroRating(slide.rating.value)}
          </span>
        )}
        <span className="rounded-md bg-white/15 px-2 py-1">{slide.type?.toUpperCase() || t("common.typeFallback")}</span>
        {slide.year ? <span className="rounded-md bg-white/15 px-2 py-1">{slide.year}</span> : null}
        {slide.episodeCount ? <span className="rounded-md bg-white/15 px-2 py-1">{t("common.episodesShort", { count: slide.episodeCount })}</span> : null}
        {genres.map((genre) => (
          <GenreChip key={genre} genre={genre} sourceId={slide.sourceId} className={HERO_GENRE_CHIP_CLASS} />
        ))}
      </div>
      <div className="mt-8">{slide.action}</div>
      </div>
    </div>
  </section>;
}

function formatHeroRating(value: number): string {
  return Number.isInteger(value) ? String(value) : value.toFixed(2).replace(/0$/, "");
}
