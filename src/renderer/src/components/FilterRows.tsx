import { useMemo, useState } from "react";
import { useTranslation } from "react-i18next";
import { AnimatePresence, motion } from "motion/react";
import { ChevronDown, X } from "lucide-react";
import { cn } from "@/lib/cn";
import { FilterControl, LongListOptions, isLongList } from "@/components/SearchFiltersPanel";
import { filterPicks } from "@/lib/filterPicks";
import { inDisplayOrder, withoutUnknown } from "@/lib/filterVisuals";
import type { SearchFilters } from "@/lib/searchFilters";
import type { FilterValue, SearchFilterDef } from "@shared/types";

/**
 * The desktop drawer's filters: a row for each, saying what is picked in it, one open at a time - so
 * all of them are in sight at once. Above them, everything picked, each taken off by a click.
 */
export function FilterRows({ defs, draft, onChange }: { defs: SearchFilterDef[]; draft: SearchFilters; onChange: (def: SearchFilterDef, value: FilterValue) => void }) {
  const { t } = useTranslation();
  const rows = useMemo(() => inDisplayOrder(withoutUnknown(defs)).map((def) => ({ def, title: t(`search.filters.${def.id}`, { defaultValue: def.title }) })), [defs, t]);
  // Undefined until a row is pressed: the first one is open. Null is every row closed.
  const [pressed, setPressed] = useState<string | null | undefined>(undefined);
  const openId = pressed === undefined ? rows[0]?.def.id : pressed;
  const picked = rows.flatMap(({ def, title }) => filterPicks(def, draft[def.id], t).map((pick) => ({ ...pick, def, title })));

  return (
    <>
      {/* One line that is always there and scrolls sideways: growing with each pick, it would push the
          rows down from under the pointer. */}
      <div
        onWheel={(event) => { event.currentTarget.scrollLeft += event.deltaY; }}
        className="no-scrollbar flex h-12 shrink-0 items-center gap-1.5 overflow-x-auto border-b border-border px-5"
      >
        {picked.length === 0 && <p className="text-[13px] text-muted">{t("search.filters.nothingPicked")}</p>}
        {picked.map(({ key, def, title, label, bare, excluded, without }) => (
          <button
            key={key}
            type="button"
            onClick={() => onChange(def, without)}
            title={t("search.filters.reset")}
            className={cn(
              "flex h-7 max-w-48 shrink-0 items-center gap-1.5 rounded-full pl-3 pr-2 text-xs font-semibold transition-colors",
              excluded ? "bg-[#FF9999]/20 text-rose-700 hover:bg-[#FF9999]/30 dark:text-[#FF9999]" : "bg-text/10 text-text hover:bg-text/16",
            )}
          >
            <span className="truncate">{excluded && "− "}{bare ? `${title}: ${label}` : label}</span>
            <X className="h-3 w-3 shrink-0 opacity-60" strokeWidth={2.5} />
          </button>
        ))}
      </div>
      <div className="slim-scrollbar min-h-0 flex-1 overflow-y-auto [scrollbar-gutter:stable]">
        {rows.map(({ def, title }) => {
          const open = def.id === openId;
          const summary = picked.filter((pick) => pick.def === def).map(({ label, excluded }) => (excluded ? `−${label}` : label)).join(", ");
          return (
            <section key={def.id} className="border-b border-border last:border-b-0">
              <button
                type="button"
                onClick={() => setPressed(open ? null : def.id)}
                aria-expanded={open}
                className="flex h-12 w-full items-center gap-3 pl-5 pr-2.5 text-left transition-colors hover:bg-text/4"
              >
                <span className="max-w-[60%] shrink-0 truncate text-sm font-semibold text-text">{title}</span>
                <span className={cn("min-w-0 flex-1 truncate text-right text-[13px]", summary ? "font-semibold text-text" : "text-muted")}>
                  {summary || t("search.filters.any")}
                </span>
                <ChevronDown className={cn("h-4 w-4 shrink-0 text-muted transition-transform duration-200", open && "rotate-180")} strokeWidth={2.25} />
              </button>
              <AnimatePresence initial={false}>
                {open && (
                  <motion.div
                    key="content"
                    initial={{ height: 0, opacity: 0 }}
                    animate={{ height: "auto", opacity: 1 }}
                    exit={{ height: 0, opacity: 0 }}
                    transition={{ duration: 0.2, ease: "easeOut" }}
                    className="overflow-hidden"
                  >
                    <div className="pb-5 pl-5 pr-2.5 pt-1">
                      {isLongList(def)
                        ? <LongListOptions def={def} value={draft[def.id]} onChange={(value) => onChange(def, value)} />
                        : <FilterControl def={def} value={draft[def.id]} onChange={(value) => onChange(def, value)} />}
                    </div>
                  </motion.div>
                )}
              </AnimatePresence>
            </section>
          );
        })}
      </div>
    </>
  );
}
