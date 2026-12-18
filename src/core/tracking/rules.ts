// What a change here means for the account's entry on a tracker - the decisions liveSync.ts acts on,
// kept pure so the rules that protect someone's account are tested on their own.
import type { LibraryCategory, TrackerStatus } from "@shared/types";

export interface RemoteEntry {
  status: TrackerStatus | null;
  progress: number;
}

/** What to write, or null to write nothing. An omitted field stays as it is on the tracker. */
export interface EntryChange {
  status?: TrackerStatus;
  progress?: number;
}

/**
 * Episodes watched to the end here, against the entry there. Only ever forward: a lower count is
 * never sent (watching an old episode again is not un-watching the rest). Starting a title moves it
 * to "watching", reaching its last episode to "completed"; a rewatch keeps its status.
 */
export function progressChange(watched: number, entry: RemoteEntry | null, totalEpisodes: number | null): EntryChange | null {
  if (watched <= 0) return null;
  const progress = totalEpisodes != null && totalEpisodes > 0 ? Math.min(watched, totalEpisodes) : watched;
  if (entry && progress <= entry.progress) return null;
  if (entry?.status === "rewatching") return { progress };
  if (totalEpisodes != null && totalEpisodes > 0 && progress >= totalEpisodes) return { progress, status: "completed" };
  return entry?.status === "watching" ? { progress } : { progress, status: "watching" };
}

/**
 * Everything one push writes, worked out from one reading of the entry: the category picked here (if
 * the push is for one) and the episodes watched here. A category the person picked wins over the
 * status episodes would suggest - moving a title to "dropped" with episodes still to send must not
 * send "watching" right after.
 */
export function syncChange(category: LibraryCategory | null, watched: number, entry: RemoteEntry | null, totalEpisodes: number | null): EntryChange | null {
  const picked = category ? CATEGORY_TO_STATUS[category] ?? null : null;
  const fromCategory = category ? categoryChange(category, entry, totalEpisodes) : null;
  const after: RemoteEntry | null = fromCategory
    ? { status: fromCategory.status ?? entry?.status ?? null, progress: fromCategory.progress ?? entry?.progress ?? 0 }
    : entry;
  const fromProgress = progressChange(watched, after, totalEpisodes);
  if (!fromProgress) return fromCategory;
  const progressOnly: EntryChange = picked ? { progress: fromProgress.progress } : fromProgress;
  return fromCategory ? { ...fromCategory, ...progressOnly, ...(fromCategory.status ? { status: fromCategory.status } : {}) } : progressOnly;
}

const CATEGORY_TO_STATUS: Partial<Record<LibraryCategory, TrackerStatus>> = {
  watching: "watching",
  planned: "planned",
  completed: "completed",
  dropped: "dropped",
  on_hold: "on_hold",
};

/**
 * A category picked here, as a status there. "favorite" is not a status (the caller marks the
 * favourite instead). Completing fills the progress in, as AniList's own site does.
 */
export function categoryChange(category: LibraryCategory, entry: RemoteEntry | null, totalEpisodes: number | null): EntryChange | null {
  const status = CATEGORY_TO_STATUS[category];
  if (!status || entry?.status === status) return null;
  // Watching again what the tracker has as a rewatch is the same thing; its rewatch count stays.
  if (status === "watching" && entry?.status === "rewatching") return null;
  if (status === "completed" && totalEpisodes != null && totalEpisodes > 0 && (entry?.progress ?? 0) < totalEpisodes) {
    return { status, progress: totalEpisodes };
  }
  return { status };
}

/**
 * Whether the tracker's favourite should change with a category move here: on when the title goes
 * into favourites, off when it leaves them for another category. The library holds one category
 * per title, so leaving favourites here is leaving them there. Null leaves it as it is - anything
 * else, including a favourite set on the website for a title that was never one here.
 */
export function favouriteChange(previous: LibraryCategory | null, category: LibraryCategory, favourite: boolean): boolean | null {
  if (category === "favorite") return favourite ? null : true;
  if (previous === "favorite" && favourite) return false;
  return null;
}

const STATUS_TO_CATEGORY: Record<TrackerStatus, LibraryCategory> = {
  watching: "watching",
  rewatching: "watching",
  planned: "planned",
  completed: "completed",
  dropped: "dropped",
  on_hold: "on_hold",
};

/** Where an entry of the account's lists goes in the library: its status's category, or favourites
 * for a favourite that is on no list. Null for neither. */
export function importedCategory(status: TrackerStatus | null, favourite: boolean): LibraryCategory | null {
  if (status) return STATUS_TO_CATEGORY[status];
  return favourite ? "favorite" : null;
}
