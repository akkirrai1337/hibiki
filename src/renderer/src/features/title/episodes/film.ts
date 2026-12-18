import type { AnimeTitle, PlaybackGroup } from "@shared/types";

const FILM_TYPES = new Set(["movie", "film", "shortfilm", "short-movie", "short_movie"]);
/** Some sites keep films under a section of their own ("/films/drama/123-name.html"). */
const FILM_PATH = /(?:^|\/)(?:films?|movies?)\//i;
const FILM_NAME = /^(?:полнометражный фильм|фильм|фільм|movie|film|full movie)$/i;
const FINISHED = new Set(["released", "completed", "finished"]);

/**
 * A film, whose only "episode" is the film itself: the Watch button says it all. A film listed in several
 * parts is not one, nor is a show that has only its first episode out. APK sources give no type, so there
 * the site's address, the episode's own name or a finished title of one episode tell.
 */
export function isSingleFilm(anime: Pick<AnimeTitle, "type" | "status"> | undefined, animeId: string, groups: PlaybackGroup[]): boolean {
  if (!anime || groups.some((group) => group.pending || group.episodes.length > 1)) return false;
  const type = anime.type?.trim().toLowerCase();
  if (type) return FILM_TYPES.has(type);
  if (FILM_PATH.test(animeId)) return true;
  const only = groups.find((group) => group.episodes.length === 1)?.episodes[0];
  return !!only && (FILM_NAME.test(only.title?.trim() ?? "") || FINISHED.has(anime.status?.toLowerCase() ?? ""));
}
