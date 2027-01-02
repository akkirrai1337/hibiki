import { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import type { PlayerLink } from "@shared/types";
import { pickPlaybackFallback, type PlaybackPreference } from "@/lib/playerLinks";
import { log } from "@/lib/log";
import { createEpisodePick, forgetPreparedPick, preparedEpisodePick } from "./episodePick";
import { menuLinks, renewStream, runPick, type SelectionMachine } from "./playerSelection";

// A stream refused this soon after being handed out is broken, not expired: renewing it would hand
// out the same thing, the fallback deals with it better.
const BROKEN_WITHIN_MS = 30 * 1000;

// What PlayerSwitchToast shows for one end of the switch.
function playerSwitchLabel(link: PlayerLink): string {
  return [link.playerName ?? "?", link.quality, link.translation, link.audioTrack].filter(Boolean).join(" · ");
}

export interface PlayerSelectionOptions {
  sourceId: string;
  animeId: string;
  groupId: string;
  episodeId: string;
  /** The starting pick may be made: no downloaded copy plays instead, and the saved progress is read. */
  autoReady: boolean;
  /** The saved dub/player pick, read when the starting pick is made. */
  preference: () => PlaybackPreference;
}

/**
 * The watch page's player choice (see playerSelection.ts for the rules). The page reads `link` and
 * `links` and reports picks and failures; it decides nothing about what plays on its own.
 */
export function usePlayerSelection({ sourceId, animeId, groupId, episodeId, autoReady, preference }: PlayerSelectionOptions) {
  const queryClient = useQueryClient();
  // One per episode: whatever the previous episode still had in flight lands in its own, unseen. The one
  // made ahead, when the episode before this prepared it (useNextEpisodeWarmup).
  const { pick, early } = useMemo(() => {
    const ids = { sourceId, animeId, groupId, episodeId };
    const made = preparedEpisodePick(queryClient, ids);
    return { pick: made ?? createEpisodePick(queryClient, ids, () => ({})), early: made !== null };
  }, [queryClient, sourceId, animeId, groupId, episodeId]);
  useEffect(() => forgetPreparedPick(pick), [pick]);
  const { machine, deps, listKey, fetchList, isExpired, issuedAt } = pick;
  const state = useSyncExternalStore(machine.subscribe, machine.getState);
  pick.preference = preference;

  // staleTime: Infinity + no refetch on focus: a refetch hands out a new array, and nothing here
  // should move on its own mid-episode.
  const listQuery = useQuery({ queryKey: listKey, queryFn: () => fetchList(false), staleTime: Infinity, refetchOnWindowFocus: false });

  // The starting pick, once per episode.
  const autoStartedRef = useRef<SelectionMachine | null>(null);
  useEffect(() => {
    if (!autoReady || autoStartedRef.current === machine) return;
    autoStartedRef.current = machine;
    // Made ahead: the stream is there, or on its way.
    if (machine.getState().link || machine.getState().pending) return;
    void runPick(machine, deps, "auto", null);
  }, [autoReady, machine, deps]);

  const pickByHand = useCallback((link: PlayerLink) => { void runPick(machine, deps, "hand", link); }, [machine, deps]);

  const retry = useCallback(() => {
    const failure = machine.getState().failure;
    if (!failure) return;
    if (failure.owner === "auto" || !failure.pick) void runPick(machine, deps, "auto", null);
    else void runPick(machine, deps, failure.owner === "refresh" ? "refresh" : "hand", failure.pick);
  }, [machine, deps]);

  // A silent recovery looks, from the outside, like the episode changing player on its own - the
  // toast says it was deliberate.
  const [switchToast, setSwitchToast] = useState<{ fromLabel: string; toLabel: string } | null>(null);
  const onPlaybackFailure = useCallback((failed: PlayerLink, reason: string): boolean => {
    machine.failedUrls.add(failed.url);
    // A stream that played for a while and then failed has most likely just outlived its token: the
    // same stream under a fresh URL is the right recovery, not another provider.
    if (isExpired(failed)) {
      log.warn("player", `stream failed (${reason}) on an old link; asking for it again`);
      void runPick(machine, deps, "refresh", failed);
      return true;
    }
    const candidates = menuLinks(queryClient.getQueryData<PlayerLink[]>(listKey), machine.getState().expansions) ?? [];
    const route = pickPlaybackFallback(candidates, failed, machine.failedUrls);
    if (!route) return false;
    const fallback = route.type === "EMBED" ? route : deps.withDataSaver(
      candidates.filter((link) => !machine.failedUrls.has(link.url)), route);
    log.warn("player", `stream failed (${reason}); falling back ${failed.playerName ?? "?"}/${failed.quality ?? "?"} -> ${fallback.playerName ?? "?"}/${fallback.quality ?? "?"}`);
    setSwitchToast({ fromLabel: playerSwitchLabel(failed), toLabel: playerSwitchLabel(fallback) });
    void runPick(machine, deps, "fallback", fallback);
    return true;
  }, [machine, deps, isExpired, queryClient, listKey]);

  // The same stream under a freshly issued URL, for the player to move a playing stream onto without
  // restarting it (VideoPlayer's token renewal). Nothing here switches what plays.
  const refreshStream = useCallback(async (stale: PlayerLink): Promise<PlayerLink | null> => {
    const handedOutAt = issuedAt.get(stale.url);
    if (handedOutAt !== undefined && Date.now() - handedOutAt < BROKEN_WITHIN_MS) return null;
    log.info("player", `renewing ${stale.playerName ?? "?"}/${stale.quality ?? "?"} in place`);
    return renewStream(machine, deps, stale);
  }, [machine, deps, issuedAt]);

  return {
    // One made ahead waits for the page to know where to start it, and that no downloaded copy plays instead.
    link: early && !autoReady && state.linkOwner === "auto" ? undefined : state.link ?? undefined,
    linkOwner: state.linkOwner,
    /** The menu's list: the source's, with every player resolved so far shown as its qualities. */
    links: useMemo(() => menuLinks(listQuery.data, state.expansions), [listQuery.data, state.expansions]),
    listQuery,
    /** A pick is being worked on. */
    switching: state.pending !== null,
    failure: state.failure,
    dismissFailure: useCallback(() => machine.dismissFailure(), [machine]),
    pickByHand,
    retry,
    onPlaybackFailure,
    refreshStream,
    switchToast,
    clearSwitchToast: useCallback(() => setSwitchToast(null), []),
  };
}
