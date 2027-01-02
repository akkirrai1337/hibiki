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
const MAX_BACKOFF_MS = 60 * 60_000;
const BACKOFF_MS = [30_000, 2 * 60_000, 10 * 60_000, 30 * 60_000];
const TICK_MS = 30_000;
/** Given up after this long of failing: the next change of the title starts afresh anyway. */
const GIVE_UP_AFTER = 50;

const items = new Map<string, PendingPush>();
const previousProfile = new Map<string, PendingPush>();
let restoringProfile = false;
const inFlight = new Set<PendingPush>();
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
    const parsed = JSON.parse(await files.readText(pendingFile())) as Array<PendingPush & { heldAfterRestore?: true }>;
    if (Array.isArray(parsed)) {
      // Kept by a version that did not say whose they were: nobody's now, as they could be anyone's.
      const owned = parsed.filter((item) => item?.tracker && item.sourceId && item.animeId && typeof item.userId === "number");
      if (owned.length < parsed.length) logger.info("tracking", `${parsed.length - owned.length} pending push(es) without an account dropped`);
      for (const { heldAfterRestore, ...item } of owned) {
        (heldAfterRestore === true ? previousProfile : items).set(keyOf(item.tracker, item.userId, item.sourceId, item.animeId), item);
      }
    }
  } catch (error) {
    logger.warn("tracking", `pending pushes unreadable, dropped: ${String(error)}`);
  }
}

function persist(required = false): Promise<void> {
  const snapshot = JSON.stringify([...items.values(), ...[...previousProfile.values()].map((item) => ({ ...item, heldAfterRestore: true }))]);
  const next = writing.then(async () => {
    const { files, paths, kind } = getPlatform();
    const file = pendingFile();
    await files.mkdir(files.join(paths.userData, "tracking"));
    if (kind === "android") {
      await files.writeText(file, snapshot);
    } else {
      await files.writeText(`${file}.new`, snapshot);
      await files.rename(`${file}.new`, file);
    }
  });
  writing = next.catch((error: unknown) => logger.warn("tracking", `pending pushes not saved: ${String(error)}`));
  return required ? next : writing;
}

export const pendingPushesAllowed = () => !restoringProfile;

/** Freeze the old queue on disk before replacing the profile. The returned callback is for rollback. */
export async function holdPendingPushesForRestore(): Promise<() => Promise<void>> {
  if (restoringProfile) throw new Error("A profile restore is already in progress");
  restoringProfile = true;
  await load();
  const active = [...items];
  const held = new Map(previousProfile);
  const rollback = async () => {
    previousProfile.clear();
    for (const [key, item] of held) previousProfile.set(key, item);
    for (const [key, item] of active) items.set(key, item);
    try {
      if (active.length > 0) await persist(true);
    } finally {
      restoringProfile = false;
    }
  };
  try {
    for (const [key, item] of active) previousProfile.set(key, item);
    items.clear();
    if (active.length > 0) await persist(true);
  } catch (error) {
    await rollback().catch(() => undefined);
    throw error;
  }
  return rollback;
}

export async function heldPendingAccounts(tracker: TrackerId): Promise<Array<{ userId: number; count: number }>> {
  await load();
  const accounts = new Map<number, number>();
  for (const item of previousProfile.values()) {
    if (item.tracker === tracker) accounts.set(item.userId, (accounts.get(item.userId) ?? 0) + 1);
  }
  return [...accounts].map(([userId, count]) => ({ userId, count }));
}

export async function resolveHeldPushes(tracker: TrackerId, accountId: number, recalculate?: (item: PendingPush) => Promise<LibraryCategory | null | undefined>): Promise<void> {
  await load();
  if (restoringProfile) return;
  const matching = [...previousProfile].filter(([, item]) => item.tracker === tracker && item.userId === accountId);
  const categories = recalculate ? await Promise.all(matching.map(async ([, item]) => recalculate(item))) : [];
  if (restoringProfile) return;
  const released: PendingPush[] = [];
  for (const [index, [key, item]] of matching.entries()) {
    if (previousProfile.get(key) !== item) continue;
    const category = categories[index];
    if (category !== undefined && !items.has(key)) {
      const next = { ...item, category, leftFavourites: false, failures: 0, nextAt: 0 };
      items.set(key, next);
      released.push(next);
      inFlight.add(next);
    }
    previousProfile.delete(key);
  }
  try {
    await persist(true);
  } catch (error) {
    for (const item of released) {
      const key = keyOf(item.tracker, item.userId, item.sourceId, item.animeId);
      if (items.get(key) === item) items.delete(key);
    }
    for (const [key, item] of matching) if (!previousProfile.has(key)) previousProfile.set(key, item);
    throw error;
  } finally {
    for (const item of released) inFlight.delete(item);
  }
  if (released.length > 0) void tick();
}

