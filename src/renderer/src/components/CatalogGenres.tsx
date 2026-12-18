import { useEffect, useMemo, useState } from "react";
import { useTranslation } from "react-i18next";
import { cn } from "@/lib/cn";
import { isMobile } from "@/lib/mobile";
import { genreFilterDef, genreRow, genresByUse, toggleGenre } from "@/lib/catalogGenres";
import { tristateOf, withFilterValue, type SearchFilters } from "@/lib/searchFilters";
import type { AnimeTitle, SearchFilterDef, SearchFilterOption } from "@shared/types";

// The phone's row scrolls sideways, fading out under the buttons at its end; the desktop's is one line beside the filters, and what does not fit
// is left out of it (the filters window has them all).
const SHOWN = isMobile ? 20 : 12;

/**
 * A row of the source's genres over the catalog - a shortcut to the genre filter of the filters
 * window, the same values. Nothing for a source without one.
 */
export function CatalogGenres({ sourceId, defs, filters, titles, settled, onChange }: {
  sourceId: string;
  defs: SearchFilterDef[];
  filters: SearchFilters;
  titles: AnimeTitle[];
  /** The first titles have come, or will not: the order can be decided. */
  settled: boolean;
  onChange: (filters: SearchFilters) => void;
}) {
  const { t } = useTranslation();
  const def = useMemo(() => genreFilterDef(defs), [defs]);
  // Decided once per source, by the first titles it showed: an order that followed the results would
  // move the row under the finger at every press.
  const [order, setOrder] = useState<{ sourceId: string; options: SearchFilterOption[] } | null>(null);
  const decided = order?.sourceId === sourceId ? order.options : null;
  useEffect(() => {
    if (def && settled && !decided) setOrder({ sourceId, options: genresByUse(def, titles) });
  }, [def, settled, decided, sourceId, titles]);

  if (!def) return null;
  const value = filters[def.id];
  return (
    <div role="group" aria-label={t("search.filters.genres", { defaultValue: def.title })} className="no-scrollbar flex h-9 min-w-0 flex-1 flex-wrap gap-2 overflow-hidden mobile:-ml-4 mobile:flex-nowrap mobile:overflow-x-auto mobile:overscroll-x-contain mobile:pl-4 mobile:pr-6 mobile:mask-[linear-gradient(to_right,#000_calc(100%-1.5rem),transparent)]">
      {!decided && Array.from({ length: isMobile ? 5 : SHOWN }).map((_, index) => <div key={index} className={cn("skeleton h-9 shrink-0 rounded-full", index % 3 === 1 ? "w-28" : "w-20")} />)}
      {decided && genreRow(decided, value, SHOWN).map((option) => {
        const state = tristateOf(value, option.id);
        return (
          <button
            key={option.id}
            type="button"
            aria-pressed={state !== "none"}
            onClick={() => onChange(withFilterValue(filters, def.id, toggleGenre(def, value, option.id)))}
            className={cn(
              "h-9 shrink-0 rounded-full px-4 text-[13px] font-semibold transition-colors",
              state === "include" && "bg-text text-bg",
              state === "exclude" && "bg-rose-500/15 text-rose-600 line-through dark:text-rose-300",
              state === "none" && "bg-text/6 text-text/80 hover:bg-text/11 hover:text-text active:mobile:bg-text/12",
            )}
          >
            {option.title}
          </button>
        );
      })}
    </div>
  );
}
