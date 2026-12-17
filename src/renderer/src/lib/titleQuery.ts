import { queryOptions, type QueryClient } from "@tanstack/react-query";
import { hibiki } from "./hibiki";
import { findListedTitle } from "./listedTitles";

const TITLE_FRESH_MS = 6 * 60 * 60 * 1000;
export const EPISODES_FRESH_MS = 10 * 60 * 1000;

export function titleQueryOptions(queryClient: QueryClient, sourceId: string, animeId: string) {
  const listed = () => findListedTitle(
    queryClient.getQueryCache().getAll().map((entry) => entry.state.data),
    sourceId,
    animeId,
  );
  return queryOptions({
    queryKey: ["anime", sourceId, animeId],
    queryFn: async () => {
      const anime = await hibiki.sources.getById(sourceId, animeId, { extras: false });
      const poster = anime.posterUrl ? null : listed()?.posterUrl;
      return poster ? { ...anime, posterUrl: poster } : anime;
    },
    staleTime: TITLE_FRESH_MS,
    gcTime: TITLE_FRESH_MS,
    // A title from a list is enough for the heading and poster while the full record is fetched.
    placeholderData: listed,
  });
}
