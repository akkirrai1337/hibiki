import type { AnimeTitle } from "@shared/types";

const titleKey = (item: AnimeTitle) => JSON.stringify([item.sourceId, item.id]);

export function uniqueTitles(pages: AnimeTitle[][]): AnimeTitle[] {
  const seen = new Set<string>();
  return pages.flat().filter((item) => {
    const key = titleKey(item);
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}

export function nextTitleOffset(pageSize: number, lastPage: AnimeTitle[], pages: AnimeTitle[][]): number | undefined {
  if (lastPage.length < pageSize) return undefined;
  const seen = new Set(pages.slice(0, -1).flat().map(titleKey));
  if (lastPage.every((item) => seen.has(titleKey(item)))) return undefined;
  return pages.reduce((offset, page) => offset + page.length, 0);
}
