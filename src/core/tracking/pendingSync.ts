// Pushes to a tracker that did not get through - no network, the service down, a lookup that
// failed - are kept and made again while the app runs: at start, then on a growing interval. The
// person does not have to open the title for its status to arrive (a finished episode would catch
// up there, a category picked here would not).
//
// One item per tracker, account and title, kept on disk (tracking/pending.json) so a restart does not lose
// it. An item holds the category to send, if one was picked; it is dropped when the library has
// moved on to another category since (that change made its own push), the title left the library,
// or the push finally went through. A refused sign-in or syncing turned off are no failures to
// retry: the push decided on its own to send nothing.
//
// An item belongs to the account it was made under and waits for that one to be signed in: another
// account signed in meanwhile never gets it.
import type { LibraryCategory, TrackerId } from "@shared/types";
import { logger } from "../logger";
import { getPlatform } from "../platform";
import { loadSession } from "./session";

export interface PendingPush {
  tracker: TrackerId;
  /** The account's id on the service. */
  userId: number;
  sourceId: string;
  animeId: string;
  /** The category picked when the push failed; null for episodes only. */
  category: LibraryCategory | null;
  /** The title left favourites here, and the service may not know it yet. */
  leftFavourites?: boolean;
  failures: number;
  nextAt: number;
  /** Why the last try failed. */
  error?: string;
}

/** After 1, 2, 3... failures: wait this long before the next try. */
const BACKOFF_MS = [30_000, 2 * 60_000, 10 * 60_000, 30 * 60_000, 60 * 60_000];
const TICK_MS = 30_000;
/** Given up after this long of failing: the next change of the title starts afresh anyway. */
const GIVE_UP_AFTER = 50;

const items = new Map<string, PendingPush>();
/** The one read of the file at start: every caller waits for the same one, so nothing written
 * meanwhile is put on disk over what the file held. */
let loading: Promise<void> | null = null;
let writing: Promise<void> = Promise.resolve();

const keyOf = (tracker: TrackerId, userId: number, sourceId: string, animeId: string) => `${tracker}:${userId}:${sourceId}/${animeId}`;

function pendingFile(): string {
  const { files, paths } = getPlatform();
  return files.join(paths.userData, "tracking", "pending.json");
}

function load(): Promise<void> {
  loading ??= readFile();
  return loading;
}

async function readFile(): Promise<void> {
  const { files } = getPlatform();
  try {
    if (!(await files.exists(pendingFile()))) return;
    const parsed = JSON.parse(await files.readText(pendingFile())) as PendingPush[];
    if (Array.isArray(parsed)) {
      // Kept by a version that did not say whose they were: nobody's now, as they could be anyone's.
      const owned = parsed.filter((item) => item?.tracker && item.sourceId && item.animeId && typeof item.userId === "number");
      if (owned.length < parsed.length) logger.info("tracking", `${parsed.length - owned.length} pending push(es) without an account dropped`);
      for (const item of owned) items.set(keyOf(item.tracker, item.userId, item.sourceId, item.animeId), item);
    }
  } catch (error) {
    logger.warn("tracking", `pending pushes unreadable, dropped: ${String(error)}`);
  }
}

function persist(): Promise<void> {
  const snapshot = JSON.stringify([...items.values()]);
  writing = writing.catch(() => undefined).then(async () => {
    const { files, paths } = getPlatform();
    try {
      await files.mkdir(files.join(paths.userData, "tracking"));
      await files.writeText(pendingFile(), snapshot);
    } catch (error) {
      logger.warn("tracking", `pending pushes not saved: ${String(error)}`);
    }
  });
  return writing;
}

