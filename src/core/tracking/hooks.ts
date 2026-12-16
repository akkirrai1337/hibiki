// What the library tells the trackers: every service the app mirrors the library to hears of a
// category change and of a finished episode. Each decides for itself whether it is signed in,
// syncing, and linked.
import { and, eq } from "drizzle-orm";
import type { AnimeTitle, LibraryCategory } from "@shared/types";
import { library } from "../db/schema";
import { getPlatform } from "../platform";
import * as live from "./liveSync";
import { pushDone, startPendingRetries, type PendingPush } from "./pendingSync";
import { myAnimeListProvider } from "./providers/myanimelist";
import { shikimoriProvider } from "./providers/shikimori";
import * as anilist from "./tracker";

const LIVE_PROVIDERS = [myAnimeListProvider, shikimoriProvider];

export function onLibraryChanged(change: { sourceId: string; animeId: string; anime: AnimeTitle | null; previous: LibraryCategory | null; category: LibraryCategory | null }): void {
  anilist.onLibraryChanged(change);
  for (const provider of LIVE_PROVIDERS) if (provider.configured()) live.onLibraryChanged(provider, change);
}

export function onEpisodeWatched(sourceId: string, animeId: string): void {
  anilist.onEpisodeWatched(sourceId, animeId);
  for (const provider of LIVE_PROVIDERS) if (provider.configured()) live.onEpisodeWatched(provider, sourceId, animeId);
}

/** A push that did not get through, made again: the category only while the library still has it
 * (a later change made its own push), the episodes always - each push reads what is there anew. */
async function retry(item: PendingPush): Promise<void> {
  const local = await getPlatform().db.get().select().from(library).where(and(eq(library.sourceId, item.sourceId), eq(library.animeId, item.animeId))).get();
  let category = item.category;
  if (category !== null && local?.category !== category) {
    await pushDone(item.tracker, item.sourceId, item.animeId, category);
    category = null;
  }
  const change = { sourceId: item.sourceId, animeId: item.animeId, anime: null, previous: null, category };
  if (item.tracker === "anilist") {
    if (category) anilist.onLibraryChanged(change);
    else anilist.onEpisodeWatched(item.sourceId, item.animeId);
    return;
  }
  const provider = LIVE_PROVIDERS.find((candidate) => candidate.id === item.tracker);
  if (!provider?.configured()) {
    await pushDone(item.tracker, item.sourceId, item.animeId, item.category);
    return;
  }
  if (category) live.onLibraryChanged(provider, change);
  else live.onEpisodeWatched(provider, item.sourceId, item.animeId);
}

/** Once per app run, from the host's tracking API. */
export function startRetryingPushes(): void {
  startPendingRetries((item) => void retry(item).catch(() => undefined));
}
