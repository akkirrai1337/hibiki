// AniList as the shared tracking code sees it (provider.ts): the GraphQL client (../anilist.ts) put
// in the shape Shikimori and MyAnimeList have. Its sign-in, its favourites on the title page and its
// import are its own: ../tracker.ts.
import type { TrackerMediaDetails } from "@shared/types";
import { aniListNames, getMediaDetails, getMediaWithEntry, saveEntry, searchMedia, toTrackerMedia, toggleFavourite, type AniListMedia } from "../anilist";
import { trackerNamesOf } from "../matching";
import type { TrackerService } from "../provider";

function toDetails(media: AniListMedia & { description?: string | null }): TrackerMediaDetails {
  return {
    ...toTrackerMedia(media),
    malId: media.idMal ?? null,
    names: aniListNames(media),
    description: media.description ?? null,
    finished: media.status === "FINISHED",
  };
}

export const aniListService: TrackerService = {
  id: "anilist",
  name: "AniList",
  // Only signing in needs the client id; a token kept from before works without one.
  configured: () => true,
  idsAreMal: false,
  namesOf: trackerNamesOf,
  media: async (token, mediaId) => toDetails(await getMediaDetails(token, mediaId)),
  search: async (token, query, limit) => (await searchMedia(token, query.trim(), limit)).map(toDetails),
  entry: async (token, _viewerId, mediaId) => {
    const { media, entry, favourite } = await getMediaWithEntry(token, mediaId);
    return {
      media: toDetails(media),
      entry: entry && { status: entry.status, progress: entry.progress, score: entry.score ?? null, updatedAt: entry.updatedAt ?? null },
      favourite,
    };
  },
  save: async (token, _viewerId, mediaId, change) => void (await saveEntry(token, mediaId, change)),
  toggleFavourite,
};
