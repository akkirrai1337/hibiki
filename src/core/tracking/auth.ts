// Signing in to a tracker whose OAuth is the authorization-code flow (Shikimori, MyAnimeList):
// what the user sees is a browser, what comes back is a hibiki://...-auth link. This is the part
// every such tracker shares; the provider knows the URLs and what the token call looks like.
//
// The session file holds the sign-in in flight (state, PKCE verifier, when it started), because
// Android may end the app while the browser is in front. Refreshing is single-flight per tracker:
// MAL rotates its refresh token, so two concurrent refreshes could revoke each other and sign the
// user out for a month.
import type { TrackerAccount, TrackerId } from "@shared/types";
import { IPC } from "@shared/ipc";
import { logger } from "../logger";
import { getPlatform } from "../platform";
import type { TrackerProvider } from "./provider";
import { dropListCache } from "./listCache";
import { loadSession, saveSession } from "./session";

/** A sign-in link older than this is refused: it may be one someone else crafted. */
const SIGN_IN_WINDOW_MS = 15 * 60 * 1000;
/** Refresh this long before the access token runs out, so a request is never sent with a dead one. */
const REFRESH_MARGIN_MS = 60 * 1000;

/** Hex keeps it readable in a URL and needs no base64 helper in either host. */
export function randomToken(bytes = 32): string {
  const values = new Uint8Array(bytes);
  crypto.getRandomValues(values);
  return Array.from(values, (value) => value.toString(16).padStart(2, "0")).join("");
}

function emitChanged(tracker: TrackerId): void {
  logger.debug("tracking", `${tracker} session changed`);
  getPlatform().events.emit(IPC.trackingChanged, tracker);
}

export async function beginSignIn(tracker: TrackerId, provider: TrackerProvider, inApp = false): Promise<void> {
  if (!provider.configured()) throw new Error(`This build has no ${provider.name} client id`);
  const state = randomToken(16);
  // Always made; a provider that does not use PKCE simply leaves it out of both URLs.
  const verifier = randomToken(32);
  const session = await loadSession(tracker);
  await saveSession(tracker, { ...session, pendingSince: Date.now(), pendingState: state, pendingVerifier: verifier, signInError: null });
  logger.info("tracking", `${provider.name} sign-in started in the browser`);
  const app = getPlatform().app;
  // In-app window when asked for (and available); the system browser everywhere else.
  if (inApp && app.openSignIn) {
    const redirect = await app.openSignIn(provider.authorizeUrl(state, verifier), provider.redirectUri);
    if (redirect) await completeSignIn(tracker, provider, redirect);
    else logger.info("tracking", `${provider.name} sign-in window closed`);
    return;
  }
  await app.openExternal(provider.authorizeUrl(state, verifier));
}

/** Finishes a sign-in from the redirect the browser handed to the app. Never throws: the outcome
 * is in the account (user, or signInError) and announced through tracking:changed. */
export async function completeSignIn(tracker: TrackerId, provider: TrackerProvider, url: string): Promise<void> {
  const redirect = provider.parseRedirect(url);
  if (!redirect) return;
  const session = await loadSession(tracker);
  logger.info("tracking", `${provider.name} sign-in redirect received (${redirect.kind === "error" ? "with an error" : "with an answer"})`);

  const fail = async (error: string) => {
    logger.warn("tracking", `${provider.name} sign-in failed: ${error}`);
    await saveSession(tracker, { ...session, pendingSince: null, pendingState: null, pendingVerifier: null, signInError: error });
    emitChanged(tracker);
  };

  if (!session.pendingSince || Date.now() - session.pendingSince > SIGN_IN_WINDOW_MS) {
    await fail("no sign-in was started from this app");
    return;
  }
  if (redirect.kind === "error") {
    await fail(redirect.error);
    return;
  }
  if (redirect.kind === "code" && session.pendingState != null && redirect.state !== session.pendingState) {
    await fail("the answer does not belong to this sign-in");
    return;
  }
  try {
    const tokens = redirect.kind === "code"
      ? await provider.exchangeCode(redirect.code, session.pendingVerifier ?? null)
      : { accessToken: redirect.accessToken, expiresAt: redirect.expiresAt };
    const user = await provider.viewer(tokens.accessToken);
    await saveSession(tracker, {
      accessToken: tokens.accessToken,
      refreshToken: tokens.refreshToken,
      expiresAt: tokens.expiresAt,
      user,
      needsSignIn: false,
      pendingSince: null,
      pendingState: null,
      pendingVerifier: null,
      signInError: null,
    });
    logger.info("tracking", `${provider.name} signed in as ${user.name}`);
    // A new account starts with no list from disk.
    await dropListCache(tracker);
    emitChanged(tracker);
  } catch (error) {
    await fail(error instanceof Error ? error.message : String(error));
  }
}

