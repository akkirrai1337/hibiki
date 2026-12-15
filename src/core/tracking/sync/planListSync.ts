// What a bulk sync between services would write, decided without a network.
//
// The rules are the owner's: progress goes to the maximum and is never lowered (unless explicitly
// asked to make the lists identical), the highest-priority status wins everywhere, and a score is
// copied only into an empty one - or between close ones (at most a point apart) when the source is
// newer - never between two genuinely different ratings.
import type { MergedExternalEntry } from "@shared/externalList";
import type { TrackerEntryChange, TrackerId, TrackerListEntry, TrackerStatus } from "@shared/types";
import { statusRank, statusToWrite } from "./priority";

export type ListSyncReason = "progress" | "status" | "score";

export interface ListSyncAction {
  tracker: TrackerId;
  mediaId: number;
  change: TrackerEntryChange;
  /** Why this row is in the plan, for the preview. */
  reasons: ListSyncReason[];
}

export interface ListSyncOptions {
  /** Overwrite a score even when the two differ by more than a point. Default false. */
  overwriteScores?: boolean;
}

/** The status all services should end up with: the highest priority, the newest on a tie. */
export function winningStatus(sources: TrackerListEntry[], progress: number, episodes: number | null): TrackerStatus | null {
  const known = sources.filter((source) => source.status != null);
  let winner: TrackerStatus | null = null;
  let winnerAt = -1;
  for (const source of known) {
    const rank = statusRank(source.status);
    const at = source.updatedAt ?? 0;
    if (rank > statusRank(winner) || (rank === statusRank(winner) && at > winnerAt)) {
      winner = source.status;
      winnerAt = at;
    }
  }
  // Reaching the last episode means completed - unless the list deliberately says dropped/on hold.
  if (episodes != null && episodes > 0 && progress >= episodes && statusRank(winner) < 2) return "completed";
  return winner;
}

/** Score writes: into an empty score, or between scores at most a point apart, from the newest. */
function scoreWrites(sources: TrackerListEntry[], overwrite: boolean): Map<TrackerListEntry, number> {
  const writes = new Map<TrackerListEntry, number>();
  const rated = sources.filter((source) => source.score != null && source.score > 0);
  if (rated.length === 0) return writes;
  const newest = rated.reduce((a, b) => ((b.updatedAt ?? 0) > (a.updatedAt ?? 0) ? b : a));
  for (const source of sources) {
    if (source === newest || source.score === newest.score) continue;
    const newer = newest.updatedAt == null || source.updatedAt == null || newest.updatedAt >= source.updatedAt;
    if (!newer) continue;
    const empty = source.score == null || source.score === 0;
    const close = source.score != null && Math.abs(source.score - newest.score!) <= 1;
    if (empty || close || overwrite) writes.set(source, newest.score!);
  }
  return writes;
}

export function planListSync(rows: MergedExternalEntry[], options: ListSyncOptions = {}): ListSyncAction[] {
  const actions: ListSyncAction[] = [];
  for (const row of rows) {
    // One service alone has nothing to be synced with.
    if (row.sources.length < 2) continue;
    const status = winningStatus(row.sources, row.progress, row.episodes);
    const scores = scoreWrites(row.sources, options.overwriteScores ?? false);

    for (const source of row.sources) {
      const change: TrackerEntryChange = {};
      const reasons: ListSyncReason[] = [];
      if (row.progress > source.progress) {
        change.progress = row.progress;
        reasons.push("progress");
      }
      if (status != null && status !== source.status) {
        change.status = statusToWrite(status);
        reasons.push("status");
      }
      const score = scores.get(source);
      if (score != null) {
        change.score = score;
        reasons.push("score");
      }
      if (reasons.length > 0) actions.push({ tracker: source.tracker, mediaId: source.mediaId, change, reasons });
    }
  }
  return actions;
}
