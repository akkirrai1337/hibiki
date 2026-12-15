// Search, the filters it takes, the latest releases and a title's page.
import type { AnimeTitle, FilterValue, SearchFilterCatalog, SearchFilterOption, SearchRequest, TitleExtras } from "@shared/types";
import type { SourceContext } from "../types";
import { get, text } from "./api";
import { scheduleToTitle, toSimilar, toTitle, type YummyTitle } from "./titles";

// Checked against the live API: "votes" and "comments" answer HTTP 400, as do the short_* types.
const SORTS = ["top", "title", "year", "rating", "rating_counters", "views", "random", "id"];
const TYPES = ["tv", "movie", "ova", "special", "ona"];
const STATUSES = ["released", "ongoing", "announcement"];

const option = (id: string): SearchFilterOption => ({ id, title: id });

type Filters = NonNullable<SearchRequest["filters"]>;

function picked(value: FilterValue | undefined): string[] {
  if (!value) return [];
  if (typeof value === "string") return [value];
  if (Array.isArray(value)) return value;
  return "include" in value ? value.include : [];
}

const excluded = (value: FilterValue | undefined) => (value && typeof value === "object" && "exclude" in value ? value.exclude : []);
const rangeOf = (value: FilterValue | undefined) => (value && typeof value === "object" && "from" in value ? value : { from: null, to: null });
const csv = (list: string[]) => [...new Set(list.map((item) => item.trim()).filter(Boolean))].join(",") || null;

export async function search(context: SourceContext, request: SearchRequest): Promise<AnimeTitle[]> {
  const filters: Filters = request.filters ?? {};
  const query = request.query?.trim() ?? "";
  // A text search comes ordered by relevance already; browsing wants the top list.
  const sort = request.sort && request.sort !== "relevance" ? (SORTS.includes(request.sort) ? request.sort : null) : query ? null : "top";
  const year = rangeOf(filters.year);
  const params = {
    limit: request.limit || 20,
    offset: request.offset || 0,
    q: query || null,
    sort,
    types: csv(picked(filters.type)),
    genres: csv(picked(filters.genres)),
    genres_exclude: csv(excluded(filters.genres)),
    from_year: year.from || null,
    to_year: year.to || null,
  };
  // `status` takes one value and ignores a list without a word, so several are several requests.
  const statuses = picked(filters.status);
  const pages = await Promise.all((statuses.length > 0 ? statuses : [null]).map((status) => get<YummyTitle[]>(context, "/anime", { ...params, status })));
  const byId = new Map<number, YummyTitle>();
  for (const item of pages.flat()) if (!byId.has(item.anime_id)) byId.set(item.anime_id, item);
  return [...byId.values()].map(toTitle);
}

/** Aired most recently first; titles announced but not aired stand by the date they start. */
export async function latest(context: SourceContext, limit: number): Promise<AnimeTitle[]> {
  const schedule = await get<YummyTitle[]>(context, "/anime/schedule");
  const when = (item: YummyTitle) => item.episodes?.prev_date || item.episodes?.next_date || 0;
  const listed = schedule
    .filter(({ episodes }) => (episodes?.prev_date ?? 0) > 0 || (!episodes?.aired && (episodes?.next_date ?? 0) > 0))
    .sort((a, b) => when(b) - when(a));
  const byId = new Map<number, YummyTitle>();
  for (const item of listed) if (!byId.has(item.anime_id)) byId.set(item.anime_id, item);
  return [...byId.values()].slice(0, Math.max(limit || 20, 1)).map(scheduleToTitle);
}

const similar = async (context: SourceContext, id: string) => toSimilar(await get<YummyTitle[]>(context, `/anime/${encodeURIComponent(id)}/recommendations`));

/** `core`: the title alone, for a page to draw at once; titleExtras brings the similar ones after. */
export async function getById(context: SourceContext, id: string, part?: string): Promise<AnimeTitle> {
  const title = get<YummyTitle | null>(context, `/anime/${encodeURIComponent(id)}`).then((entry) => {
    if (!entry) throw new Error("YummyAnime could not load this title");
    return toTitle(entry);
  });
  if (part === "core") return { ...(await title), extrasPending: true };
  const [loaded, similarAnime] = await Promise.all([title, similar(context, id).catch(() => [])]);
  return { ...loaded, similarAnime };
}

export async function titleExtras(context: SourceContext, id: string): Promise<TitleExtras> {
  return { similarAnime: await similar(context, id) };
}

export async function filterCatalog(context: SourceContext): Promise<SearchFilterCatalog> {
  const { genres } = await get<{ genres?: Array<{ href?: string | null; title?: string | null }> }>(context, "/anime/genres");
  const byId = new Map<string, SearchFilterOption>();
  for (const genre of genres ?? []) {
    const id = text(genre.href);
    if (id && !byId.has(id)) byId.set(id, { id, title: text(genre.title) ?? id });
  }
  return {
    sortOptions: ["relevance", ...SORTS].map(option),
    filters: [
      { id: "type", title: "Type", type: "multi", options: TYPES.map(option) },
      { id: "status", title: "Status", type: "multi", options: STATUSES.map(option) },
      { id: "genres", title: "Genres", type: "tristate", options: [...byId.values()] },
      { id: "year", title: "Year", type: "range", min: 1940, max: new Date().getFullYear() + 1 },
    ],
  };
}
