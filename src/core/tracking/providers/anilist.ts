// AniList as the shared tracking code sees it (provider.ts): the GraphQL client (../anilist.ts) put
// in the shape Shikimori and MyAnimeList have. Its sign-in and what the title page does to the list and
// the favourites are its own: ../tracker.ts.
import type { TrackerMediaDetails } from "@shared/types";
import { aniListNames, getMediaDetails, getMediaWithEntry, getUserLibrary, saveEntry, searchMedia, toTrackerMedia, toggleFavourite, type AniListEntry, type AniListMedia } from "../anilist";
import { trackerNamesOf } from "../matching";
import type { TrackerEntry, TrackerService } from "../provider";

function toDetails(media: AniListMedia & { description?: string | null }): TrackerMediaDetails {
  return {
    ...toTrackerMedia(media),
    malId: media.idMal ?? null,
    names: aniListNames(media),
    description: media.description ?? null,
    finished: media.status === "FINISHED",
  };
}

const toEntry = (entry: AniListEntry): TrackerEntry => ({ status: entry.status, progress: entry.progress, score: entry.score ?? null, updatedAt: entry.updatedAt ?? null });

/** Romaji first: it is what most sources index; then the English name. */
function namesForSearch(media: AniListMedia): string[] {
  const first = [media.title?.romaji, media.title?.english].map((name) => name?.trim()).filter((name): name is string => Boolean(name));
  return [...new Set([...first, ...aniListNames(media)])];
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
      entry: entry && toEntry(entry),
      favourite,
    };
  },
  save: async (token, _viewerId, mediaId, change) => void (await saveEntry(token, mediaId, change)),
  library: async (token, viewerId) =>
    (await getUserLibrary(token, viewerId)).map(({ media, entry, favourite }) => ({
      media: { ...toDetails(media), names: namesForSearch(media) },
      entry: entry ? toEntry(entry) : { status: null, progress: 0, score: null, updatedAt: null },
      favourite,
    })),
  toggleFavourite,
};
