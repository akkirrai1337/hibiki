// One tracker's session, kept on disk between launches: the token and whose it is, the refresh token
// where the service hands one out, and the sign-in waiting for the browser to come back.
//
// Every tracker has its own file (tracking/<tracker>.json) and its own entry in memory, so two
// accounts never read each other's. The file is encrypted through secureStore where it exists;
// tokens are never logged.
import type { TrackerAccount, TrackerId } from "@shared/types";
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
}

const ENCRYPTED_PREFIX = "enc:";
const sessions = new Map<TrackerId, TrackerSession>();

function sessionFile(tracker: TrackerId): string {
  const { files, paths } = getPlatform();
  return files.join(paths.userData, "tracking", `${tracker}.json`);
}

export async function loadSession(tracker: TrackerId): Promise<TrackerSession> {
  const cached = sessions.get(tracker);
  if (cached) return cached;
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
  sessions.set(tracker, session);
  return session;
}

export async function saveSession(tracker: TrackerId, session: TrackerSession): Promise<void> {
  sessions.set(tracker, session);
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

/** Applies `change` to the session as it is now - read just before writing, so a write made by
 * something else in between (a refresh, a sign-in) is not overwritten with an older copy. */
export async function updateSession(tracker: TrackerId, change: Partial<TrackerSession>): Promise<TrackerSession> {
  const next = { ...(await loadSession(tracker)), ...change };
  await saveSession(tracker, next);
  return next;
}
