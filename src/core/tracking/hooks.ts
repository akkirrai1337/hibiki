// What the library tells the trackers: every service the app mirrors the library to hears of a
// category change and of a finished episode. Each decides for itself whether it is signed in,
// syncing, and linked.
import { and, eq } from "drizzle-orm";
import type { AnimeTitle, LibraryCategory } from "@shared/types";
import { library } from "../db/schema";
import { getPlatform } from "../platform";
import * as live from "./liveSync";
import { pushDone, startPendingRetries, type PendingPush } from "./pendingSync";
import type { TrackerService } from "./provider";
import { aniListService } from "./providers/anilist";
import { myAnimeListProvider } from "./providers/myanimelist";
import { shikimoriProvider } from "./providers/shikimori";

const SERVICES: TrackerService[] = [aniListService, myAnimeListProvider, shikimoriProvider];

export function onLibraryChanged(change: { sourceId: string; animeId: string; anime: AnimeTitle | null; previous: LibraryCategory | null; category: LibraryCategory | null }): void {
  for (const provider of SERVICES) if (provider.configured()) void live.onLibraryChanged(provider, change);
}

export function onEpisodeWatched(sourceId: string, animeId: string): void {
  for (const provider of SERVICES) if (provider.configured()) void live.onEpisodeWatched(provider, sourceId, animeId);
}

/** A push that did not get through, made again: the category only while the library still has it
 * (a later change made its own push), the episodes always - each push reads what is there anew. */
async function retry(item: PendingPush): Promise<void> {
  const local = await getPlatform().db.get().select().from(library).where(and(eq(library.sourceId, item.sourceId), eq(library.animeId, item.animeId))).get();
  let category = item.category;
  if (category !== null && local?.category !== category) {
    await pushDone(item.tracker, item.userId, item.sourceId, item.animeId, category, item);
    category = null;
  }
  const change = { sourceId: item.sourceId, animeId: item.animeId, anime: null, previous: null, category };
  const provider = SERVICES.find((candidate) => candidate.id === item.tracker);
  if (!provider?.configured()) {
    await pushDone(item.tracker, item.userId, item.sourceId, item.animeId, item.category, item);
    return;
  }
  if (category) await live.onLibraryChanged(provider, change, item.userId, item);
  else await live.onEpisodeWatched(provider, item.sourceId, item.animeId, item.userId, item.category === null ? item : undefined);
}

/** Once per app run, from the host's tracking API. */
export function startRetryingPushes(): void {
  startPendingRetries((item) => retry(item).catch(() => undefined));
}
