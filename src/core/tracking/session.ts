// One tracker's session, kept on disk between launches: the token and whose it is, the refresh token
// where the service hands one out, and the sign-in waiting for the browser to come back.
//
// Every tracker has its own file (tracking/<tracker>.json) and its own entry in memory, so two
// accounts never read each other's. The file is encrypted through secureStore where it exists;
// tokens are never logged.
import type { TrackerAccount, TrackerId } from "@shared/types";
import { clearMetadata } from "../metadata";
import { logger } from "../logger";
import { getPlatform } from "../platform";

export interface TrackerSession {
  accessToken?: string;
  /** MyAnimeList and Shikimori hand one out (and rotate it); AniList has none. */
  refreshToken?: string;
  expiresAt?: number | null;
  user?: TrackerAccount["user"];
  /** Set when the service refused the token: the account stays shown, asking to sign in again. */
  needsSignIn?: boolean;
  /** When a sign-in was started here. Kept on disk: Android may end the app while the browser is in
   * front. AniList echoes no state back, so for it this is what tells a redirect this app asked for
   * from a hibiki://anilist-auth link someone else crafted. */
  pendingSince?: number | null;
  /** OAuth state and PKCE verifier of the code-flow sign-in in flight; AniList has neither. */
  pendingState?: string | null;
  pendingVerifier?: string | null;
  signInError?: string | null;
  /** The person turned syncing off: the app writes nothing to the account on its own. Kept across
   * signing out and in - it is a choice about this app, not about one sign-in. */
  syncOff?: boolean;
  /** When the app last wrote something to this account on its own. */
  lastSentAt?: number;
}

const ENCRYPTED_PREFIX = "enc:";
const sessions = new Map<TrackerId, TrackerSession>();

function sessionFile(tracker: TrackerId): string {
  const { files, paths } = getPlatform();
  return files.join(paths.userData, "tracking", `${tracker}.json`);
}

// The read of a tracker's file in flight: callers at the same moment share it, so a change made
// while it runs is not replaced by what the file held.
const loading = new Map<TrackerId, Promise<TrackerSession>>();

export function loadSession(tracker: TrackerId): Promise<TrackerSession> {
  const cached = sessions.get(tracker);
  if (cached) return Promise.resolve(cached);
  let pending = loading.get(tracker);
  if (!pending) {
    pending = readSession(tracker).finally(() => loading.delete(tracker));
    loading.set(tracker, pending);
  }
  return pending;
}

async function readSession(tracker: TrackerId): Promise<TrackerSession> {
  const { files, secureStore } = getPlatform();
  let session: TrackerSession = {};
  try {
    if (await files.exists(sessionFile(tracker))) {
      const raw = await files.readText(sessionFile(tracker));
      const json = raw.startsWith(ENCRYPTED_PREFIX) ? await secureStore.decrypt(raw.slice(ENCRYPTED_PREFIX.length)) : raw;
      session = JSON.parse(json) as TrackerSession;
    }
  } catch (error) {
    logger.warn("tracking", `${tracker} session unreadable, signed out: ${String(error)}`);
  }
  // A sign-in saved while the file was read is newer than the file.
  const saved = sessions.get(tracker);
  if (saved) return saved;
  sessions.set(tracker, session);
  return session;
}

// Disk writes of one tracker's session go one after another, each writing what memory holds when
// its turn comes - so the file always ends up as the latest state, never an older copy written last.
const writes = new Map<TrackerId, Promise<void>>();

function persist(tracker: TrackerId): Promise<void> {
  const run = (writes.get(tracker) ?? Promise.resolve()).catch(() => undefined).then(() => writeSessionFile(tracker, sessions.get(tracker) ?? {}));
  writes.set(tracker, run);
  void run.catch(() => undefined).finally(() => {
    if (writes.get(tracker) === run) writes.delete(tracker);
  });
  return run;
}

async function writeSessionFile(tracker: TrackerId, session: TrackerSession): Promise<void> {
  const { files, secureStore, paths } = getPlatform();
  await files.mkdir(files.join(paths.userData, "tracking"));
  const json = JSON.stringify(session);
  let payload = json;
  try {
    if (await secureStore.isAvailable()) payload = ENCRYPTED_PREFIX + (await secureStore.encrypt(json));
  } catch (error) {
    logger.warn("tracking", `${tracker} session saved unencrypted: ${String(error)}`);
  }
  await files.writeText(sessionFile(tracker), payload);
}

/** Replaces the whole session - a sign-in finished, a sign-out. */
export async function saveSession(tracker: TrackerId, session: TrackerSession): Promise<void> {
  sessions.set(tracker, session);
  await Promise.all([persist(tracker), clearMetadata("link:" + tracker), clearMetadata("list:" + tracker)]);
}

/** Applies `change` to the session as it is now. The merge happens with nothing awaited between
 * reading and setting, so two changes at once (a refresh, syncing turned off) both stay. */
export async function updateSession(tracker: TrackerId, change: Partial<TrackerSession>): Promise<TrackerSession> {
  await loadSession(tracker);
  const next = { ...(sessions.get(tracker) ?? {}), ...change };
  sessions.set(tracker, next);
  await persist(tracker);
  return next;
}

// Which sign-in a piece of work began under. A sign-in or sign-out moves it on, and work begun before
// (a request that gets refused and retried, a token refresh) then never acts on the new session: it
// must not send the old account's change with the new account's token, nor store the old account's
// tokens over the new ones.
const epochs = new Map<TrackerId, number>();

export function sessionEpoch(tracker: TrackerId): number {
  return epochs.get(tracker) ?? 0;
}

export function newSessionEpoch(tracker: TrackerId): void {
  epochs.set(tracker, sessionEpoch(tracker) + 1);
}
