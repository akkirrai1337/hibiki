// One episode's player choice with all it needs from outside: the source's link list, the players' pages,
// how old each stream URL is. Made by the watch page (usePlayerSelection), or a little ahead of it for
// the episode that comes next, whose page then finds its stream already there. Log scope: player.
import type { QueryClient } from "@tanstack/react-query";
import type { PlayerLink } from "@shared/types";
import { pickDataSaverLink, type PlaybackPreference } from "@/lib/playerLinks";
import { autoQualityCap, describeConnection, isCellular, isDataSaverActive } from "@/lib/connectionQuality";
import { hibiki } from "@/lib/hibiki";
import { log } from "@/lib/log";
import { usePlayerSelectionStore } from "@/stores/playerSelectionStore";
import { runPick, SelectionMachine, type PickDeps } from "./playerSelection";

// How long a stream URL is trusted before it is renewed instead of played as it is. The player's
// resolver says how long its streams last (its manifest's streamLifetimeMs, as tokenLifetimeMs);
// one that says nothing gets this cautious default - Alloha's (vkvideo) tokens were seen dying six
// minutes in. A stream that dies sooner anyway is renewed mid-play (VideoPlayer) on the first refusal.
const DEFAULT_TOKEN_LIFETIME_MS = 3 * 60 * 1000;
function tokenLifetime(link: PlayerLink): number {
  return link.tokenLifetimeMs && link.tokenLifetimeMs > 0 ? link.tokenLifetimeMs : DEFAULT_TOKEN_LIFETIME_MS;
}
// One player's page into a stream. Longer than this and the pick says the site isn't answering
// (with Retry) instead of a spinner that never ends; the core gives up on its own at 90 s.
const RESOLVE_TIMEOUT_MS = 45_000;

// Where an automatic pick starts: at the height the connection's speed allows (lib/connectionQuality.ts).
// Read at the moment of picking, never subscribed to: the verdict changing mid-episode must not
// reload the stream that is playing. Picks of a named quality never come through here.
function withDataSaver(links: PlayerLink[], picked: PlayerLink): PlayerLink {
  const cap = autoQualityCap(picked.url);
  if (cap === null) return picked;
  const lighter = pickDataSaverLink(links, picked, cap);
  if (lighter !== picked) log.info("player", `auto quality: starting at ${lighter.quality ?? "?"} instead of ${picked.quality ?? "?"}, up to ${cap}p (${describeConnection(picked.url)})`);
  return lighter;
}

function withTimeout<T>(promise: Promise<T>, ms: number): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error(`no answer in ${Math.round(ms / 1000)} s`)), ms);
    promise.then((value) => { clearTimeout(timer); resolve(value); }, (error) => { clearTimeout(timer); reject(error); });
  });
}

export interface EpisodeIds {
  sourceId: string;
  animeId: string;
  groupId: string;
  episodeId: string;
}

export interface EpisodePick {
  machine: SelectionMachine;
  deps: PickDeps;
  listKey: string[];
  fetchList: (fresh: boolean) => Promise<PlayerLink[]>;
  isExpired: (link: PlayerLink) => boolean;
  /** When a stream URL was handed out. Those carry CDN tokens that expire, and the list is kept for the
   * whole episode, so a link that has been sitting here a while is not worth trying as it is. */
  issuedAt: Map<string, number>;
  /** The saved dub/player pick, read when an automatic pick is made. */
  preference: () => PlaybackPreference;
}

