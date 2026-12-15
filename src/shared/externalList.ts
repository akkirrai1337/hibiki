// Several trackers' lists shown as one, for the "All" view and (later) the sync button. At best the
// services hold the same list (Shikimori can import MAL's once), but each knows things the others
// do not: a score set on one site, progress on another, a Russian title only Shikimori has.
//
// The merge is therefore additive: it takes the furthest progress and fills every missing field
// from the other entries. It never copies one service's whole entry over another's, and when two
// non-null values disagree it keeps the more recently updated one (a later edit is the intent),
// falling back to the larger number when neither service says when it changed.
//
// Pure and in shared/, so the main process and the renderer merge the same way.
import type { TrackerListEntry, TrackerStatus } from "./types";

/** One row of the combined list: what all the services together know about a title. */
export interface MergedExternalEntry {
  /** Stable identity for the UI: the MAL id when shared, the service's own id otherwise. */
  key: string;
  malId: number | null;
  title: string;
  altTitle: string | null;
  coverUrl: string | null;
  status: TrackerStatus | null;
  progress: number;
  episodes: number | null;
  score: number | null;
  /** The newest change across the services, for sorting. */
  updatedAt: number | null;
  /** The entries this was made from: which services have the title, and what each says. */
  sources: TrackerListEntry[];
}

function identityOf(entry: TrackerListEntry): string {
  return entry.malId != null ? `mal:${entry.malId}` : `${entry.tracker}:${entry.mediaId}`;
}

/** Whether `a` was changed more recently than `b`; ties and unknown times go to `a`. */
function newer(a: TrackerListEntry, b: TrackerListEntry): boolean {
  if (a.updatedAt == null || b.updatedAt == null) return true;
  return a.updatedAt >= b.updatedAt;
}

/** The status the services agree on: the newer service's, then the one with more progress. */
function mergedStatus(entries: TrackerListEntry[], progress: number, episodes: number | null): TrackerStatus | null {
  const known = entries.filter((entry) => entry.status != null);
  if (known.length === 0) return null;
  if (episodes != null && episodes > 0 && progress >= episodes) return "completed";
  if (known.some((entry) => entry.status === "completed")) return "completed";

  const [first, ...rest] = known;
  let best = first;
  for (const entry of rest) {
    if (entry.status === best.status) continue;
    if (entry.updatedAt != null && best.updatedAt != null) {
      if (entry.updatedAt > best.updatedAt) best = entry;
    } else if (entry.progress > best.progress) {
      best = entry;
    }
  }
  return best.status;
}

function mergedScore(entries: TrackerListEntry[]): number | null {
  const rated = entries.filter((entry) => entry.score != null);
  if (rated.length === 0) return null;
  const [first, ...rest] = rated;
  let best = first;
  for (const entry of rest) {
    if (newer(entry, best)) best = entry;
  }
  return best.score;
}

function mergeGroup(entries: TrackerListEntry[]): MergedExternalEntry {
  const progress = Math.max(...entries.map((entry) => entry.progress));
  const episodes = entries.reduce<number | null>(
    (max, entry) => (entry.episodes == null ? max : Math.max(max ?? 0, entry.episodes)),
    null,
  );
  // MAL first: its title is the canonical English one. Another service's title, which may be
  // Russian, becomes the alternative name rather than replacing it - from whichever service has
  // one, not just the first.
  const mal = entries.find((entry) => entry.tracker === "mal");
  const title = mal?.title || entries.find((entry) => entry.title)?.title || entries[0].title;
  const altTitle =
    [
      ...entries.filter((entry) => entry !== mal).map((entry) => entry.title),
      ...entries.map((entry) => entry.altTitle),
    ].find((name) => name && name !== title) ?? null;
  const updatedAt = entries.reduce<number | null>(
    (max, entry) => (entry.updatedAt == null ? max : Math.max(max ?? 0, entry.updatedAt)),
    null,
  );

  return {
    key: identityOf(entries[0]),
    malId: entries.find((entry) => entry.malId != null)?.malId ?? null,
    title,
    altTitle,
    coverUrl: entries.find((entry) => entry.coverUrl)?.coverUrl ?? null,
    status: mergedStatus(entries, progress, episodes),
    progress,
    episodes,
    score: mergedScore(entries),
    updatedAt,
    sources: entries,
  };
}

/**
 * Combines the services' entries into one row per title. Entries the services share no id for stay
 * rows of their own - guessing that two titles are the same from their names is exactly what this
 * must not do.
 */
export function mergeExternalEntries(entries: TrackerListEntry[]): MergedExternalEntry[] {
  const groups = new Map<string, TrackerListEntry[]>();
  for (const entry of entries) {
    const key = identityOf(entry);
    const group = groups.get(key);
    if (group) group.push(entry);
    else groups.set(key, [entry]);
  }
  // First appearance decides the order; the UI sorts for itself.
  return [...groups.values()].map(mergeGroup);
}