/** A push failed: kept to be made again. A category already waiting stays unless a newer one came. */
export async function pushFailed(tracker: TrackerId, userId: number, sourceId: string, animeId: string, category: LibraryCategory | null, leftFavourites = false, error?: string, retry?: PendingPush): Promise<void> {
  await load();
  if (restoringProfile) return;
  const key = keyOf(tracker, userId, sourceId, animeId);
  const existing = items.get(key);
  if (retry && existing !== retry) return;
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
      nextAt: Date.now() + (BACKOFF_MS[failures - 1] ?? MAX_BACKOFF_MS),
      ...(error ? { error } : {}),
    });
  }
  await persist();
}

/** A push went through: what it covered is no longer waiting. One for episodes only leaves a
 * category waiting - that is still to be sent. */
export async function pushDone(tracker: TrackerId, userId: number, sourceId: string, animeId: string, category: LibraryCategory | null, covered?: PendingPush | "latest"): Promise<void> {
  await load();
  if (restoringProfile) return;
  const key = keyOf(tracker, userId, sourceId, animeId);
  const existing = items.get(key);
  if (!existing) return;
  if (covered && covered !== "latest" && existing !== covered) return;
  if (existing.category !== null && (category === null || (covered !== "latest" && existing.category !== category))) return;
  items.delete(key);
  await persist();
}

export function isCurrentPending(item: PendingPush): boolean {
  return items.get(keyOf(item.tracker, item.userId, item.sourceId, item.animeId)) === item;
}

/** Whether a push still waiting was to take the title out of the account's favourites. */
export async function leavingFavourites(tracker: TrackerId, userId: number, sourceId: string, animeId: string): Promise<boolean> {
  await load();
  return items.get(keyOf(tracker, userId, sourceId, animeId))?.leftFavourites === true;
}

/** The pushes due now of the accounts signed in, taken off the list - the push itself puts one back if it fails again. */
export async function takeDue(now = Date.now(), claim = false): Promise<PendingPush[]> {
  await load();
  if (restoringProfile) return [];
  const due: PendingPush[] = [];
  for (const item of [...items.values()].filter((candidate) => candidate.nextAt <= now)) {
    const session = await loadSession(item.tracker).catch(() => null);
    const key = keyOf(item.tracker, item.userId, item.sourceId, item.animeId);
    if (restoringProfile || items.get(key) !== item || item.nextAt > now || inFlight.has(item)) continue;
    if (session?.accessToken && session.user?.id === item.userId) {
      item.nextAt = now + MAX_BACKOFF_MS;
      if (claim) inFlight.add(item);
      due.push(item);
    }
  }
  if (due.length === 0) return [];
  // Kept until the push says how it went: pushFailed raises the count, pushDone removes it.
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
  for (const item of items.values()) if (item.tracker === tracker && !inFlight.has(item)) item.nextAt = 0;
  await tick();
}

/** Starts making the waiting pushes again, at once and then every half a minute (each item at its
 * own pace). Once per app run; the host's API factory calls it. */
export function startPendingRetries(retry: (item: PendingPush) => void | Promise<void>): void {
  if (timer) return;
  tick = () =>
    takeDue(Date.now(), true)
      .then(async (due) => {
        if (due.length > 0) logger.info("tracking", `retrying ${due.length} push(es) that did not get through`);
        await Promise.all(due.map(async (item) => {
          try {
            await retry(item);
          } finally {
            inFlight.delete(item);
          }
        }));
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
  previousProfile.clear();
  restoringProfile = false;
  inFlight.clear();
  loading = unread ? null : Promise.resolve();
}