/** A push failed: kept to be made again. A category already waiting stays unless a newer one came. */
export async function pushFailed(tracker: TrackerId, userId: number, sourceId: string, animeId: string, category: LibraryCategory | null, leftFavourites = false, error?: string): Promise<void> {
  await load();
  const key = keyOf(tracker, userId, sourceId, animeId);
  const existing = items.get(key);
  const failures = (existing?.failures ?? 0) + 1;
  if (failures > GIVE_UP_AFTER) {
    items.delete(key);
    logger.warn("tracking", `${sourceId}/${animeId}: ${tracker} push given up after ${GIVE_UP_AFTER} tries`);
  } else {
    items.set(key, {
      tracker,
      userId,
      sourceId,
      animeId,
      category: category ?? existing?.category ?? null,
      leftFavourites: category !== "favorite" && (leftFavourites || existing?.leftFavourites === true),
      failures,
      nextAt: Date.now() + BACKOFF_MS[Math.min(failures, BACKOFF_MS.length) - 1],
      ...(error ? { error } : {}),
    });
  }
  await persist();
}

/** A push went through: what it covered is no longer waiting. One for episodes only leaves a
 * category waiting - that is still to be sent. */
export async function pushDone(tracker: TrackerId, userId: number, sourceId: string, animeId: string, category: LibraryCategory | null): Promise<void> {
  await load();
  const key = keyOf(tracker, userId, sourceId, animeId);
  const existing = items.get(key);
  if (!existing) return;
  if (existing.category !== null && category === null) return;
  items.delete(key);
  await persist();
}

/** Whether a push still waiting was to take the title out of the account's favourites. */
export async function leavingFavourites(tracker: TrackerId, userId: number, sourceId: string, animeId: string): Promise<boolean> {
  await load();
  return items.get(keyOf(tracker, userId, sourceId, animeId))?.leftFavourites === true;
}

/** The pushes due now of the accounts signed in, taken off the list - the push itself puts one back if it fails again. */
export async function takeDue(now = Date.now()): Promise<PendingPush[]> {
  await load();
  const due: PendingPush[] = [];
  for (const item of [...items.values()].filter((candidate) => candidate.nextAt <= now)) {
    const session = await loadSession(item.tracker);
    if (session.accessToken && session.user?.id === item.userId) due.push(item);
  }
  if (due.length === 0) return [];
  // Kept until the push says how it went: pushFailed raises the count, pushDone removes it.
  for (const item of due) item.nextAt = now + BACKOFF_MS[BACKOFF_MS.length - 1];
  await persist();
  return due;
}

/** What of the account's still waits, when it is tried next and why it did not go. */
export async function pendingStatus(tracker: TrackerId, userId: number): Promise<{ pending: number; nextAt: number | null; error: string | null }> {
  await load();
  const own = [...items.values()].filter((item) => item.tracker === tracker && item.userId === userId).sort((a, b) => a.nextAt - b.nextAt);
  return { pending: own.length, nextAt: own[0]?.nextAt ?? null, error: own.find((item) => item.error)?.error ?? null };
}

let timer: ReturnType<typeof setInterval> | null = null;
let tick: () => Promise<void> = async () => undefined;

/** Tries everything waiting for `tracker` again right away, whatever its turn. */
export async function retryPendingNow(tracker: TrackerId): Promise<void> {
  await load();
  for (const item of items.values()) if (item.tracker === tracker) item.nextAt = 0;
  await tick();
}

/** Starts making the waiting pushes again, at once and then every half a minute (each item at its
 * own pace). Once per app run; the host's API factory calls it. */
export function startPendingRetries(retry: (item: PendingPush) => void | Promise<void>): void {
  if (timer) return;
  tick = () =>
    takeDue()
      .then(async (due) => {
        if (due.length > 0) logger.info("tracking", `retrying ${due.length} push(es) that did not get through`);
        // Done once each is on its way, not once it is through.
        await Promise.all(due.map(retry));
      })
      .catch((error: unknown) => logger.warn("tracking", `pending pushes not retried: ${String(error)}`));
  const first = setTimeout(() => void tick(), 5_000);
  timer = setInterval(() => void tick(), TICK_MS);
  // Never what keeps a process alive (tests, a host shutting down).
  (first as { unref?: () => void }).unref?.();
  (timer as { unref?: () => void }).unref?.();
}

/** For tests: an empty list, or with `unread` one the file is still to be read into. */
export function resetPendingForTests({ unread = false } = {}): void {
  items.clear();
  loading = unread ? null : Promise.resolve();
}
