// What the library tells the trackers: every service the app mirrors the library to hears of a
// category change and of a finished episode. Each decides for itself whether it is signed in,
// syncing, and linked.
import type { AnimeTitle, LibraryCategory } from "@shared/types";
import * as live from "./liveSync";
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
