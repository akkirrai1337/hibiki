// The last list each tracker gave, kept on disk. Lists live on someone else's server and change
// slowly: keeping them means a restart (or coming back to the screen) shows the list at once and
// asks the service nothing until it is actually old, or the person asks for a refresh.
//
// SQLite keys separate accounts even during sign-in changes.
import type { TrackerEntryChange, TrackerId, TrackerListEntry } from "@shared/types";
import { clearMetadata, readMetadata, writeMetadata } from "../metadata";
import { loadSession } from "./session";
import { logger } from "../logger";
import { getPlatform } from "../platform";

export interface CachedList {
  /** LIST_CACHE_FORMAT when written: a list saved in another shape is read again from the service. */
  format?: number;
  fetchedAt: number;
  /** Whose list it is: a list cached for another account is no list at all. */
  userId: number;
  entries: TrackerListEntry[];
}

/** Raised when what an entry holds changes (2: grid-sized covers), so an old file is not shown. */
export const LIST_CACHE_FORMAT = 2;

/** Half a day: a list edited on the site shows here by then - or at once with a refresh. */
export const LIST_CACHE_TTL_MS = 12 * 60 * 60 * 1000;

function listsDir(): string {
  const { files, paths } = getPlatform();
  return files.join(paths.userData, "tracking", "lists");
}

function cacheFile(tracker: TrackerId): string {
  return getPlatform().files.join(listsDir(), `${tracker}.json`);
}

/** Pure, so the policy is tested without a filesystem. */
export function isFresh(cached: CachedList | null, userId: number, now = Date.now()): cached is CachedList {
  return cached !== null && cached.userId === userId && now - cached.fetchedAt >= 0 && now - cached.fetchedAt < LIST_CACHE_TTL_MS;
}

export async function readListCache(tracker: TrackerId, userId: number): Promise<CachedList | null> {
  // An expired copy is still useful when the service is unreachable.
  const parsed = (await readMetadata<CachedList>("list:" + tracker, "entries", String(userId), true))?.value;
  if (parsed?.format !== LIST_CACHE_FORMAT || parsed.userId !== userId || !Array.isArray(parsed.entries)) return null;
  return parsed;
}

// Serialize patches so concurrent saves cannot lose one another.
const listOps = new Map<TrackerId, Promise<unknown>>();

function inOrder<T>(tracker: TrackerId, op: () => Promise<T>): Promise<T> {
  const run = (listOps.get(tracker) ?? Promise.resolve()).catch(() => undefined).then(op);
  listOps.set(tracker, run);
  void run.catch(() => undefined).finally(() => {
    if (listOps.get(tracker) === run) listOps.delete(tracker);
  });
  return run;
}

/** Stores a fetched list - unless `generation` (taken when the fetch began) is no longer current:
 * something wrote to the list since, and this answer is older than what the cache should say. */
export function writeListCache(tracker: TrackerId, userId: number, entries: TrackerListEntry[], generation = listGeneration(tracker)): Promise<void> {
  return inOrder(tracker, async () => {
    if (listGeneration(tracker) !== generation) return;
    await storeList(tracker, { format: LIST_CACHE_FORMAT, fetchedAt: Date.now(), userId, entries });
  });
}

function storeList(tracker: TrackerId, list: CachedList) {
  return writeMetadata("list:" + tracker, "entries", list, list.fetchedAt + LIST_CACHE_TTL_MS - Date.now(), String(list.userId));
}

// A fetch that started before a write must not store its older answer after it. Whoever knows the
// list changed calls dropListCache, which also moves the generation on; a fetch stores its answer
// only while the generation it started with is still current.
const generations = new Map<TrackerId, number>();

export function listGeneration(tracker: TrackerId): number {
  return generations.get(tracker) ?? 0;
}

export function dropListCache(tracker: TrackerId): Promise<void> {
  generations.set(tracker, listGeneration(tracker) + 1);
  return inOrder(tracker, async () => {
    const { files } = getPlatform();
    try {
      await clearMetadata("link:" + tracker);
      await clearMetadata("list:" + tracker);
      // Remove any legacy JSON file on sign-out as well.
      if (files && await files.exists(cacheFile(tracker))) await files.remove(cacheFile(tracker));
    } catch (error) {
      logger.warn("tracking", `${tracker} list cache not removed: ${String(error)}`);
    }
  });
}

/** `entries` with one entry changed as it was just saved; null when the entry is not among them. */
export function patchedEntries(entries: TrackerListEntry[], mediaId: number, change: TrackerEntryChange, now = Date.now()): TrackerListEntry[] | null {
  const index = entries.findIndex((entry) => entry.mediaId === mediaId);
  if (index < 0) return null;
  const entry = entries[index];
  const patched: TrackerListEntry = {
    ...entry,
    ...(change.status !== undefined ? { status: change.status } : {}),
    ...(change.progress !== undefined ? { progress: change.progress } : {}),
    // 0 clears a score, as the services take it.
    ...(change.score !== undefined ? { score: change.score > 0 ? change.score : null } : {}),
    updatedAt: now,
  };
  return entries.map((current, i) => (i === index ? patched : current));
}

/**
 * The stored list with a just-saved change written in, instead of asking the service again: right
 * after a write, MyAnimeList can still answer with the list as it was. Fetches already on their way
 * are not stored. False when there is no list to patch or the entry is not on it - the caller then
 * drops the list instead.
 */
export function patchListCache(tracker: TrackerId, mediaId: number, change: TrackerEntryChange): Promise<boolean> {
  generations.set(tracker, listGeneration(tracker) + 1);
  return inOrder(tracker, async () => {
    const user = (await loadSession(tracker)).user;
    if (!user) return false;
    const cached = await readListCache(tracker, user.id);
    const entries = cached && patchedEntries(cached.entries, mediaId, change);
    if (!cached || !entries) return false;
    return storeList(tracker, { ...cached, entries });
  });
}

/**
 * A write to an entry went through - by hand or on the app's own: the stored list takes it, or is
 * dropped when it cannot (the entry was not on it). Either way it never again shows the entry as it
 * was before, which an edit would then be made from.
 */
export async function recordEntryWrite(tracker: TrackerId, mediaId: number, change: TrackerEntryChange): Promise<void> {
  const user = (await loadSession(tracker)).user;
  if (user) await clearMetadata("link:" + tracker, String(mediaId), String(user.id));
  if (!(await patchListCache(tracker, mediaId, change))) await dropListCache(tracker);
}
