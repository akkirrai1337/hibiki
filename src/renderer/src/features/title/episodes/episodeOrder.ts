import { isMobile } from "@/lib/mobile";
import type { Episode } from "@shared/types";

/** How many episodes a folded list shows on the phone: two full rows of tiles (four across), or six rows. */
export function foldedCount(view: "tiles" | "list"): number {
  return view === "tiles" ? 8 : 6;
}

/**
 * The episodes in the chosen order, by their numbers: sources list them either way round (Aniyomi
 * extensions usually newest first), so their own order says nothing. Equal numbers keep the
 * source's order.
 */
export function orderEpisodes(episodes: Episode[], newestFirst: boolean): Episode[] {
  const indexed = episodes.map((episode, index) => ({ episode, index }));
  indexed.sort((a, b) => (newestFirst ? b.episode.number - a.episode.number : a.episode.number - b.episode.number) || a.index - b.index);
  return indexed.map(({ episode }) => episode);
}

/**
 * Phone only: the slice of the (already ordered) episode list shown while it is folded - its start,
 * as the order says. (It once jumped to the episode to watch next, which read as a broken sort -
 * "oldest first" opening on episode 286; that episode is the Continue button's anyway.)
 */
export function foldEpisodes(episodes: Episode[], view: "tiles" | "list", expanded: boolean): Episode[] {
  const count = foldedCount(view);
  if (!isMobile || expanded || episodes.length <= count) return episodes;
  return episodes.slice(0, count);
}
