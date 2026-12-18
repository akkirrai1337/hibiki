import type { TFunction } from "i18next";
import { optionLabel } from "@/components/SearchFiltersPanel";
import { ageRatingRank, isAgeRatingFilter, yearOptions } from "@/lib/filterVisuals";
import { asList, asRange, asTristate, isFilterSet, tristateOf } from "@/lib/searchFilters";
import type { FilterValue, SearchFilterDef } from "@shared/types";

export interface FilterPick {
  key: string;
  label: string;
  /** Says nothing without its filter's name beside it: a span of numbers. */
  bare: boolean;
  excluded: boolean;
  /** The filter's value once this pick is taken off. */
  without: FilterValue;
}

const span = (from: number | string, to: number | string) => (from === to ? String(from) : `${from}–${to}`);

/** What is picked in a filter, as people read it: an option each, or the whole span for a slider. */
export function filterPicks(def: SearchFilterDef, value: FilterValue | undefined, t: TFunction): FilterPick[] {
  if (value === undefined || !isFilterSet(value)) return [];
  const whole = (label: string, bare: boolean): FilterPick[] => [{ key: def.id, label, bare, excluded: false, without: "" }];
  if (def.type === "text") return whole(String(value), true);
  if (def.type === "range") {
    const { from, to } = asRange(value);
    return whole(span(from ?? def.min ?? 0, to ?? def.max ?? 100), true);
  }
  const { include } = asTristate(value);
  const years = yearOptions(def)?.filter((year) => include.includes(year.id));
  if (years?.length) return whole(span(years[0].year, years[years.length - 1].year), true);
  if (isAgeRatingFilter(def)) {
    const strictest = (def.options ?? []).filter((option) => include.includes(option.id))
      .sort((a, b) => (ageRatingRank(b.title) ?? 0) - (ageRatingRank(a.title) ?? 0))[0];
    return strictest ? whole(t("search.filters.ratingUpTo", { rating: strictest.title }), false) : [];
  }
  return (def.options ?? []).flatMap((option) => {
    const state = tristateOf(value, option.id);
    if (state === "none") return [];
    const kept = asTristate(value);
    const without: FilterValue = def.type === "tristate"
      ? { include: kept.include.filter((id) => id !== option.id), exclude: kept.exclude.filter((id) => id !== option.id) }
      : def.type === "multi" ? asList(value).filter((id) => id !== option.id) : "";
    return [{ key: `${def.id}:${option.id}`, label: optionLabel(def, option, t), bare: false, excluded: state === "exclude", without }];
  });
}
