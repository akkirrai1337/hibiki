import type { AnimeTitle, FilterValue, SearchFilterDef, SearchFilterOption } from "@shared/types";
import { isGenreFilter } from "@/lib/genreLink";
import { asTristate, cycleTristate, tristateOf, type ChipState } from "@/lib/searchFilters";

const normalize = (text: string) => text.trim().toLowerCase();

/** The source's own genre filter, or null when it has none that can be picked from. */
export function genreFilterDef(defs: SearchFilterDef[]): SearchFilterDef | null {
  return defs.find((def) => isGenreFilter(def) && (def.type === "multi" || def.type === "tristate" || def.type === "select") && genreOptions(def).length > 1) ?? null;
}

/** A select's "Any" is how it is switched off, not a genre. */
function genreOptions(def: SearchFilterDef): SearchFilterOption[] {
  return (def.options ?? []).filter((option) => option.id !== "" && !/^(<.*>|any|all|none|unknown|все|любой|всі|будь-який)$/i.test(option.title.trim()));
}

/**
 * The source's genres with the ones most of these titles have first: a source lists a hundred of them
 * in an order of its own, and a short row wants the ones worth pressing. Ties keep the source's order.
 */
export function genresByUse(def: SearchFilterDef, titles: Pick<AnimeTitle, "genres">[]): SearchFilterOption[] {
  const uses = new Map<string, number>();
  for (const title of titles) {
    for (const genre of new Set((title.genres ?? []).map(normalize))) uses.set(genre, (uses.get(genre) ?? 0) + 1);
  }
  const usesOf = (option: SearchFilterOption) => uses.get(normalize(option.title)) ?? 0;
  return [...genreOptions(def)].sort((a, b) => usesOf(b) - usesOf(a));
}

/** The first `limit` of them, after any picked elsewhere (the filters window) that would not be among those. */
export function genreRow(ordered: SearchFilterOption[], value: FilterValue | undefined, limit: number): SearchFilterOption[] {
  const row = ordered.slice(0, limit);
  return [...ordered.slice(limit).filter((option) => tristateOf(value, option.id) !== "none"), ...row];
}

/** A press in the row: picks the genre, or clears it however it was picked. */
export function toggleGenre(def: SearchFilterDef, value: FilterValue | undefined, id: string): FilterValue {
  const state: ChipState = tristateOf(value, id);
  if (def.type === "select") return state === "none" ? id : "";
  const { include, exclude } = state === "none" ? cycleTristate(value, id) : withoutOption(value, id);
  return def.type === "multi" ? include : { include, exclude };
}

function withoutOption(value: FilterValue | undefined, id: string) {
  const { include, exclude } = asTristate(value);
  return { include: include.filter((x) => x !== id), exclude: exclude.filter((x) => x !== id) };
}
