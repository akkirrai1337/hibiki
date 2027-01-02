import { useEffect, useState } from "react";
import { inWindowOrder } from "@/components/SearchFiltersPanel";
import { withoutUnknown } from "@/lib/filterVisuals";
import { isFilterSet, withFilterValue, type SearchFilters } from "@/lib/searchFilters";
import type { FilterValue, SearchFilterDef } from "@shared/types";

// Picking a filter reloads the results under the panel, so changes are sent on once the user pauses
// rather than on every click.
const APPLY_DELAY_MS = 400;

/**
 * The filters being picked, and when they take effect: on the desktop live, a short pause after each
 * change; on the phone (`deferred`) only once the sheet is done with - apply() on "Done" or on closing
 * it - so the results behind it do not reload at every tap.
 */
export function useLiveFilters(filters: SearchFilters, onChange: (filters: SearchFilters) => void, deferred = false, sourceId?: string) {
  const [edit, setEdit] = useState({ base: filters, sourceId, value: filters });
  const draft = edit.base === filters && edit.sourceId === sourceId ? edit.value : filters;
  useEffect(() => {
    if (deferred || draft === filters) return;
    const timer = setTimeout(() => onChange(draft), APPLY_DELAY_MS);
    return () => clearTimeout(timer);
  }, [deferred, draft, filters, onChange]);
  const change = (def: SearchFilterDef, value: FilterValue) => setEdit((current) => ({
    base: filters, sourceId, value: withFilterValue(current.base === filters && current.sourceId === sourceId ? current.value : filters, def.id, value),
  }));
  const apply = () => {
    if (draft !== filters) onChange(draft);
  };
  const reset = () => setEdit({ base: filters, sourceId, value: {} });
  return { draft, change, apply, reset };
}

/** How many of the source's filters are picked. */
export function pickedCount(defs: SearchFilterDef[], filters: SearchFilters): number {
  return inWindowOrder(withoutUnknown(defs)).filter((d) => isFilterSet(filters[d.id])).length;
}
