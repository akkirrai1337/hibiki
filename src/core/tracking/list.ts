// A tracker's whole list in the shape the External Lists page shows: one row per media entry,
// straight from the service. No merging across services here - that is the sync feature's job, and
// it must not hide what each service actually says.
import type { TrackerId, TrackerListEntry } from "@shared/types";
import { activeToken } from "./auth";
import type { TrackerLibraryItem, TrackerProvider } from "./provider";
import { loadSession } from "./session";

export function toListEntry(tracker: TrackerId, item: TrackerLibraryItem): TrackerListEntry {
  return {
    tracker,
    mediaId: item.media.id,
    malId: item.media.malId,
    title: item.media.title,
    altTitle: item.media.altTitle,
    coverUrl: item.media.coverUrl,
    status: item.entry?.status ?? null,
    favourite: item.entry?.favourite ?? false,
    progress: item.entry?.progress ?? 0,
    episodes: item.media.episodes,
    score: item.entry?.score ?? null,
    updatedAt: item.entry?.updatedAt ?? null,
    url: item.media.url,
  };
}

/** Empty when signed out - the page shows the account state separately. */
export async function trackerList(tracker: TrackerId, provider: TrackerProvider): Promise<TrackerListEntry[]> {
  const token = await activeToken(tracker, provider);
  if (!token) return [];
  const session = await loadSession(tracker);
  if (!session.user) return [];
  const items = await provider.library(token, session.user.id);
  return items.map((item) => toListEntry(tracker, item));
}
