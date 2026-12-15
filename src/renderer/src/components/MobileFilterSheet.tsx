import { useEffect, useMemo, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { ArrowLeft, ChevronRight, Search, X } from "lucide-react";
import { BottomSheet } from "@/components/BottomSheet";
import { FilterControl, FilterSection, inWindowOrder, isLongList, optionLabel } from "@/components/SearchFiltersPanel";
import { useBackHandler } from "@/lib/mobile";
import { cn } from "@/lib/cn";
import { withoutUnknown } from "@/lib/filterVisuals";
import { pickedCount, useLiveFilters } from "@/lib/liveFilters";
import { asList, asTristate, isFilterSet, tristateOf, type SearchFilters } from "@/lib/searchFilters";
import type { FilterValue, SearchFilterDef } from "@shared/types";

/**
 * The phone's filters, for the catalog and the search alike. The sheet itself holds the short
 * controls (status, type, year) and one row per long list (genres), with what is picked from it; the
 * row opens that list over the whole sheet, with its own search. What is picked applies when the
 * sheet is done with - "Show", or closing it any other way - not at every tap.
 */
export function MobileFilterSheet({ open, onClose, defs, filters, onChange, loading }: {
  open: boolean;
  onClose: () => void;
  defs: SearchFilterDef[];
  filters: SearchFilters;
  onChange: (filters: SearchFilters) => void;
  loading: boolean;
}) {
  const { t } = useTranslation();
  const { draft, change, apply, reset } = useLiveFilters(filters, onChange, true);
  const ordered = useMemo(() => inWindowOrder(withoutUnknown(defs)), [defs]);
  const [listId, setListId] = useState<string | null>(null);
  const [query, setQuery] = useState("");
  const list = ordered.find((def) => def.id === listId) ?? null;
  const titleOf = (def: SearchFilterDef) => t(`search.filters.${def.id}`, { defaultValue: def.title });

  const showList = (id: string | null) => {
    setListId(id);
    setQuery("");
  };
  // Each of the two starts from its top: they share the sheet's one scrolling body.
  const content = useRef<HTMLDivElement>(null);
  useEffect(() => { content.current?.parentElement?.scrollTo({ top: 0 }); }, [listId, query]);
  // Opened again, the sheet starts from its first screen.
  useEffect(() => { if (open) showList(null); }, [open]);
  // Back steps out of the list first (registered after the sheet's own handler, so it is asked first).
  useBackHandler(open && list !== null, () => showList(null));

  const finish = () => {
    apply();
    onClose();
  };
  const canReset = list ? isFilterSet(draft[list.id]) : pickedCount(defs, draft) > 0;

  return (
    <BottomSheet
      open={open}
      prewarm
      onClose={finish}
      className={list ? "h-[85vh]" : undefined}
      title={
        <div>
          <div className="flex min-h-10 items-center gap-1">
            {list && (
              <button type="button" onClick={() => showList(null)} aria-label={t("detail.back")} className="-ml-2.5 flex h-10 w-10 shrink-0 items-center justify-center rounded-full active:bg-text/[.08]">
                <ArrowLeft className="h-[22px] w-[22px]" strokeWidth={2.25} />
              </button>
            )}
            <h2 className="min-w-0 flex-1 truncate text-xl font-bold tracking-[-.02em]">{list ? titleOf(list) : t("search.filters.button")}</h2>
            {canReset && (
              <button type="button" onClick={() => (list ? change(list, "") : reset())} className="-mr-3 h-10 shrink-0 rounded-full px-3 text-sm font-semibold text-muted active:bg-text/[.06]">
                {t("search.filters.reset")}
              </button>
            )}
          </div>
          {/* Over the list, not in it: it stays while the list scrolls. */}
          {list && (
            <div className="relative mb-2 mt-2" onPointerDown={(event) => event.stopPropagation()}>
              <Search className="pointer-events-none absolute left-4 top-1/2 h-[18px] w-[18px] -translate-y-1/2 text-muted" strokeWidth={2} />
              <input
                value={query}
                onChange={(event) => setQuery(event.target.value)}
                onKeyDown={(event) => { if (event.key === "Enter") event.currentTarget.blur(); }}
                enterKeyHint="search"
                placeholder={t("search.filters.findOption")}
                aria-label={t("search.filters.findOption")}
                className="h-11 w-full select-text rounded-full bg-text/[.06] pl-11 pr-11 text-[15px] font-normal text-text outline-none placeholder:text-muted"
              />
              {query && (
                <button type="button" onClick={() => setQuery("")} aria-label={t("search.clear")} className="absolute right-1 top-1/2 flex h-9 w-9 -translate-y-1/2 items-center justify-center rounded-full text-muted active:bg-text/[.08]">
                  <X className="h-4 w-4" strokeWidth={2.25} />
                </button>
              )}
            </div>
          )}
        </div>
      }
      footer={<button type="button" onClick={finish} className="h-12 w-full rounded-full bg-text text-[15px] font-bold text-bg active:opacity-90">{t("search.filters.show")}</button>}
    >
      <div ref={content} className="px-3 pb-2 pt-2">
        {loading ? <p className="py-6 text-center text-sm text-muted">…</p>
          : list ? <ListOptions def={list} query={query} value={draft[list.id]} onChange={(value) => change(list, value)} />
          : <div className="flex flex-col gap-6">
            {ordered.map((def) => isLongList(def)
              ? <ListRow key={def.id} def={def} title={titleOf(def)} value={draft[def.id]} onOpen={() => showList(def.id)} onChange={(value) => change(def, value)} />
              : <FilterSection key={def.id} title={titleOf(def)}><FilterControl def={def} value={draft[def.id]} onChange={(value) => change(def, value)} /></FilterSection>)}
          </div>}
      </div>
    </BottomSheet>
  );
}

function ListOptions({ def, query, value, onChange }: { def: SearchFilterDef; query: string; value: FilterValue | undefined; onChange: (value: FilterValue) => void }) {
  const { t } = useTranslation();
  const needle = query.trim().toLowerCase();
  const found = needle ? (def.options ?? []).filter((option) => option.title.toLowerCase().includes(needle)) : def.options ?? [];
  if (found.length === 0) return <p className="py-10 text-center text-sm text-muted">{t("search.empty", { query: query.trim() })}</p>;
  return <FilterControl unfolded def={{ ...def, options: found }} value={value} onChange={onChange} />;
}

/** A long list on the sheet's first screen: the way into it, and what is picked from it, each taken off by a tap. */
function ListRow({ def, title, value, onOpen, onChange }: { def: SearchFilterDef; title: string; value: FilterValue | undefined; onOpen: () => void; onChange: (value: FilterValue) => void }) {
  const { t } = useTranslation();
  const picked = (def.options ?? []).filter((option) => tristateOf(value, option.id) !== "none");
  const without = (id: string): FilterValue => {
    if (def.type !== "tristate") return asList(value).filter((x) => x !== id);
    const { include, exclude } = asTristate(value);
    return { include: include.filter((x) => x !== id), exclude: exclude.filter((x) => x !== id) };
  };
  return (
    <section>
      <button type="button" onClick={onOpen} className="flex h-14 w-full items-center gap-3 rounded-2xl bg-text/[.06] px-4 text-left active:bg-text/[.1]">
        <span className="min-w-0 flex-1 truncate text-[15px] font-bold text-text">{title}</span>
        {picked.length > 0 && <span className="text-sm font-semibold tabular-nums text-muted">{picked.length}</span>}
        <ChevronRight className="h-5 w-5 shrink-0 text-muted" strokeWidth={2} />
      </button>
      {picked.length > 0 && (
        <div className="mt-2.5 flex flex-wrap gap-2">
          {picked.map((option) => {
            const excluded = tristateOf(value, option.id) === "exclude";
            return (
              <button
                key={option.id}
                type="button"
                onClick={() => onChange(without(option.id))}
                className={cn("inline-flex min-h-10 items-center gap-1.5 rounded-full pl-4 pr-3 text-sm font-semibold", excluded ? "bg-[#FF9999]/20 text-rose-700 dark:text-[#FF9999]" : "bg-[#80DF87]/20 text-emerald-700 dark:text-[#80DF87]")}
              >
                {excluded && <span aria-hidden>−</span>}
                {optionLabel(def, option, t)}
                <X className="h-3.5 w-3.5 opacity-70" strokeWidth={2.5} />
              </button>
            );
          })}
        </div>
      )}
    </section>
  );
}
