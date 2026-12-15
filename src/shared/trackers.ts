// The trackers the app knows about, as both the UI and the core need them: a name, where the
// account lives, and which list features the service has.
//
// `available` is about this build, not the service: a tracker whose API client is not written yet
// is still listed (greyed out) so the section shows where it is going. Flipping it is part of
// adding the provider.
import type { TrackerId } from "./types";

export interface TrackerDescriptor {
  id: TrackerId;
  /** The service's own name, as people write it. */
  name: string;
  /** Host shown in hints ("sign in at ..."). */
  site: string;
  /** This build can sign in and talk to it. */
  available: boolean;
  capabilities: {
    /** The service has a favourites list the API can toggle. MAL v2 has none. */
    favourite: boolean;
  };
}

export const TRACKERS: Record<TrackerId, TrackerDescriptor> = {
  anilist: { id: "anilist", name: "AniList", site: "anilist.co", available: true, capabilities: { favourite: true } },
  shikimori: { id: "shikimori", name: "Shikimori", site: "shikimori.one", available: true, capabilities: { favourite: true } },
  mal: { id: "mal", name: "MyAnimeList", site: "myanimelist.net", available: true, capabilities: { favourite: false } },
};

/** The order the settings section lists them in: what works first, then what is coming. */
export const TRACKER_IDS: TrackerId[] = ["anilist", "shikimori", "mal"];

/** The two services whose lists are shown as one, each filling in what the other lacks. */
export const EXTERNAL_LIST_TRACKERS = ["mal", "shikimori"] as const;
export type ExternalListTracker = (typeof EXTERNAL_LIST_TRACKERS)[number];
