// The last list each tracker gave, kept on disk. Lists live on someone else's server and change
// slowly: keeping them means a restart (or coming back to the screen) shows the list at once and
// asks the service nothing until it is actually old, or the person asks for a refresh.
//
// One file per tracker (tracking/lists/<tracker>.json), dropped on sign-in, sign-out and after a
// write, so one account never sees another's list and a save is never followed by the old list.
import type { TrackerId, TrackerListEntry } from "@shared/types";
import { logger } from "../logger";
import { getPlatform } from "../platform";

export interface CachedList {
  fetchedAt: number;
  /** Whose list it is: a list cached for another account is no list at all. */
  userId: number;
  entries: TrackerListEntry[];
}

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

export async function readListCache(tracker: TrackerId): Promise<CachedList | null> {
  const { files } = getPlatform();
  try {
    const file = cacheFile(tracker);
    if (!(await files.exists(file))) return null;
    const parsed = JSON.parse(await files.readText(file)) as Partial<CachedList>;
    if (!Array.isArray(parsed.entries) || typeof parsed.fetchedAt !== "number" || typeof parsed.userId !== "number") return null;
    return parsed as CachedList;
  } catch (error) {
    logger.warn("tracking", `${tracker} list cache unreadable, ignored: ${String(error)}`);
    return null;
  }
}

export async function writeListCache(tracker: TrackerId, userId: number, entries: TrackerListEntry[]): Promise<void> {
  const { files } = getPlatform();
  try {
    await files.mkdir(listsDir());
    await files.writeText(cacheFile(tracker), JSON.stringify({ fetchedAt: Date.now(), userId, entries } satisfies CachedList));
  } catch (error) {
    // A cache that cannot be written is nothing the person needs to hear about.
    logger.warn("tracking", `${tracker} list cache not written: ${String(error)}`);
  }
}

// A fetch that started before a write must not store its older answer after it. Whoever knows the
// list changed calls dropListCache, which also moves the generation on; a fetch stores its answer
// only while the generation it started with is still current.
const generations = new Map<TrackerId, number>();

export function listGeneration(tracker: TrackerId): number {
  return generations.get(tracker) ?? 0;
}

export async function dropListCache(tracker: TrackerId): Promise<void> {
  generations.set(tracker, listGeneration(tracker) + 1);
  const { files } = getPlatform();
  try {
    await files.remove(cacheFile(tracker));
  } catch (error) {
    logger.warn("tracking", `${tracker} list cache not removed: ${String(error)}`);
  }
}
