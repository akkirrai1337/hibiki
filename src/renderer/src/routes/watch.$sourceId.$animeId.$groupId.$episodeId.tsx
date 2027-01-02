import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { warmPlaybackOrigins } from "@/lib/preconnect";
import { isMobile } from "@/lib/mobile";
import { createFileRoute } from "@tanstack/react-router";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useTranslation } from "react-i18next";
import { ArrowLeft, TriangleAlert } from "lucide-react";
import { isGenericDubTitle } from "@/lib/dubTitle";
import { hibiki } from "@/lib/hibiki";
import { log } from "@/lib/log";
import { usePlayerSelectionStore } from "@/stores/playerSelectionStore";
import { MissingDownloadToast } from "@/features/player/overlays";
import { VideoPlayer } from "@/features/player/VideoPlayer";
import { CloudflareCheckButton } from "@/components/CloudflareCheck";
import { animeTitle } from "@/components/AnimeCard";
import { useEpisodeNavigation } from "@/features/watch/useEpisodeNavigation";
import { useNextEpisodeWarmup } from "@/features/watch/useNextEpisodeWarmup";
import { useProgressAndPresence } from "@/features/watch/useProgressAndPresence";
import { useStreakToast } from "@/features/watch/useStreakToast";
import { useWatchEpisodeData } from "@/features/watch/useWatchEpisodeData";
import { useWatchLink } from "@/features/watch/useWatchLink";
import { resumePositionOptions } from "@shared/resumePositions";
import { clock } from "@/features/watch/clock";

const MISSING_DOWNLOAD_TOAST_MS = 6000;

export const Route = createFileRoute("/watch/$sourceId/$animeId/$groupId/$episodeId")({
  component: WatchRoute,
});

/**
 * Opening a different episode or dub is a fresh visit to the player, not a re-render of the one
 * already open.
 *
 * Arriving from the title page is a route change, so this page mounts clean. Switching dub from
 * inside the player only changes the route's params, so the same instance stayed mounted and had
 * to unwind itself: a request counter, a resolve in flight, a preference gate and several refs all
 * had to agree, in effect order, about which episode they now belonged to. When they disagreed the
 * player waited forever - visible only as a spinner, and only when switching from inside, never
 * when coming from the title page.
 *
 * Keying on the episode makes the two paths the same thing. React unmounts and remounts, so every
 * piece of that state starts where it starts on a first visit, and the ordering it depended on
 * stops existing rather than being reasoned about.
 */
function WatchRoute() {
  const { groupId, episodeId } = Route.useParams();
  // Above the key on purpose: leaving the player should stop announcing an episode, but moving to
  // the next one should not blink the presence off and straight back on. This unmounts only when
  // the route itself is left.
  useEffect(() => () => {
    hibiki.discord.clearPresence();
    // Fullscreen belongs to a wrapper that outlives the player (so it survives a switch of episode),
    // which means it no longer ends with the player on its own when the route is left.
    if (document.fullscreenElement) void document.exitFullscreen().catch(() => {});
  }, []);
  return <WatchPage key={`${groupId}/${episodeId}`} />;
}

