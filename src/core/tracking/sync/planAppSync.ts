// What one linked title needs between the app and a service, from three states: the app now, the
// service now, and what both were at the last sync. Pure - the caller reads the states from the
// database and the provider.
//
// Progress is never lowered: the maximum wins, pulled into the app or pushed to the service. For
// the category the status priority decides (dropped = on hold > completed > watching > planned);
// on a tie, whoever changed since the last sync wins, and if both changed the app does.
import type { LibraryCategory, TrackerEntryChange, TrackerStatus } from "@shared/types";
import { importedCategory } from "../rules";
import { categoryRank, statusOfCategory } from "./priority";

export interface AppSyncLocal {
  progress: number;
  category: LibraryCategory | null;
}

export interface AppSyncRemote {
  progress: number;
  status: TrackerStatus | null;
  score: number | null;
  updatedAt: number | null;
}

/** The values at the last sync - the base of the three-way comparison. */
export interface AppSyncBase {
  localProgress: number;
  localCategory: LibraryCategory | null;
  remoteProgress: number;
  remoteStatus: TrackerStatus | null;
  syncedAt: number;
}

export type AppSyncReason = "progress" | "status";

export type AppSyncAction =
  | { kind: "push"; change: TrackerEntryChange; reasons: AppSyncReason[] }
  | { kind: "pull"; markWatchedUpTo: number; category: LibraryCategory | null; reasons: AppSyncReason[] };

export function planAppSync(input: { local: AppSyncLocal; remote: AppSyncRemote | null; base: AppSyncBase | null }): AppSyncAction[] {
  const { local, remote, base } = input;
  const push: TrackerEntryChange = {};
  const pushReasons: AppSyncReason[] = [];
  let pullProgress: number | null = null;
  let pullCategory: LibraryCategory | null = null;
  const pullReasons: AppSyncReason[] = [];

  if (remote) {
    if (remote.progress > local.progress) {
      pullProgress = remote.progress;
      pullReasons.push("progress");
    } else if (local.progress > remote.progress) {
      push.progress = local.progress;
      pushReasons.push("progress");
    }
  } else if (local.progress > 0) {
    push.progress = local.progress;
    pushReasons.push("progress");
  }

  // A favourite is a flag, not a status: it leaves the status alone.
  if (local.category !== "favorite") {
    const remoteCategory = remote ? importedCategory(remote.status, false) : null;
    if (local.category !== remoteCategory && (local.category != null || remoteCategory != null)) {
      const localChanged = !base || local.progress !== base.localProgress || local.category !== base.localCategory;
      const remoteChanged = !base || (remote?.progress ?? 0) !== base.remoteProgress || (remote?.status ?? null) !== base.remoteStatus;
      const localRank = categoryRank(local.category);
      const remoteRank = categoryRank(remoteCategory);

      let pushIt: boolean;
      if (localRank !== remoteRank) pushIt = localRank > remoteRank;
      else if (!localChanged && remoteChanged) pushIt = false;
      else pushIt = true;

      if (pushIt) {
        const status = statusOfCategory(local.category);
        if (status) {
          push.status = status;
          pushReasons.push("status");
        }
      } else if (remoteCategory) {
        pullCategory = remoteCategory;
        pullReasons.push("status");
      }
    }
  }

  const actions: AppSyncAction[] = [];
  // Pull first: the app catches up before anything is pushed out again.
  if (pullProgress != null || pullCategory != null) {
    actions.push({ kind: "pull", markWatchedUpTo: pullProgress ?? 0, category: pullCategory, reasons: pullReasons });
  }
  if (Object.keys(push).length > 0) actions.push({ kind: "push", change: push, reasons: pushReasons });
  return actions;
}
