// The API's titles as the app's.
import type { AnimeStatus, AnimeTitle, AnimeType, PosterVariant, RelatedAnimeTitle, TitleRating } from "@shared/types";
import { link, SITE_URL, text } from "./api";

interface Alias { alias?: string | null; title?: string | null }
type Image = Partial<Record<"mega" | "huge" | "big" | "medium" | "fullsize" | "original" | "small", string | null>>;
interface Episodes { aired?: number | null; count?: number | null; next_date?: number | null; prev_date?: number | null }

export interface YummyTitle {
  anime_id: number;
  anime_url?: string | null;
  title?: string | null;
  title_en?: string | null;
  title_orig?: string | null;
  other_titles?: string[] | null;
  poster?: Image | null;
  type?: Alias | null;
  anime_status?: Alias | null;
  year?: number | null;
  description?: string | null;
  episodes?: Episodes | null;
  genres?: Alias[] | null;
  rating?: Record<string, number | null> | null;
  min_age?: { title?: string | null; title_long?: string | null } | null;
  random_screenshots?: Array<{ sizes?: { full?: string | null; small?: string | null } | null }> | null;
  viewing_order?: YummyTitle[] | null;
}

const distinct = <T>(list: Array<T | null>): T[] => [...new Set(list.filter((item): item is T => item !== null))];

// `mega` is the poster at 570px in AVIF, about 28 KB; `fullsize` is a 140 KB JPEG nothing here shows that large.
const POSTER_ORDER = ["mega", "huge", "big", "medium", "fullsize", "original", "small"] as const;
/** The widths the site serves them in (measured), for a card to take the smallest that is sharp on it. */
const POSTER_WIDTHS = { mega: 570, huge: 400, big: 250, medium: 184 } as const;

function posterOf(image: Image | null | undefined): string | null {
  for (const size of POSTER_ORDER) {
    const url = link(image?.[size]);
    if (url) return url;
  }
  return null;
}

function posterVariants(image: Image | null | undefined): PosterVariant[] {
  return Object.entries(POSTER_WIDTHS).flatMap(([size, width]) => {
    const url = link(image?.[size as keyof typeof POSTER_WIDTHS]);
    return url ? [{ url, width }] : [];
  });
}

const RATINGS: Array<[key: string, source: string]> = [
  ["myanimelist_rating", "MAL"],
  ["shikimori_rating", "Shiki"],
  ["kp_rating", "KP"],
  ["worldart_rating", "WA"],
  ["anidub_rating", "AniDub"],
];

/** The site's own rating first: cards show the first one. */
function ratingsOf(rating: YummyTitle["rating"]): TitleRating[] {
  if (!rating) return [];
  const out: TitleRating[] = [];
  if (rating.average && rating.average > 0) out.push({ source: "Yummy", value: rating.average, votes: rating.counters || null });
  for (const [key, source] of RATINGS) {
    const value = rating[key];
    if (value && value > 0) out.push({ source, value, votes: null });
  }
  return out;
}

const typeOf = (entry: YummyTitle) => text(entry.type?.alias) as AnimeType | null;
const statusOf = (entry: YummyTitle) => (text(entry.anime_status?.alias) ?? text(entry.anime_status?.title)) as AnimeStatus | null;
/** The site's dates are in seconds. */
const nextEpisodeAt = (episodes: Episodes | null | undefined) => (episodes?.next_date && episodes.next_date > 0 ? episodes.next_date * 1000 : null);

function toRelated(entry: YummyTitle): RelatedAnimeTitle | null {
  const title = text(entry.title);
  if (!title || entry.anime_id === undefined) return null;
  return { id: String(entry.anime_id), title, posterUrl: posterOf(entry.poster), type: typeOf(entry), year: entry.year ?? null, episodeCount: null, status: statusOf(entry) };
}

export function toTitle(entry: YummyTitle): AnimeTitle {
  const russianName = text(entry.title);
  const englishName = text(entry.title_en);
  const aired = entry.episodes?.aired ?? entry.episodes?.count ?? null;
  const franchise = (entry.viewing_order ?? []).map(toRelated).filter((related) => related !== null);
  return {
    id: String(entry.anime_id),
    sourceId: "",
    // The site addresses a title by its slug, the API by its number.
    pageUrl: entry.anime_url ? `${SITE_URL}/catalog/item/${entry.anime_url}` : null,
    russianName,
    englishName,
    originalName: text(entry.title_orig) ?? englishName ?? russianName ?? String(entry.anime_id),
    synonyms: distinct((entry.other_titles ?? []).map(text)),
    year: entry.year ?? null,
    type: typeOf(entry),
    episodeCount: entry.episodes?.count ?? aired,
    availableEpisodeCount: aired,
    posterUrl: posterOf(entry.poster),
    posterVariants: posterVariants(entry.poster),
    status: statusOf(entry),
    description: text(entry.description),
    nextEpisodeAt: nextEpisodeAt(entry.episodes),
    genres: distinct((entry.genres ?? []).map((genre) => text(genre.title))),
    ratings: ratingsOf(entry.rating),
    ageRating: text(entry.min_age?.title) ?? text(entry.min_age?.title_long),
    screenshots: distinct((entry.random_screenshots ?? []).map((shot) => link(shot.sizes?.full) ?? link(shot.sizes?.small))),
    franchiseAnime: franchise,
    relatedAnime: franchise,
  };
}

export function toSimilar(entries: YummyTitle[] | null | undefined): RelatedAnimeTitle[] {
  return (entries ?? []).map((entry) => {
    const title = toTitle(entry);
    return { id: title.id, title: title.russianName ?? title.originalName ?? title.id, posterUrl: title.posterUrl, type: title.type, year: title.year, episodeCount: title.episodeCount, status: title.status };
  });
}

/** A row of the airing schedule: just the name, the poster and what has aired. */
export function scheduleToTitle(item: YummyTitle): AnimeTitle {
  const aired = item.episodes?.aired || null;
  const next = nextEpisodeAt(item.episodes);
  const name = text(item.title) ?? String(item.anime_id);
  return {
    id: String(item.anime_id),
    sourceId: "",
    russianName: name,
    originalName: name,
    type: "TV" as AnimeType,
    episodeCount: aired ?? (item.episodes?.count || null),
    availableEpisodeCount: aired,
    posterUrl: posterOf(item.poster),
    posterVariants: posterVariants(item.poster),
    status: (aired === null && next !== null ? "announcement" : "ongoing") as AnimeStatus,
    nextEpisodeAt: next,
  };
}