function WatchPage() {
  const { t } = useTranslation();
  const { sourceId, animeId, groupId, episodeId } = Route.useParams();
  // Every episode's saved progress, for the player's episode list - the same query the title page
  // keeps, refreshed by the invalidation below as this episode's progress is saved.
  const allProgressQuery = useQuery({ queryKey: ["progress-all", sourceId, animeId], queryFn: () => hibiki.progress.listForAnime(sourceId, animeId) });
  const episodeProgress = useMemo(() => new Map((allProgressQuery.data ?? []).map((p) => [p.episodeId, p])), [allProgressQuery.data]);
  useEffect(() => {
    // Connections to last time's stream and player hosts open while this episode's links are
    // still being found, rather than after (lib/preconnect.ts).
    warmPlaybackOrigins(sourceId);
    // Nearly every stream is HLS: its engine loads while the links are still being found.
    void import("hls.js");
    log.info("player", `episode opened: ${sourceId}/${animeId} group=${groupId} episode=${episodeId}`);
    return () => log.info("player", `episode left: ${sourceId}/${animeId} episode=${episodeId}`);
  }, [sourceId, animeId, groupId, episodeId]);
  const queryClient = useQueryClient();
  // Starting playback only needs the route ids. Fetch the full groups payload when the user
  // opens the dub or episode picker, not on every player entry.
  const [groupsRequested, setGroupsRequested] = useState(false);
  const requestGroups = useCallback(() => setGroupsRequested(true), []);

  const streakToast = useStreakToast();

  // The detail page's episode chips / continue button read cached progress queries that would
  // otherwise sit stale (staleTime: 60s) until well after the user has already navigated back.
  useEffect(() => () => {
    queryClient.invalidateQueries({ queryKey: ["progress-all", sourceId, animeId] });
    queryClient.invalidateQueries({ queryKey: ["progress", sourceId, animeId, episodeId] });
  }, [queryClient, sourceId, animeId, episodeId]);

  const { downloadedQuery, downloadMissing, progressQuery, animeQuery, groupsQuery, playerGroups, group, groupLoading, episode, prevEpisode, nextEpisode, episodeNumber, fetchEpisodeSkipTimes } = useWatchEpisodeData({
    sourceId, animeId, groupId, episodeId, groupsRequested,
  });
  const launch = useRef<{ positionMs: number; basis: string | null } | null>(null);
  const [pickedPosition, setPickedPosition] = useState<number | null>(null);
  const saved = progressQuery.data;
  const options = launch.current ? [] : resumePositionOptions(saved?.resumeState);
  const choosingPosition = options.length > 1 && pickedPosition === null;
  if (!launch.current && !progressQuery.isPending && !choosingPosition) {
    const fallback = saved && (saved.durationMs <= 0 || saved.positionMs < saved.durationMs) ? saved.positionMs : 0;
    launch.current = { positionMs: pickedPosition ?? fallback, basis: saved?.resumeState ?? null };
  }
  const [missingToast, setMissingToast] = useState(false);
  useEffect(() => {
    if (!downloadMissing) return;
    setMissingToast(true);
    const timer = setTimeout(() => setMissingToast(false), MISSING_DOWNLOAD_TOAST_MS);
    return () => clearTimeout(timer);
  }, [downloadMissing]);
  const { selection, linksQuery, linkCheckText, link, failure, playingLocal, onLinkReady, selectLinkManually, rememberAudioTrack, handlePlaybackFailure, playerSwitchToast } = useWatchLink({
    sourceId, animeId, groupId, episodeId, downloadedQuery, progressQuery,
  });
  const { goToEpisode, selectDub, dubNotice, goBack, onPrevEpisode, onNextEpisode, checkingNextDownload } = useEpisodeNavigation({
    sourceId, animeId, groupId, playerGroups, episodeNumber, prevEpisode, nextEpisode, downloadedQuery, playingLocal,
  });
  const anime = animeQuery.data;
  const title = anime ? animeTitle(anime) : "";
  const episodeLabel = episode ? (episode.title || t("detail.episodeFallback", { number: episode.number })) : "";
  // A link's own `translation` (see runtime.ts's resolveEmbedLinks carrying it over from the
  // source EMBED link) is the actual dub playing right now, more precise than the playback
  // group's title where a source's groups don't map 1:1 to dub studios. The group's title is a
  // structural placeholder ("Episodes") rather than a dub name at all for a source with no real
  // per-dub grouping - that's not something to show as the dub anywhere, Discord's Rich Presence
  // included (see hibiki.discord.updatePresence below).
  const dubName = link?.translation || (group && !isGenericDubTitle(group.title) ? group.title : null);

  const { onProgress, onPlayStateChange, onCaptureThumbnail } = useProgressAndPresence({
    sourceId, animeId, groupId, episodeId, episodeNumber, link, title, dubName, posterUrl: anime?.posterUrl, resumeBasis: launch.current?.basis,
  });

  const warmNextEpisode = useNextEpisodeWarmup({ sourceId, animeId, groupId, nextEpisode, offline: playingLocal });
  const onPlaybackProgress = useCallback((positionMs: number, durationMs: number, playing: boolean) => {
    onProgress(positionMs, durationMs, playing);
    warmNextEpisode(positionMs, durationMs);
  }, [onProgress, warmNextEpisode]);

  // Whether VideoPlayer is about to mount below and draw its own back/title bar - while it isn't
  // (still waiting on linksQuery's very first answer, or that answer was an error/empty result),
  // none of that chrome exists yet, and the screen used to be nothing but a bare spinner on black:
  // no way back except knowing a keyboard shortcut, no sense of what was even being loaded.
  // Mounted from the start, while the links are still being asked for too: its settings (the dub, the
  // speed, ...) are reachable the whole time, and the player rows fill in the moment the links arrive.
  // The same moment the route showed its own bare spinner for.
  const videoPlayerMounted = !choosingPosition && !!(link || linksQuery.isPending || (linksQuery.data && linksQuery.data.length > 0));

  return (
    <div className="relative h-full w-full bg-black">
      {!videoPlayerMounted && (
        // Laid out exactly like VideoPlayer's own top bar (same padding, the phone's cutout insets
        // included), which takes its place once a link arrives - otherwise the back button and the
        // title visibly jumped sideways and up at that moment.
        <div
          className="absolute inset-x-0 top-0 z-10 flex items-center gap-4 bg-linear-to-b from-black/80 to-transparent px-6 pb-10 pt-5 mobile:pt-3"
          style={isMobile ? { paddingLeft: "max(1.25rem, var(--safe-left))", paddingRight: "max(1.25rem, var(--safe-right))" } : undefined}
        >
          <button onClick={goBack} className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-white/10 text-white transition-colors hover:bg-white/20">
            <ArrowLeft className="h-[18px] w-[18px]" strokeWidth={2} />
          </button>
          <div className="min-w-0">
            <p className="select-text truncate text-base font-bold text-white">{title}</p>
            {episodeLabel && <p className="select-text truncate text-xs text-zinc-300">{episodeLabel}</p>}
          </div>
        </div>
      )}
      {/* Gated on `!link` too, not just the query's own state - once a downloaded copy makes `link`
          available, whatever linksQuery is doing (still loading, or failed because there's no
          network to resolve a live link with) no longer matters, since it isn't what's playing. */}
      {choosingPosition && <section aria-labelledby="resume-position-title" className="flex h-full flex-col items-center justify-center gap-3 px-8 text-center text-white">
        <h1 id="resume-position-title" className="text-lg font-semibold">{t("watch.resumePositionTitle")}</h1>
        <p className="max-w-md text-sm text-zinc-300">{t("watch.resumePositionHint")}</p>
        <div className="flex flex-wrap justify-center gap-2">
          {options.map((positionMs) => <button type="button" key={positionMs} onClick={() => setPickedPosition(positionMs)} className="rounded-lg bg-white/10 px-4 py-2 text-sm font-semibold tabular-nums hover:bg-white/20">
            {t("watch.resumeAt", { time: clock(positionMs) })}
          </button>)}
        </div>
      </section>}
      {!choosingPosition && !link && linksQuery.isError && (
        <div className="flex h-full flex-col items-center justify-center gap-3 px-8 text-center">
          <TriangleAlert className="h-8 w-8 text-rose-400" strokeWidth={2} />
          <p className="text-sm text-rose-300">
            {linkCheckText ?? t("watch.linkError", { message: (linksQuery.error as Error).message })}
          </p>
          <div className="mt-2 flex flex-wrap items-center justify-center gap-2">
            <CloudflareCheckButton error={linksQuery.error} className="rounded-lg bg-white px-4 py-2 text-sm font-semibold text-black hover:bg-white/90" />
            <button onClick={goBack} className="rounded-lg bg-white/10 px-4 py-2 text-sm font-medium text-white hover:bg-white/20">{t("detail.back")}</button>
          </div>
        </div>
      )}
      {/* The request itself succeeded, it just came back empty - nothing above (isError) or below
          (VideoPlayer's own `!link` spinner) ever catches this, so without it this episode spun
          forever with no way out but the back button in the corner. */}
      {!choosingPosition && !link && linksQuery.isSuccess && linksQuery.data.length === 0 && downloadedQuery.isSuccess && !downloadedQuery.data && (
        <div className="flex h-full flex-col items-center justify-center gap-3 px-8 text-center">
          <TriangleAlert className="h-8 w-8 text-rose-400" strokeWidth={2} />
          <p className="text-sm text-rose-300">{t("watch.noLinks")}</p>
          <button onClick={goBack} className="mt-2 rounded-lg bg-white/10 px-4 py-2 text-sm font-medium text-white hover:bg-white/20">{t("detail.back")}</button>
        </div>
      )}
      {/* Mounted as soon as there is *something* to choose between, not only once a link has been
          settled on. While the starting pick is still resolving a remembered EMBED pick there is
          no `link` yet, and the player shows its own spinner over the normal chrome (see
          VideoPlayer's optional `link` prop) - which is the difference between "wait a moment" and
          "you are locked out": picking a player that resolves slowly, or never, used to leave a
          bare full-screen spinner with no settings menu to pick a different one from. Excludes the
          empty-and-done case above, which owns the screen instead of a player with nothing to play. */}
      {videoPlayerMounted && (
        <VideoPlayer
          link={link}
          availableLinks={selection.links}
          offlinePlayback={playingLocal}
          pickedByHand={selection.linkOwner === "hand"}
          dubOptions={playerGroups}
          selectedDubId={groupId}
          onSelectDub={(id) => void selectDub(id)}
          sourceSwitching={selection.switching}
          unplayable={!!failure && !selection.switching}
          unplayableReason={failure?.reason}
          onRetryUnplayable={selection.retry}
          onSelectLink={selectLinkManually}
          preferredAudioTrack={usePlayerSelectionStore.getState().get(sourceId, animeId, groupId)?.audioTrack ?? null}
          onAudioTrackPicked={rememberAudioTrack}
          fetchSkipTimes={fetchEpisodeSkipTimes}
          onPlaybackFailure={handlePlaybackFailure}
          onRefreshStream={selection.refreshStream}
          startPositionMs={launch.current?.positionMs}
          onProgress={onPlaybackProgress}
          onPlayStateChange={onPlayStateChange}
          onLinkReady={onLinkReady}
          onCaptureThumbnail={onCaptureThumbnail}
          title={title}
          episodeLabel={episodeLabel}
          onBack={goBack}
          onPrevEpisode={onPrevEpisode}
          onNextEpisode={onNextEpisode}
          onOpenEpisodes={requestGroups}
          episodesLoading={groupsRequested && (groupsQuery.isFetching && !groupsQuery.data || groupLoading)}
          nextEpisodeResolved={groupsRequested && !groupsQuery.isFetching && !groupLoading && !checkingNextDownload}
          episodes={group?.episodes}
          currentEpisodeId={episodeId}
          onSelectEpisode={goToEpisode}
          episodeProgress={episodeProgress}
          streakToast={streakToast}
          playerSwitchToast={missingToast ? null : playerSwitchToast}
        />
      )}
      {/* Out here, not in the player: with no network there may be no player to show it. */}
      <MissingDownloadToast visible={missingToast} />
      {dubNotice && <div role="status" className="pointer-events-none absolute inset-x-4 top-[16%] z-50 mx-auto w-fit rounded-xl bg-black/80 px-4 py-2 text-center text-sm text-white">
        {t(dubNotice.reason === "missing" ? "watch.dubEpisodeMissing" : "watch.dubLoadFailed", { dub: dubNotice.title, episode: episodeNumber })}
      </div>}
    </div>
  );
}
