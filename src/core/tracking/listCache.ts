// The last answer from each tracker's list, kept on disk. Lists come from someone else's server
// and change slowly; keeping them means a restart (or a return to the screen) shows the list at
// once and asks the service nothing until it is actually old, or the person asks for a refresh.
//
// Per tracker, and cleared on sign-out and on a new sign-in: a different account on the same
// service must never see the previous one's list.
import type { TrackerId, TrackerListEntry } from "@shared/types";
import { logger } from "../logger";
import { getPlatform } from "../platform";

export interface CachedList {
  fetchedAt: number;
  entries: TrackerListEntry[];
}

/** Half a day: an episode or a status can wait until then - or until the refresh button. */
export const LIST_CACHE_TTL_MS = 12 * 60 * 60 * 1000;

function cacheFile(tracker: TrackerId): string {
  const { files, paths } = getPlatform();
  return files.join(paths.userData, "tracking", "lists", `${tracker}.json`);
}

/** Pure, so the policy is tested without a filesystem. */
export function isFresh(cached: CachedList | null, now = Date.now()): cached is CachedList {
  return cached !== null && now - cached.fetchedAt < LIST_CACHE_TTL_MS;
}

export async function readListCache(tracker: TrackerId): Promise<CachedList | null> {
  const { files } = getPlatform();
  try {
    const file = cacheFile(tracker);
    if (!(await files.exists(file))) return null;
    const parsed = JSON.parse(await files.readText(file)) as CachedList;
    return Array.isArray(parsed.entries) && typeof parsed.fetchedAt === "number" ? parsed : null;
  } catch (error) {
    logger.warn("tracking", `${tracker} list cache unreadable, ignored: ${String(error)}`);
    return null;
  }
}

export async function writeListCache(tracker: TrackerId, entries: TrackerListEntry[]): Promise<void> {
  const { files, paths } = getPlatform();
  try {
    await files.mkdir(files.join(paths.userData, "tracking", "lists"));
    await files.writeText(cacheFile(tracker), JSON.stringify({ fetchedAt: Date.now(), entries } satisfies CachedList));
  } catch (error) {
    // A cache that cannot be written is not an error the person needs to see.
    logger.warn("tracking", `${tracker} list cache not written: ${String(error)}`);
  }
}

export async function clearListCache(tracker: TrackerId): Promise<void> {
  const { files } = getPlatform();
  try {
    await files.remove(cacheFile(tracker));
  } catch (error) {
    logger.warn("tracking", `${tracker} list cache not cleared: ${String(error)}`);
  }
}

// A fetch started before a write must not store its older answer afterwards. Whoever knows the
// list changed (a save, a sign-in/out) calls dropListCache, which bumps the generation; list()
// only writes when its generation is still current.
const generations = new Map<TrackerId, number>();

export function listGeneration(tracker: TrackerId): number {
  return generations.get(tracker) ?? 0;
}

/** Forget the stored list and mark every fetch already in flight as outdated. */
export async function dropListCache(tracker: TrackerId): Promise<void> {
  generations.set(tracker, listGeneration(tracker) + 1);
  await clearListCache(tracker);
}
