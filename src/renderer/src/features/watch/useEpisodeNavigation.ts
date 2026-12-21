// Moving within the player: the previous / next episode (kept offline while a downloaded copy
// plays), any episode from the list, another dub, and back out.
import { useCallback, useMemo } from "react";
import { useNavigate, useRouter } from "@tanstack/react-router";
import { useQuery, type UseQueryResult } from "@tanstack/react-query";
import type { DownloadedEpisodeFile, Episode, PlaybackGroup } from "@shared/types";
import { hibiki } from "@/lib/hibiki";
import { log } from "@/lib/log";

export function useEpisodeNavigation({ sourceId, animeId, groupId, playerGroups, episodeNumber, prevEpisode, nextEpisode, downloadedQuery }: {
  sourceId: string;
  animeId: string;
  groupId: string;
  playerGroups: PlaybackGroup[] | undefined;
  episodeNumber: number;
  prevEpisode: Episode | undefined;
  nextEpisode: Episode | undefined;
  downloadedQuery: UseQueryResult<DownloadedEpisodeFile | null>;
}) {
  const navigate = useNavigate();
  const router = useRouter();
  // Only checked at all while the *current* episode is itself a downloaded copy - if this episode
  // came from a live link, prev/next should behave exactly as they always have (no reason to
  // second-guess a source that's clearly reachable). Playing from a downloaded copy usually means
  // deliberately watching offline, so silently falling through to a live fetch for whichever
  // neighboring episode isn't downloaded too would just be a needless network attempt at best and
  // a dead-end error screen at worst - see localFileLink above for the matching player-side half
  // of downloaded playback.
  const neighborsDownloadedQuery = useQuery({
    queryKey: ["downloadedNeighbors", sourceId, animeId, prevEpisode?.id, nextEpisode?.id],
    queryFn: () =>
      Promise.all([
        prevEpisode ? hibiki.downloads.getForEpisode(sourceId, animeId, prevEpisode.id) : null,
        nextEpisode ? hibiki.downloads.getForEpisode(sourceId, animeId, nextEpisode.id) : null,
      ]).then((files) => files.map((file) => (file?.missing ? null : file))),
    enabled: !!downloadedQuery.data && (!!prevEpisode || !!nextEpisode),
  });
  const [prevDownloaded, nextDownloaded] = neighborsDownloadedQuery.data ?? [null, null];

  // `replace`, not a push: moving between episodes is staying in the player, not travelling
  // somewhere new. Pushing meant an evening of five episodes left five entries behind it, so
  // leaving the player walked back through every one of them instead of returning to the page the
  // player was opened from. Same reasoning for the dub switch below.
  const goToEpisode = useCallback(
    (targetEpisodeId: string) => {
      log.info("player", `switching to episode ${targetEpisodeId}`);
      return navigate({ to: "/watch/$sourceId/$animeId/$groupId/$episodeId", params: { sourceId, animeId, groupId, episodeId: targetEpisodeId }, replace: true });
    },
    [navigate, sourceId, animeId, groupId],
  );
  // Switching dub means switching PlaybackGroup, and groups number their episodes independently
  // (different ids, sometimes a different count) - match on episode *number* first so "episode 7"
  // stays episode 7.
  //
  // When that misses, the dub is behind the one being watched: it has not released this episode
  // yet. The nearest episode it does have at or below the current number is a near miss; its
  // *first* episode, which is where this used to land, is a teleport to the start of the show
  // dressed up as a dub switch - and that is what made switching dub on a just-released episode
  // look broken while every earlier episode worked. The positional fallback that used to sit
  // between the two was a guess either way: a group that lists specials or recaps has every
  // position shifted, so index 15 is not episode 16.
  const selectDub = useCallback(
    (targetGroupId: string) => {
      const target = playerGroups?.find((g) => g.id === targetGroupId);
      if (!target || target.episodes.length === 0) return;
      const nearestBelow = target.episodes
        .filter((e) => e.number <= episodeNumber)
        .sort((a, b) => b.number - a.number)[0];
      const targetEpisode = target.episodes.find((e) => e.number === episodeNumber) ?? nearestBelow ?? target.episodes[0];
      if (targetEpisode.number !== episodeNumber) {
        log.info("player", `${target.title} has no episode ${episodeNumber}, opening episode ${targetEpisode.number} instead`);
      }
      log.info("player", `switching dub to "${target.title}" (${targetGroupId}), episode ${targetEpisode.number}`);
      navigate({ to: "/watch/$sourceId/$animeId/$groupId/$episodeId", params: { sourceId, animeId, groupId: targetGroupId, episodeId: targetEpisode.id }, replace: true });
    },
    [navigate, playerGroups, sourceId, animeId, episodeNumber],
  );
  // A real history.back() (not a push to the detail route) so the titlebar's back/forward arrows
  // stay consistent with "Escape" - otherwise this would push a *new* detail-page entry, leaving
  // the actual previous page one back-click further away than pressing the titlebar's own arrow.
  const goBack = useCallback(() => router.history.back(), [router]);

  // Currently playing a downloaded copy, and this particular neighbor isn't one itself.
  const prevBlockedOffline = !!prevEpisode && !!downloadedQuery.data && !prevDownloaded;
  const nextBlockedOffline = !!nextEpisode && !!downloadedQuery.data && !nextDownloaded;
  const onPrevEpisode = useMemo(
    () => (prevEpisode && !prevBlockedOffline ? () => goToEpisode(prevEpisode.id) : undefined),
    [prevEpisode, goToEpisode, prevBlockedOffline],
  );
  const onNextEpisode = useMemo(
    () => (nextEpisode && !nextBlockedOffline ? () => goToEpisode(nextEpisode.id) : undefined),
    [nextEpisode, goToEpisode, nextBlockedOffline],
  );
  return { goToEpisode, selectDub, goBack, onPrevEpisode, onNextEpisode };
}
