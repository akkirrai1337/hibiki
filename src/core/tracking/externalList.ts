// The MAL and Shikimori lists shown as one. At best the two services hold the same list (Shikimori
// can import MAL's once), but each knows things the other does not: a score set on one site,
// progress on the other, a Russian title only Shikimori has.
//
// The merge is therefore additive: it takes the furthest progress and fills every missing field
// from the other entry. It never copies one service's whole entry over the other's, and when two
// non-null values disagree it keeps the more recently updated one (a later edit is the intent),
// falling back to the larger number when neither service says when it changed.
//
// Pure, so the rules are tested without a network - the same reason rules.ts and matching.ts are.
import type { ExternalListTracker } from "@shared/trackers";
import type { TrackerStatus } from "@shared/types";

/** One service's entry for a title, as the combined list gets it. */
export interface ExternalEntry {
  tracker: ExternalListTracker;
  /** The service's own id for the title. */
  id: number;
  /** The MAL id when the service knows it - what lets two entries be seen as the same title. */
  malId: number | null;
  title: string;
  altTitle: string | null;
  coverUrl: string | null;
  status: TrackerStatus | null;
  progress: number;
  /** Total episodes, when the service says. */
  episodes: number | null;
  /** 0-10, or null when not rated. */
  score: number | null;
  /** Epoch ms of the service's last change, when it says. */
  updatedAt: number | null;
}

/** One row of the combined list: what both services together know about a title. */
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
  sources: ExternalEntry[];
}

function identityOf(entry: ExternalEntry): string {
  return entry.malId != null ? `mal:${entry.malId}` : `${entry.tracker}:${entry.id}`;
}

/** Whether `a` was changed more recently than `b`; ties and unknown times go to `a`. */
function newer(a: ExternalEntry, b: ExternalEntry): boolean {
  if (a.updatedAt == null || b.updatedAt == null) return true;
  return a.updatedAt >= b.updatedAt;
}

/** The status both entries agree on: the newer service's, then the one with more progress. */
function mergedStatus(entries: ExternalEntry[], progress: number, episodes: number | null): TrackerStatus | null {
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

function mergedScore(entries: ExternalEntry[]): number | null {
  const rated = entries.filter((entry) => entry.score != null);
  if (rated.length === 0) return null;
  const [first, ...rest] = rated;
  let best = first;
  for (const entry of rest) {
    if (newer(entry, best)) best = entry;
  }
  return best.score;
}

function mergeGroup(entries: ExternalEntry[]): MergedExternalEntry {
  const progress = Math.max(...entries.map((entry) => entry.progress));
  const episodes = entries.reduce<number | null>(
    (max, entry) => (entry.episodes == null ? max : Math.max(max ?? 0, entry.episodes)),
    null,
  );
  // MAL first: its title is the canonical English one. Shikimori's, which may be Russian, becomes
  // the alternative name rather than replacing it.
  const mal = entries.find((entry) => entry.tracker === "mal");
  const other = entries.find((entry) => entry !== mal);
  const title = mal?.title || other?.title || entries[0].title;
  const altTitle =
    [other?.title, mal?.altTitle, other?.altTitle].find((name) => name && name !== title) ?? null;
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
 * Combines both services' entries into one row per title. Entries the services know no shared id
 * for stay rows of their own - guessing that two titles are the same from their names is exactly
 * what this list must not do.
 */
export function mergeExternalEntries(entries: ExternalEntry[]): MergedExternalEntry[] {
  const groups = new Map<string, ExternalEntry[]>();
  for (const entry of entries) {
    const key = identityOf(entry);
    const group = groups.get(key);
    if (group) group.push(entry);
    else groups.set(key, [entry]);
  }
  // First appearance decides the order; the UI sorts for itself.
  return [...groups.values()].map(mergeGroup);
}
