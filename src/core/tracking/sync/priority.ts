// How statuses are ordered when services or the app disagree, and how they are written.
//
// The owner's rule: Dropped = On hold > Completed = Rewatching > Watching > Planned. Rewatching is
// "counted as completed" and on hold as dropped, so those pairs rank equal; a tie keeps the exact
// label of the newer entry.
import type { LibraryCategory, TrackerStatus } from "@shared/types";

const STATUS_RANK: Record<TrackerStatus, number> = {
  planned: 0,
  watching: 1,
  completed: 2,
  rewatching: 2,
  dropped: 3,
  on_hold: 3,
};

export function statusRank(status: TrackerStatus | null | undefined): number {
  return status ? STATUS_RANK[status] : -1;
}

const CATEGORY_RANK: Record<LibraryCategory, number> = {
  planned: 0,
  watching: 1,
  completed: 2,
  favorite: 2, // not a status; ranked with completed only so it never wins a status fight
  dropped: 3,
  on_hold: 3,
};

export function categoryRank(category: LibraryCategory | null | undefined): number {
  return category ? CATEGORY_RANK[category] : -1;
}

/**
 * The status a bulk write may use. Rewatching is never written: Shikimori resets episodes for it,
 * and the owner treats it as completed anyway.
 */
export function statusToWrite(status: TrackerStatus): TrackerStatus {
  return status === "rewatching" ? "completed" : status;
}

const CATEGORY_TO_STATUS: Partial<Record<LibraryCategory, TrackerStatus>> = {
  watching: "watching",
  planned: "planned",
  completed: "completed",
  dropped: "dropped",
  on_hold: "on_hold",
};

/** The status a library category stands for; null for "favourite", which is not a status. */
export function statusOfCategory(category: LibraryCategory | null | undefined): TrackerStatus | null {
  return category ? CATEGORY_TO_STATUS[category] ?? null : null;
}
