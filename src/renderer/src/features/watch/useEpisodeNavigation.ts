// Moving within the player: the previous / next episode (kept offline while a downloaded copy
// plays), any episode from the list, another dub, and back out.
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useNavigate, useRouter } from "@tanstack/react-router";
import { useQuery, useQueryClient, type UseQueryResult } from "@tanstack/react-query";
import type { DownloadedEpisodeFile, Episode, PlaybackGroup } from "@shared/types";
import { hibiki } from "@/lib/hibiki";
import { log } from "@/lib/log";

export function useEpisodeNavigation({ sourceId, animeId, groupId, playerGroups, episodeNumber, prevEpisode, nextEpisode, downloadedQuery, playingLocal = !!downloadedQuery.data }: {
  sourceId: string;
  animeId: string;
  groupId: string;
  playerGroups: PlaybackGroup[] | undefined;
  episodeNumber: number;
  prevEpisode: Episode | undefined;
  nextEpisode: Episode | undefined;
  downloadedQuery: UseQueryResult<DownloadedEpisodeFile | null>;
  playingLocal?: boolean;
}) {
  const navigate = useNavigate();
  const router = useRouter();
  const queryClient = useQueryClient();
  const [dubNotice, setDubNotice] = useState<{ reason: "missing" | "failed"; title: string } | null>(null);
  const dubRequest = useRef(0);
  useEffect(() => () => { dubRequest.current++; }, []);
  useEffect(() => {
    if (!dubNotice) return;
    const timer = setTimeout(() => setDubNotice(null), 4500);
    return () => clearTimeout(timer);
  }, [dubNotice]);
  // Only checked at all while the *current* episode is itself a downloaded copy - if this episode
  // came from a live link, prev/next should behave exactly as they always have (no reason to
  // second-guess a source that's clearly reachable). Playing from a downloaded copy usually means
  // deliberately watching offline, so silently falling through to a live fetch for whichever
  // neighboring episode isn't downloaded too would just be a needless network attempt at best and
  // a dead-end error screen at worst - see localFileLink above for the matching player-side half
  // of downloaded playback.
  const neighborsDownloadedQuery = useQuery({
    queryKey: ["downloadedNeighbors", sourceId, animeId, prevEpisode?.id, nextEpisode?.id],
    networkMode: "always",
    queryFn: () =>
      Promise.all([
        prevEpisode ? hibiki.downloads.getForEpisode(sourceId, animeId, prevEpisode.id) : null,
        nextEpisode ? hibiki.downloads.getForEpisode(sourceId, animeId, nextEpisode.id) : null,
      ]).then((files) => files.map((file) => (file?.missing ? null : file))),
    enabled: playingLocal && (!!prevEpisode || !!nextEpisode),
  });
  const [prevDownloaded, nextDownloaded] = neighborsDownloadedQuery.data ?? [null, null];
  const checkingNextDownload = !!nextEpisode && playingLocal && neighborsDownloadedQuery.isPending;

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
  // Lazy groups may only have a name. Verify that the current episode exists before leaving.
  const selectDub = useCallback(
    async (targetGroupId: string) => {
      const request = ++dubRequest.current;
      setDubNotice(null);
      const target = playerGroups?.find((g) => g.id === targetGroupId);
      if (!target || targetGroupId === groupId) return;
      let episodes = target.episodes;
      if (target.pending && !episodes.some((episode) => episode.number === episodeNumber)) {
        try {
          episodes = await queryClient.fetchQuery({
            queryKey: ["groupEpisodes", sourceId, animeId, targetGroupId],
            queryFn: () => hibiki.sources.groupEpisodes(sourceId, animeId, targetGroupId),
          });
        } catch {
          if (request === dubRequest.current) setDubNotice({ reason: "failed", title: target.title });
          return;
        }
      }
      if (request !== dubRequest.current) return;
      const targetEpisode = episodes.find((episode) => episode.number === episodeNumber);
      if (!targetEpisode) {
        setDubNotice({ reason: "missing", title: target.title });
        return;
      }
      log.info("player", `switching dub to "${target.title}" (${targetGroupId}), episode ${targetEpisode.number}`);
      await navigate({ to: "/watch/$sourceId/$animeId/$groupId/$episodeId", params: { sourceId, animeId, groupId: targetGroupId, episodeId: targetEpisode.id }, replace: true });
    },
    [navigate, playerGroups, sourceId, animeId, groupId, episodeNumber, queryClient],
  );
  // A real history.back() (not a push to the detail route) so the titlebar's back/forward arrows
  // stay consistent with "Escape" - otherwise this would push a *new* detail-page entry, leaving
  // the actual previous page one back-click further away than pressing the titlebar's own arrow.
  const goBack = useCallback(() => {
    if (router.history.canGoBack()) router.history.back();
    else void navigate({ to: "/anime/$sourceId/$animeId", params: { sourceId, animeId }, replace: true });
  }, [router, navigate, sourceId, animeId]);

  // Currently playing a downloaded copy, and this particular neighbor isn't one itself.
  const prevBlockedOffline = !!prevEpisode && playingLocal && !prevDownloaded;
  const nextBlockedOffline = !!nextEpisode && playingLocal && !nextDownloaded;
  const onPrevEpisode = useMemo(
    () => (prevEpisode && !prevBlockedOffline ? () => goToEpisode(prevEpisode.id) : undefined),
    [prevEpisode, goToEpisode, prevBlockedOffline],
  );
  const onNextEpisode = useMemo(
    () => (nextEpisode && !nextBlockedOffline ? () => goToEpisode(nextEpisode.id) : undefined),
    [nextEpisode, goToEpisode, nextBlockedOffline],
  );
  return { goToEpisode, selectDub, dubNotice, goBack, onPrevEpisode, onNextEpisode, checkingNextDownload };
}
