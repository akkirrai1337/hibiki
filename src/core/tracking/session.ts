// One tracker's session, kept on disk between launches: the token and what it is for, the refresh
// token where the service hands one out, and the sign-in that is waiting for the browser to come
// back.
//
// Every tracker gets its own file (tracking/<tracker>.json) and its own cache entry, so two
// accounts never read each other's. The file is encrypted through secureStore where it exists;
// tokens are never logged.
import type { TrackerAccount, TrackerId } from "@shared/types";
import { logger } from "../logger";
import { getPlatform } from "../platform";

export interface TrackerSession {
  accessToken?: string;
  /** MAL and Shikimori rotate it; AniList has none. */
  refreshToken?: string;
  expiresAt?: number | null;
  user?: TrackerAccount["user"];
  /** Set when a request was refused: the account stays shown, asking to sign in again. */
  needsSignIn?: boolean;
  /** When a sign-in was started here. Kept on disk: Android may end the app while the browser
   * is in front. */
  pendingSince?: number | null;
  /** OAuth state and PKCE verifier of the sign-in in flight (Shikimori, MAL); AniList has neither. */
  pendingState?: string | null;
  pendingVerifier?: string | null;
  signInError?: string | null;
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
