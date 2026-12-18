import { useMemo } from "react";
import { useQuery } from "@tanstack/react-query";
import { mergeTitle } from "@shared/mergeTitle";
import type { AnimeTitle } from "@shared/types";
import { hibiki } from "@/lib/hibiki";

/**
 * The title with its gaps filled from what trackers and Kitsu already told the app. Read from the
 * device, never the network, so it also works offline and while saving data. `moment` changes when
 * there may be more to read: the title was loaded anew, the logo's lookup (which brings Kitsu's) ended.
 */
export function useFilledTitle(sourceId: string, animeId: string, anime: AnimeTitle | undefined, moment: string): AnimeTitle | undefined {
  const { data } = useQuery({
    queryKey: ["title-supplements", sourceId, animeId, moment],
    enabled: !!anime && !!hibiki.sources.titleSupplements,
    staleTime: 0,
    gcTime: 60_000,
    retry: false,
    networkMode: "always",
    queryFn: () => hibiki.sources.titleSupplements(sourceId, animeId),
    // What was read a moment ago stays up while it is read again - but never another title's.
    placeholderData: (previous, query) => (query?.queryKey[1] === sourceId && query.queryKey[2] === animeId ? previous : undefined),
  });
  return useMemo(() => (anime && data?.length ? mergeTitle(anime, data) : anime), [anime, data]);
}