const refreshing = new Map<TrackerId, Promise<string | null>>();

function refresh(tracker: TrackerId, provider: TrackerProvider): Promise<string | null> {
  const running = refreshing.get(tracker);
  if (running) return running;

  const run = (async () => {
    const session = await loadSession(tracker);
    if (!session.refreshToken) {
      await saveSession(tracker, { ...session, needsSignIn: true });
      emitChanged(tracker);
      return null;
    }
    try {
      const tokens = await provider.refreshTokens(session.refreshToken);
      // Re-read: the token may have been rotated while the request was in flight.
      const latest = await loadSession(tracker);
      await saveSession(tracker, {
        ...latest,
        accessToken: tokens.accessToken,
        refreshToken: tokens.refreshToken ?? session.refreshToken,
        expiresAt: tokens.expiresAt,
        needsSignIn: false,
      });
      logger.info("tracking", `${provider.name} access token refreshed`);
      return tokens.accessToken;
    } catch (error) {
      logger.warn("tracking", `${provider.name} refresh failed, sign-in needed: ${error instanceof Error ? error.message : String(error)}`);
      // Another refresh may have won the race and stored a new token meanwhile: never overwrite it
      // with the old session this attempt started from.
      const latest = await loadSession(tracker);
      if (!latest.needsSignIn && latest.accessToken && latest.accessToken !== session.accessToken) return latest.accessToken;
      await saveSession(tracker, { ...latest, needsSignIn: true });
      emitChanged(tracker);
      return null;
    } finally {
      refreshing.delete(tracker);
    }
  })();
  refreshing.set(tracker, run);
  return run;
}

/** The token to send, refreshed when it is about to run out; null when signed out or refused. */
export async function activeToken(tracker: TrackerId, provider: TrackerProvider): Promise<string | null> {
  const session = await loadSession(tracker);
  if (!session.accessToken || session.needsSignIn) return null;
  if (session.expiresAt == null || session.expiresAt - REFRESH_MARGIN_MS > Date.now()) return session.accessToken;
  return refresh(tracker, provider);
}

export async function getAccount(tracker: TrackerId, provider: TrackerProvider): Promise<TrackerAccount> {
  const session = await loadSession(tracker);
  return {
    tracker,
    configured: provider.configured(),
    user: session.user ?? null,
    expiresAt: session.expiresAt ?? null,
    // Expiry alone is not a reason to ask: a refresh token can renew it silently.
    needsSignIn: Boolean(session.needsSignIn),
    signInError: session.signInError ?? null,
  };
}

export async function signOut(tracker: TrackerId): Promise<void> {
  // Links stay: they describe titles, not the account.
  await saveSession(tracker, {});
  logger.info("tracking", `${tracker} signed out`);
  emitChanged(tracker);
}

/** A request was refused for the token: keep the account on screen, asking to sign in again. */
export async function markSignInNeeded(tracker: TrackerId): Promise<void> {
  const session = await loadSession(tracker);
  if (session.needsSignIn) return;
  await saveSession(tracker, { ...session, needsSignIn: true });
  emitChanged(tracker);
}