export function createEpisodePick(queryClient: QueryClient, { sourceId, animeId, groupId, episodeId }: EpisodeIds, preference: () => PlaybackPreference): EpisodePick {
  const issuedAt = new Map<string, number>();
  const issued = (links: PlayerLink[]) => {
    const now = Date.now();
    for (const item of links) issuedAt.set(item.url, now);
  };
  // The source's plain list - no stream resolved inside it, so it answers at once however slow a
  // player is. `fresh`: the links handed out before have expired - the source is asked again, not the
  // episode list it saved for this title (core/extensions/titleSnapshots.ts).
  const listKey = ["playerList", sourceId, animeId, groupId, episodeId];
  const fetchList = async (fresh: boolean) => {
    const startedAt = performance.now();
    log.info("player", `link list asked for: source=${sourceId}, anime=${animeId}, group=${groupId}, episode=${episodeId}${fresh ? " (fresh)" : ""}`);
    try {
      const links = await hibiki.sources.playerLinks(sourceId, animeId, groupId, episodeId, { listOnly: true, ...(fresh ? { fresh: true } : {}) });
      log.info("player", `link list in ${Math.round(performance.now() - startedAt)}ms: ${links.map((item) => `${item.type}:${item.playerName ?? "?"}/${item.translation ?? "?"}/${item.quality ?? "?"}`).join(", ") || "none"}`);
      issued(links);
      return links;
    } catch (error) {
      log.error("player", `link list failed after ${Math.round(performance.now() - startedAt)}ms:`, error);
      throw error;
    }
  };
  const isExpired = (link: PlayerLink) => {
    // An embed is a player page, not a stream: resolving it is what hands out fresh tokens.
    if (link.type === "EMBED") return false;
    const at = issuedAt.get(link.url);
    return at === undefined || Date.now() - at > tokenLifetime(link);
  };
  const pick: EpisodePick = {
    machine: new SelectionMachine(), listKey, fetchList, isExpired, issuedAt, preference,
    deps: {
      fetchList: (fresh) => queryClient.fetchQuery({ queryKey: listKey, queryFn: () => fetchList(fresh), staleTime: fresh ? 0 : Infinity }),
      resolve: async (embed) => {
        const startedAt = performance.now();
        log.info("player", `resolving ${embed.playerName ?? "?"}/${embed.translation ?? "?"}`);
        const resolved = await withTimeout(hibiki.sources.resolvePlayerLink(embed, { dataSaver: isDataSaverActive() }), RESOLVE_TIMEOUT_MS);
        log.info("player", `${embed.playerName ?? "?"} resolved in ${Math.round(performance.now() - startedAt)}ms: ${resolved.map((item) => `${item.type}/${item.quality ?? "?"}`).join(", ") || "none"}`);
        return resolved;
      },
      isExpired,
      issued,
      withDataSaver,
      preference: () => pick.preference(),
      log: (message) => log.info("player", message),
    },
  };
  return pick;
}

// --- the next episode's, made ahead --------------------------------------------------------------------

/** What the choice hangs on besides the episode: another one of these, and it would come out otherwise. */
function circumstances({ sourceId, animeId, groupId }: EpisodeIds): string {
  return JSON.stringify([usePlayerSelectionStore.getState().get(sourceId, animeId, groupId) ?? null, isCellular()]);
}

let prepared: { key: string; pick: EpisodePick; circumstances: string } | null = null;

const keyOf = ({ sourceId, animeId, groupId, episodeId }: EpisodeIds) => JSON.stringify([sourceId, animeId, groupId, episodeId]);

/** Makes the episode's starting pick now; its stream, or null when there is none. */
export async function prepareEpisodePick(queryClient: QueryClient, ids: EpisodeIds, preference: () => PlaybackPreference): Promise<PlayerLink | null> {
  const pick = createEpisodePick(queryClient, ids, preference);
  prepared = { key: keyOf(ids), pick, circumstances: circumstances(ids) };
  return runPick(pick.machine, pick.deps, "auto", null);
}

/**
 * The pick prepared for this episode, while it is still good: made under the same choices, not failed,
 * its stream not past its time. One that is not is forgotten together with the list it was made from.
 */
export function preparedEpisodePick(queryClient: QueryClient, ids: EpisodeIds): EpisodePick | null {
  if (prepared?.key !== keyOf(ids)) return null;
  const { pick } = prepared;
  const { link, pending, failure } = pick.machine.getState();
  if (!failure && prepared.circumstances === circumstances(ids) && (link ? !pick.isExpired(link) : pending !== null)) return pick;
  log.info("player", "the stream prepared for this episode is no longer good; choosing anew");
  prepared = null;
  queryClient.removeQueries({ queryKey: pick.listKey });
  return null;
}

/** Its page has it now: the next visit chooses for itself. */
export function forgetPreparedPick(pick: EpisodePick): void {
  if (prepared?.pick === pick) prepared = null;
}
