// Which link plays: a downloaded copy, else the player selection's pick (features/player/playerSelection.ts),
// plus remembering hand picks, the fallback on a failure and the passing notices about it.
import { useCallback, useEffect, useRef, useState } from "react";
import { useQuery, type UseQueryResult } from "@tanstack/react-query";
import type { DownloadedEpisodeFile, PlayerLink, WatchProgress } from "@shared/types";
import { qualityVariant } from "@/lib/playerLinks";
import { log } from "@/lib/log";
import { rememberPlaybackOrigins } from "@/lib/preconnect";
import { usePlayerSelectionStore } from "@/stores/playerSelectionStore";
import { usePlayerSelection } from "@/features/player/usePlayerSelection";
import { useCloudflareText } from "@/components/CloudflareCheck";
import { openLocalFile } from "./localFileLink";

// Longer than the streak toast's hold - this one carries two link labels worth of actual reading,
// not just a number ticking up.
const PLAYER_SWITCH_TOAST_HOLD_MS = 4500;

export function useWatchLink({ sourceId, animeId, groupId, episodeId, downloadedQuery, progressQuery }: {
  sourceId: string;
  animeId: string;
  groupId: string;
  episodeId: string;
  downloadedQuery: UseQueryResult<DownloadedEpisodeFile | null>;
  progressQuery: UseQueryResult<WatchProgress | null>;
}) {
  // A manual pick, a fallback, a refresh, the saved pick: all of it is features/player/playerSelection.ts.

  // The saved per-title/dub pick wins over this episode's own watch_progress row: both describe a
  // deliberate choice, but the stored one is by definition the most recent. Read when the starting
  // pick is made - subscribing to the store would re-run things on every pick.
  const readPreference = useCallback(() => {
    const remembered = usePlayerSelectionStore.getState().get(sourceId, animeId, groupId);
    return {
      translation: remembered?.translation ?? progressQuery.data?.translation,
      playerName: remembered?.playerName ?? progressQuery.data?.playerName,
      variant: remembered?.variant,
      audioTrack: remembered?.audioTrack,
    };
  }, [sourceId, animeId, groupId, progressQuery.data]);
  const selection = usePlayerSelection({
    sourceId,
    animeId,
    groupId,
    episodeId,
    // A downloaded copy wins over any link; the saved progress says which player to start on.
    autoReady: downloadedQuery.isSuccess && !downloadedQuery.data && progressQuery.isFetched,
    preference: readPreference,
  });
  const linksQuery = selection.listQuery;
  const linkCheckText = useCloudflareText(linksQuery.error);

  // A DASH stream's engine is big (~0.3 s to load the first time, phone log): fetched as soon as the
  // link list shows one, while the pick is still being settled.
  useEffect(() => {
    if (selection.links?.some((item) => item.type === "DIRECT_DASH")) void import("dashjs");
  }, [selection.links]);

  // Only the *explicit* picks (the in-player settings menu) get remembered - the starting pick and
  // the fallbacks would just turn a one-off into a sticky preference.
  const rememberSelection = usePlayerSelectionStore((s) => s.remember);
  const [onlineRequested, setOnlineRequested] = useState(false);
  const rememberAfterReady = useRef(false);
  const selectLinkManually = useCallback((selected: PlayerLink) => {
    log.info("player", `picked by hand: ${selected.translation ?? "?"}/${selected.playerName ?? "?"} ${selected.quality ?? "?"}`);
    setOnlineRequested(true);
    rememberAfterReady.current = true;
    selection.pickByHand(selected);
  }, [selection.pickByHand]);
  const onLinkReady = useCallback((selected: PlayerLink) => {
    if (!rememberAfterReady.current || selection.switching || selection.link !== selected || selection.linkOwner !== "hand" || selection.failure) return;
    rememberAfterReady.current = false;
    // What a pick says about the sound goes with it: a source that lists sub and dub as qualities
    // of one server ("HD-1 - Dub - 1080p") would otherwise start the next episode on its first one.
    const previous = usePlayerSelectionStore.getState().get(sourceId, animeId, groupId);
    rememberSelection(sourceId, animeId, groupId, {
      playerName: selected.playerName ?? null,
      translation: selected.translation ?? null,
      variant: qualityVariant(selected.quality, selected.playerName),
      // A stream with its own audio tracks keeps the one picked inside it (rememberAudioTrack).
      audioTrack: selected.audioTrack ?? previous?.audioTrack ?? null,
    });
  }, [rememberSelection, selection.switching, selection.link, selection.linkOwner, selection.failure, sourceId, animeId, groupId]);

  // An audio track picked inside an HLS stream (several dubs in one playlist): kept for the title's
  // next episodes, which start on it when their stream has it.
  const rememberAudioTrack = useCallback((audioTrack: string) => {
    const previous = usePlayerSelectionStore.getState().get(sourceId, animeId, groupId);
    rememberSelection(sourceId, animeId, groupId, { ...previous, audioTrack });
  }, [rememberSelection, sourceId, animeId, groupId]);

  const { onPlaybackFailure: selectionPlaybackFailure, switchToast: playerSwitchToast, clearSwitchToast } = selection;
  const playingLocal = !!downloadedQuery.data && !(onlineRequested && selection.link && selection.linkOwner !== "auto");
  const handlePlaybackFailure = useCallback((failed: PlayerLink, reason: string): boolean => {
    // A downloaded copy has nowhere else to go.
    if (playingLocal) return false;
    return selectionPlaybackFailure(failed, reason);
  }, [playingLocal, selectionPlaybackFailure]);
  useEffect(() => {
    if (!playerSwitchToast) return;
    const timer = setTimeout(clearSwitchToast, PLAYER_SWITCH_TOAST_HOLD_MS);
    return () => clearTimeout(timer);
  }, [playerSwitchToast, clearSwitchToast]);

  // A downloaded copy is looked through for its pieces first (localSegments.ts). Keyed by when its row
  // was read too: the same path may hold another download by the next visit.
  const localLinkQuery = useQuery({
    queryKey: ["localEpisodeLink", downloadedQuery.data?.filePath, downloadedQuery.dataUpdatedAt],
    networkMode: "always",
    queryFn: () => openLocalFile(downloadedQuery.data!),
    enabled: !!downloadedQuery.data,
    staleTime: Infinity,
    gcTime: 0,
    refetchOnWindowFocus: false,
  });

  // Both are kept by whoever made them, not recomputed inline - pickDefaultLink() builds a fresh array/object every call,
  // so without this `link` (and the onPrevEpisode/onNextEpisode callbacks below) got a new
  // identity on *every* WatchPage render regardless of whether the underlying data actually
  // changed, which - through VideoPlayer's effects keying off them - reset/reloaded the player on
  // basically any unrelated re-render, not just background refetches (see the queries above).
  const link = progressQuery.isPending ? undefined : playingLocal ? localLinkQuery.data : selection.link;
  // Why this link: the engine's own trace (VideoPlayer) says what it is, not where it came from.
  useEffect(() => {
    if (!link) return;
    const origin = playingLocal ? "downloaded copy" : `${selection.linkOwner ?? "?"} pick`;
    log.info("player", `playing the ${origin}: ${link.type} ${link.translation ?? "?"}/${link.playerName ?? "?"} ${link.quality ?? "?"}, subtitles=${link.subtitles?.length ?? 0}`);
    // Where this source's playback goes, for warming next time (lib/preconnect.ts).
    if (!playingLocal) rememberPlaybackOrigins(sourceId, [link.url, link.headers?.Referer ?? link.headers?.referer]);
    // Only on a new link; where it came from is read at that moment.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [link]);
  // With a stream already playing the message is a passing notice, not a state to stay in.
  const { failure, dismissFailure } = selection;
  useEffect(() => {
    if (!failure || !link) return;
    const timer = setTimeout(dismissFailure, 4000);
    return () => clearTimeout(timer);
  }, [failure, link, dismissFailure]);
  return { selection, linksQuery, linkCheckText, link, failure, playingLocal, onLinkReady, selectLinkManually, rememberAudioTrack, handlePlaybackFailure, playerSwitchToast };
}
