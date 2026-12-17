import { Link } from "@tanstack/react-router";
import { useState } from "react";
import { useTranslation } from "react-i18next";
import { Eye } from "lucide-react";
import { HorizontalScrollRow } from "@/components/HorizontalScrollRow";
import { SmoothImage } from "@/components/SmoothImage";
import { PosterFallback } from "@/components/PosterFallback";
import { isMobile } from "@/lib/mobile";
import { useNearViewport } from "@/lib/useNearViewport";
import { cn } from "@/lib/cn";
import { STATUS_ID_ALIASES } from "@/lib/searchFilters";
import type { RelatedAnimeTitle } from "@shared/types";

// Same "6 full + a peek of the 7th" ratio the old hand-rolled version used (60px = 6 gaps of
// gap-2.5/0.625rem, for a row that shows 7 cards' worth of width) - just expressed as a plain
// Tailwind width class, like HorizontalScrollRow's other callers, instead of a CSS custom property.
const RELATED_CARD_WIDTH_CLASSES = "w-[calc((100%-6*0.625rem)/6.2)] mobile:w-[30vw]";

// Both "other titles" sections of this page: "Связанные тайтлы" (franchiseAnime/relatedAnime, a
// compact strip next to the watch/library actions) and "Похожие тайтлы" (similarAnime, under the
// episode list). They used to be a strip and a full AnimeCard grid, which made a page that says the
// same kind of thing twice look like it says two different kinds of thing; one arrow-scrolled row
// each reads as one page. Only the heading and the surrounding spacing differ, and the current
// title is marked in place, which only the related strip ever contains.
// Reserve the same space in the row, including when restoring scroll position.
// Only create poster layers and observers for cards approaching the phone viewport.
function MobileCover({ children }: { children: React.ReactNode }) {
  const [ref, near] = useNearViewport<HTMLDivElement>();
  return near ? children : <div ref={ref} className="aspect-2/3 w-full rounded-xl bg-surface" />;
}

// The strip's poster with its own fallback: it shows while the picture loads (instead of a blank
// frame), and stays if it never arrives - a failed <img> would otherwise flash its broken mark.
function StripCover({ item, isCurrent }: { item: RelatedAnimeTitle; isCurrent: boolean }) {
  const { t } = useTranslation();
  const [failed, setFailed] = useState(false);
  const [loaded, setLoaded] = useState(false);
  if (!item.posterUrl || failed) return <PosterFallback title={item.title} caption={t("common.noPoster")} />;
  return <>
    {!loaded && <div className="absolute inset-0"><PosterFallback title={item.title} /></div>}
    <SmoothImage
      lazy={!isMobile}
      src={item.posterUrl}
      alt={item.title}
      onLoad={() => setLoaded(true)}
      onError={() => setFailed(true)}
      // Hidden, not unmounted, until loaded - see PosterCard's own poster.
      className={cn("h-full w-full transition-transform duration-500 ease-out", !loaded && "invisible", isCurrent ? "opacity-50 grayscale" : "group-hover:scale-[1.05] group-hover:will-change-transform")}
    />
  </>;
}

export function TitleStrip({ items, sourceId, currentAnimeId, heading }: { items: RelatedAnimeTitle[]; sourceId: string; currentAnimeId?: string; heading: React.ReactNode }) {
  const { t } = useTranslation();
  if (items.length === 0) return null;

  return <div>
    {heading}
    <HorizontalScrollRow
      items={items}
      getKey={(item) => item.id}
      cardWidthClassName={RELATED_CARD_WIDTH_CLASSES}
      renderItem={(item) => {
        const isCurrent = item.id === currentAnimeId;
        const status = item.status ? (STATUS_ID_ALIASES[item.status] ?? item.status) : null;
        const meta = [
          item.type ? item.type.toUpperCase() : null,
          item.year ? String(item.year) : null,
          status ? t(`detail.status.${status}`, { defaultValue: status }) : null,
        ].filter(Boolean).join(" · ");
        // The name lives on the poster itself, over a gradient that is always there - not repeated
        // under it, and not something that only shows on hover; the line below it says what kind of
        // title it is, when it came out and how it stands.
        const cover = <div className="relative aspect-2/3 w-full overflow-hidden rounded-xl bg-surface ring-1 ring-border">
          <StripCover item={item} isCurrent={isCurrent} />
          <div className="pointer-events-none absolute inset-x-0 bottom-0 h-3/5 bg-linear-to-t from-black/90 via-black/55 to-transparent transition-opacity duration-300" />
          <div className="pointer-events-none absolute inset-x-0 bottom-0 p-3">
            <p className="line-clamp-3 text-[13px] font-semibold leading-snug text-white [filter:drop-shadow(0_1px_2px_rgb(0_0_0/0.1))_drop-shadow(0_1px_1px_rgb(0_0_0/0.06))]">{item.title}</p>
            {meta && <p className="mt-1 line-clamp-1 text-[11px] font-medium text-white/65">{meta}</p>}
          </div>
          {/* The hover frame is its own layer inside the clip, not a ring on the outside of it: drawn
              by the same box on all four sides, so it is even all the way round. */}
          <div className="pointer-events-none absolute inset-0 rounded-xl border-[1.7px] border-transparent transition-colors duration-200 group-hover:border-accent" />
          {isCurrent && <div className="absolute left-2 top-2 flex items-center gap-1 rounded-md bg-black/75 px-1.5 py-1 text-[10px] font-semibold text-white/85">
            <Eye className="h-3 w-3" strokeWidth={2.5} />
            {t("detail.relatedHere")}
          </div>}
        </div>;
        const content = isMobile ? <MobileCover>{cover}</MobileCover> : cover;
        return isCurrent
          ? <div className="min-w-0" title={t("detail.relatedCurrentTitle")}>{content}</div>
          : <Link to="/anime/$sourceId/$animeId" params={{ sourceId, animeId: item.id }} aria-label={isMobile ? [item.title, meta].filter(Boolean).join(" · ") : undefined} className="group block min-w-0">{content}</Link>;
      }}
    />
  </div>;
}
