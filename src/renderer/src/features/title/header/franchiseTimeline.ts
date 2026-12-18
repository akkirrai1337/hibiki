import type { RelatedAnimeTitle } from "@shared/types";

/** What a card calls its title: the part that tells it from the others, or the name it shares with a number under it. */
export interface TimelineName { name: string; part: string | null }
export interface TimelineEntry extends TimelineName { item: RelatedAnimeTitle }
export interface TimelineYear { year: number | null; entries: TimelineEntry[] }

/** A separator a title's own name can end at: "Name: part", "Name - part", "Name. Part". */
const SEPARATOR = /^\s*[:.|–—-]\s+/;
/** "Name 2", "Name 2: part" - a number means nothing without the name before it. */
const NUMBERED = /^\s+\d+(?=$|[\s:.|–—-])/;

/** What every title starts with, up to a separator ("Re:Zero. "): the page's own heading already says it. */
function sharedStart(titles: string[]): string {
  let shared = titles[0] ?? "";
  for (const title of titles) while (!title.startsWith(shared)) shared = shared.slice(0, -1);
  return /^.*[:.|–—-]\s+/.exec(shared)?.[0] ?? "";
}

export function timelineNames(fullTitles: string[]): TimelineName[] {
  const start = fullTitles.length > 1 ? sharedStart(fullTitles).length : 0;
  const titles = fullTitles.map((title) => title.slice(start).trim() || title);
  const byLength = [...new Set(titles)].filter(Boolean).sort((a, b) => a.length - b.length);
  const names = titles.map((title): TimelineName => {
    for (const root of byLength) {
      if (root.length >= title.length || !title.toLowerCase().startsWith(root.toLowerCase())) continue;
      const rest = title.slice(root.length);
      if (NUMBERED.test(rest)) return { name: title.slice(0, root.length), part: rest.trim() };
      const part = rest.replace(SEPARATOR, "").trim();
      if (SEPARATOR.test(rest) && part) return { name: part[0].toUpperCase() + part.slice(1), part: null };
    }
    return { name: title, part: null };
  });
  // "Recap" of two different seasons says nothing: such titles keep their whole name.
  const key = ({ name, part }: TimelineName) => `${name}\n${part ?? ""}`.toLowerCase();
  const seen = new Map<string, number>();
  for (const name of names) seen.set(key(name), (seen.get(key(name)) ?? 0) + 1);
  return names.map((name, index) => (seen.get(key(name))! > 1 ? { name: titles[index], part: null } : name));
}

/** The franchise by year of release; within a year in the source's order, titles without a year last. */
export function franchiseTimeline(items: RelatedAnimeTitle[]): TimelineYear[] {
  const names = timelineNames(items.map((item) => item.title));
  const years = new Map<number | null, TimelineEntry[]>();
  items.forEach((item, index) => {
    // Sources write an unknown year as 0 too.
    const year = item.year || null;
    years.set(year, [...(years.get(year) ?? []), { item, ...names[index] }]);
  });
  return [...years].map(([year, entries]) => ({ year, entries })).sort((a, b) => (a.year ?? Infinity) - (b.year ?? Infinity));
}
