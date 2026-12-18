import { useEffect, useRef, useState } from "react";
import { Link } from "@tanstack/react-router";
import { useTranslation } from "react-i18next";
import { ChevronLeft, ChevronRight } from "lucide-react";
import { SmoothImage } from "@/components/SmoothImage";
import { cn } from "@/lib/cn";
import { isMobile } from "@/lib/mobile";
import { STATUS_ID_ALIASES } from "@/lib/searchFilters";
import type { RelatedAnimeTitle } from "@shared/types";

export function FranchiseStrip({ related, sourceId, animeId, className }: { related: RelatedAnimeTitle[]; sourceId: string; animeId: string; className?: string }) {
  const { t } = useTranslation();
  const scrollerRef = useRef<HTMLDivElement>(null);
  const currentRef = useRef<HTMLElement>(null);
  const hasOthers = related.some((item) => item.id !== animeId);
  // Opens on the open title, centred: set by hand, because scrollIntoView would scroll the page too.
  useEffect(() => {
    const scroller = scrollerRef.current;
    const current = currentRef.current;
    if (!scroller || !current) return;
    scroller.scrollLeft = current.offsetLeft - (scroller.clientWidth - current.clientWidth) / 2;
    updateEdges();
    // A wider window may leave nothing to scroll to, a narrower one something.
    const observer = new ResizeObserver(updateEdges);
    observer.observe(scroller);
    return () => observer.disconnect();
  }, [animeId, related.length]);
  // Desktop: a side with more covers past it fades out, so a cover cut by the edge reads as "more this
  // way" rather than as a cover cut off.
  const [edges, setEdges] = useState({ start: false, end: false });
  const updateEdges = () => {
    const scroller = scrollerRef.current;
    if (!scroller || isMobile) return;
    const start = scroller.scrollLeft > 2;
    const end = scroller.scrollLeft + scroller.clientWidth < scroller.scrollWidth - 2;
    setEdges((previous) => (previous.start === start && previous.end === end ? previous : { start, end }));
  };
  const scrollByPage = (direction: 1 | -1) => {
    const scroller = scrollerRef.current;
    scroller?.scrollBy({ left: direction * scroller.clientWidth * 0.8, behavior: window.matchMedia("(prefers-reduced-motion: reduce)").matches ? "auto" : "smooth" });
  };
  if (!hasOthers) return null;
  const edgeMask = `linear-gradient(90deg, ${edges.start ? "transparent, #000 4rem" : "#000"}, ${edges.end ? "#000 calc(100% - 4rem), transparent" : "#000"})`;

  const strip = <div
    ref={scrollerRef}
    onScroll={updateEdges}
    style={isMobile ? undefined : { maskImage: edgeMask, WebkitMaskImage: edgeMask }}
    className={cn("no-scrollbar overflow-x-auto", isMobile ? "-mx-4 mt-4 px-4" : "px-8", isMobile && className)}
  >
    <div className="flex w-max gap-2 pb-1">
      {related.map((item) => {
        const status = item.status ? (STATUS_ID_ALIASES[item.status] ?? item.status) : null;
        const meta = [item.type ? item.type.toUpperCase() : null, item.year ? String(item.year) : null, status === "announced" ? t("detail.status.announced", { defaultValue: status }) : null].filter(Boolean).join(" · ");
        const inner = <>
          <div className="aspect-2/3 w-11 shrink-0 overflow-hidden rounded-md bg-surface">
            {item.posterUrl ? <SmoothImage lazy src={item.posterUrl} alt="" className="h-full w-full object-cover" /> : null}
          </div>
          <div className="min-w-0 flex-1 text-left">
            <p className="line-clamp-2 text-xs font-semibold leading-snug text-text">{item.title}</p>
            {meta && <p className="mt-0.5 line-clamp-1 text-[10px] text-muted">{meta}</p>}
          </div>
        </>;
        // The ring is drawn inside the card: outside it, the scroller would cut its top edge off.
        const base = "flex w-46 shrink-0 items-center gap-2.5 rounded-xl p-1.5 ring-1 ring-inset";
        return item.id === animeId
          ? <div key={item.id} ref={currentRef as React.RefObject<HTMLDivElement>} aria-current="true" className={cn(base, "bg-accent/15 ring-accent/60")}>{inner}</div>
          : <Link key={item.id} to="/anime/$sourceId/$animeId" params={{ sourceId, animeId: item.id }} title={item.title} className={cn(base, "bg-text/4 opacity-75 ring-border transition hover:bg-text/8 hover:opacity-100 focus-visible:opacity-100 focus-visible:outline-hidden")}>{inner}</Link>;
      })}
    </div>
  </div>;
  if (isMobile) return strip;
  return <div className={cn("relative", className)}>
    {strip}
    <ScrollArrow side="left" shown={edges.start} onClick={() => scrollByPage(-1)} />
    <ScrollArrow side="right" shown={edges.end} onClick={() => scrollByPage(1)} />
  </div>;
}

/** For a mouse; a thumb scrolls the row itself. The look is HorizontalScrollRow's. */
function ScrollArrow({ side, shown, onClick }: { side: "left" | "right"; shown: boolean; onClick: () => void }) {
  const { t } = useTranslation();
  const Icon = side === "left" ? ChevronLeft : ChevronRight;
  return <button
    type="button"
    onClick={onClick}
    aria-label={t(side === "left" ? "common.scrollLeft" : "common.scrollRight")}
    aria-hidden={!shown}
    tabIndex={shown ? 0 : -1}
    className={cn("absolute top-1/2 z-10 -mt-5 flex h-9 w-9 items-center justify-center rounded-full bg-black/70 text-white shadow-lg transition duration-300 hover:scale-105", side === "left" ? "left-3" : "right-3", !shown && "pointer-events-none opacity-0")}
  ><Icon className="h-5 w-5" strokeWidth={2.5} /></button>;
}
