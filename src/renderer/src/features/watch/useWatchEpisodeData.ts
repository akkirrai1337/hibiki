// What the player page loads about the episode besides its links: a downloaded copy, the saved
// progress (where to resume), the title, its groups (lazily) and the episode's place among them.
import { useMemo, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import type { PlaybackGroup } from "@shared/types";
import { fetchSkipTimes } from "@/lib/skipTimes";
import { usePendingGroup, usePlaybackGroups } from "@/lib/playbackGroups";
import { hibiki } from "@/lib/hibiki";
import { invalidateDownloads } from "@/lib/downloadQueries";
import { log } from "@/lib/log";

export function useWatchEpisodeData({ sourceId, animeId, groupId, episodeId, groupsRequested }: {
  sourceId: string;
  animeId: string;
  groupId: string;
  episodeId: string;
  groupsRequested: boolean;
}) {
  const queryClient = useQueryClient();
  // A downloaded copy always wins over resolving a live link - there's no network dependency to
  // fail while offline, no ads/embed page, and no reason to re-download bandwidth you already
  // spent once. `staleTime: Infinity` since a file that's already on disk doesn't need re-checking
  // mid-episode any more than the queries above do. `gcTime: 0` so that it is read anew each time the
  // player opens: the episode may have been downloaded or deleted since the last visit.
  const [downloadMissing, setDownloadMissing] = useState(false);
  const downloadedQuery = useQuery({
    queryKey: ["downloadedEpisode", sourceId, animeId, episodeId],
    queryFn: async () => {
      const file = await hibiki.downloads.getForEpisode(sourceId, animeId, episodeId);
      if (!file?.missing) return file;
      // Its file is gone from the disk: the episode plays online, and stops counting as downloaded.
      log.warn("player", `downloaded file is missing, playing online: ${file.filePath}`);
      setDownloadMissing(true);
      await hibiki.downloads.remove(sourceId, animeId, episodeId).catch((error) => log.error("player", "missing download not taken off the list:", error));
      invalidateDownloads(queryClient);
      return null;
    },
    staleTime: Infinity,
    gcTime: 0,
  });

  // Only ever read once, for the initial resume-seek (VideoPlayer's `startPositionMs`) and the
  // starting pick - a background refetch pulling back the position *we ourselves* just saved would
  // otherwise change that number and, through the source-setup effect, reset the player mid-episode.
  const progressQuery = useQuery({
    queryKey: ["progress", sourceId, animeId, episodeId],
    queryFn: () => hibiki.progress.get(sourceId, animeId, episodeId),
    staleTime: Infinity,
    refetchOnWindowFocus: false,
  });

  // Reused from the title-detail page's own queries (same queryKeys) so these are normally cache
  // hits, not extra network calls. Same staleTime/refetchOnWindowFocus reasoning as linksQuery -
  // this feeds prevEpisode/nextEpisode below, and those flow into onPrevEpisode/onNextEpisode
  // props that VideoPlayer's own effects key off, so a background refetch here is just as capable
  // of resetting the player mid-episode as one on linksQuery/progressQuery was.
  const animeQuery = useQuery({ queryKey: ["anime", sourceId, animeId], queryFn: () => hibiki.sources.getById(sourceId, animeId), staleTime: Infinity, refetchOnWindowFocus: false });
  const groupsQuery = usePlaybackGroups(sourceId, animeId, Infinity, groupsRequested);
  // The detail screen normally populated this cache immediately before navigation. Read it while
  // the picker stays lazy, so title/episode text and prev/next paint without another source call.
  const cachedGroups = queryClient.getQueryData<PlaybackGroup[]>(["playbackGroups", sourceId, animeId]);
  const playerGroups = groupsQuery.data ?? cachedGroups;
  const group = usePendingGroup(sourceId, animeId, playerGroups?.find((g) => g.id === groupId), Infinity).group;
  const episodeIndex = group?.episodes.findIndex((e) => e.id === episodeId) ?? -1;
  const episode = episodeIndex >= 0 ? group!.episodes[episodeIndex] : undefined;
  const prevEpisode = episodeIndex > 0 ? group!.episodes[episodeIndex - 1] : undefined;
  const nextEpisode = episodeIndex >= 0 && episodeIndex < (group?.episodes.length ?? 0) - 1 ? group!.episodes[episodeIndex + 1] : undefined;
  // The episode list is only loaded here on demand, so a player opened straight from "Continue
  // watching" takes the number its saved progress has.
  const episodeNumber = episode?.number ?? progressQuery.data?.episodeNumber ?? 0;
  const fetchEpisodeSkipTimes = useMemo(
    // AniSkip knows episodes by number: this source's own numbering of this one.
    () => (episodeNumber > 0 ? (durationMs: number) => fetchSkipTimes(sourceId, animeId, episodeNumber, durationMs) : undefined),
    [sourceId, animeId, episodeNumber],
  );

  return { downloadedQuery, downloadMissing, progressQuery, animeQuery, groupsQuery, playerGroups, group, episode, prevEpisode, nextEpisode, episodeNumber, fetchEpisodeSkipTimes };
}
