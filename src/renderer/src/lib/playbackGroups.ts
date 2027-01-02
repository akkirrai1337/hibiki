import { useEffect } from "react";
import { queryOptions, useQuery, useQueryClient } from "@tanstack/react-query";
import { hibiki } from "@/lib/hibiki";
import type { Episode, PlaybackGroup } from "@shared/types";

export function playbackGroupsQueryOptions(sourceId: string, animeId: string, staleTime?: number) {
  return queryOptions({
    queryKey: ["playbackGroups", sourceId, animeId],
    queryFn: () => hibiki.sources.playbackGroups(sourceId, animeId),
    staleTime: staleTime ?? 0,
    gcTime: Math.min(30 * 60 * 1000, Math.max(5 * 60 * 1000, staleTime ?? 0)),
  });
}

/**
 * Paints an episode list from SQLite immediately when one is available, while the live source
 * request runs behind it and replaces the list as soon as it answers. The public query key stays
 * the same as before, so detail and watch screens still share one result.
 *
 * The cache is a placeholder, never a substitute for the request: a newly released episode has to
 * show up on the screen the user is looking at, not fifteen minutes later.
 */
export function usePlaybackGroups(sourceId: string, animeId: string, staleTime?: number, enabled = true) {
  const cached = useQuery({
    queryKey: ["cached-playbackGroups", sourceId, animeId],
    queryFn: () => hibiki.sources.cachedPlaybackGroups(sourceId, animeId),
    staleTime: Infinity,
    // A player can be opened straight from "Continue watching", without first mounting the
    // detail page. Reading SQLite is local and gives it the current episode plus its neighbors
    // immediately; `enabled` below still gates the expensive live source request.
    enabled: true,
  });

  return useQuery<PlaybackGroup[], Error, PlaybackGroup[], string[]>({
    ...playbackGroupsQueryOptions(sourceId, animeId, staleTime),
    placeholderData: () => cached.data?.groups ?? undefined,
    enabled,
  });
}

/**
 * A group listed `pending` (an APK source's season, listed alone) with its episodes, asked for once
 * something on screen shows it: the page's open season, the one being watched. They also go into the
 * shared groups query, so every screen reading it has them. Any other group comes back as it is.
 */
export function usePendingGroup(sourceId: string, animeId: string, group: PlaybackGroup | undefined, staleTime?: number) {
  const queryClient = useQueryClient();
  const groupId = group?.id;
  const pending = group?.pending === true;
  const query = useQuery<Episode[]>({
    queryKey: ["groupEpisodes", sourceId, animeId, groupId],
    queryFn: () => hibiki.sources.groupEpisodes(sourceId, animeId, groupId!),
    enabled: pending && groupId !== undefined,
    staleTime: staleTime ?? 0,
  });
  const episodes = query.data;
  useEffect(() => {
    if (!episodes || !pending || groupId === undefined) return;
    queryClient.setQueryData<PlaybackGroup[]>(["playbackGroups", sourceId, animeId], (groups) =>
      groups?.map((candidate) => (candidate.id === groupId ? { ...candidate, episodes, pending: false } : candidate)));
  }, [queryClient, sourceId, animeId, groupId, episodes, pending]);
  const filled = group && pending && episodes ? { ...group, episodes, pending: false } : group;
  // Still to come: nothing of it known yet, and the request for it under way.
  const loading = pending && !episodes && (group?.episodes.length ?? 0) === 0 && query.isFetching;
  const error = pending && !episodes && (group?.episodes.length ?? 0) === 0 ? query.error : null;
  return { group: filled, loading, error };
}
