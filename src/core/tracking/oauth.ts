// Signing in to a tracker whose OAuth is the authorization code flow (Shikimori, MyAnimeList), and
// keeping the token good afterwards. The provider knows the URLs and the shape of the token calls;
// this is the part they share.
//
// What the person sees is a browser - the system one, or a window of the app on the desktop - and
// what comes back is a hibiki://...-auth link carrying a code. The session file holds the sign-in
// in flight (state, PKCE verifier, when it started), because Android may end the app while the
// browser is in front.
//
// Refreshing is single-flight per tracker: MyAnimeList rotates the refresh token on every refresh,
// so two refreshes at once would revoke each other's and sign the person out.
import type { TrackerAccount, TrackerId } from "@shared/types";
import { IPC } from "@shared/ipc";
import { logger } from "../logger";
import { getPlatform } from "../platform";
import { TrackerAuthError, type TrackerProvider } from "./provider";
import { loadSession, saveSession, updateSession, type TrackerSession } from "./session";

/** A redirect arriving later than this after the sign-in began is refused. */
const SIGN_IN_WINDOW_MS = 15 * 60 * 1000;
/** A token this close to running out is refreshed first, so no request goes out with a dead one. */
const REFRESH_MARGIN_MS = 5 * 60 * 1000;

/** Signed out, or signed in but refused: what the account card shows. */
export class TrackerSignedOutError extends Error {
  constructor(provider: TrackerProvider) {
    super(`Not signed in to ${provider.name}`);
    this.name = "TrackerSignedOutError";
  }
}

/** Hex keeps it URL-safe and fits PKCE's verifier alphabet (43-128 characters). */
function randomToken(bytes: number): string {
  const values = new Uint8Array(bytes);
  crypto.getRandomValues(values);
  return Array.from(values, (value) => value.toString(16).padStart(2, "0")).join("");
}

export function emitTrackingChanged(tracker: TrackerId): void {
  getPlatform().events.emit(IPC.trackingChanged, tracker);
}

/**
 * Starts a sign-in. `inApp` opens the service's page in a window of the app where the platform has
 * one (the desktop), and the sign-in finishes when that window reaches the redirect; otherwise the
 * system browser opens and the redirect arrives later as a deep link (completeSignIn).
 */
export async function beginSignIn(tracker: TrackerId, provider: TrackerProvider, inApp: boolean): Promise<void> {
  if (!provider.configured()) throw new Error(`This build has no ${provider.name} client id`);
  const state = randomToken(16);
  const verifier = randomToken(48);
  await updateSession(tracker, { pendingSince: Date.now(), pendingState: state, pendingVerifier: verifier, signInError: null });
  const url = provider.authorizeUrl(state, verifier);
  const app = getPlatform().app;
  if (inApp && app.openSignIn) {
    logger.info("tracking", `${provider.name} sign-in started in an app window`);
    const redirect = await app.openSignIn(url, provider.redirectUri);
    if (redirect) await completeSignIn(tracker, provider, redirect);
    else logger.info("tracking", `${provider.name} sign-in window closed before signing in`);
    return;
  }
  logger.info("tracking", `${provider.name} sign-in started in the browser`);
  await app.openExternal(url);
}

/** Finishes a sign-in from the redirect. Never throws: the outcome is in the account (a user, or
 * signInError) and announced through tracking:changed. */
export async function completeSignIn(tracker: TrackerId, provider: TrackerProvider, url: string): Promise<void> {
  const redirect = provider.parseRedirect(url);
  if (!redirect) return;
  const session = await loadSession(tracker);
  logger.info("tracking", `${provider.name} sign-in redirect received (${redirect.kind === "error" ? "with an error" : "with a code"})`);

  const fail = async (error: string) => {
    logger.warn("tracking", `${provider.name} sign-in failed: ${error}`);
    await updateSession(tracker, { pendingSince: null, pendingState: null, pendingVerifier: null, signInError: error });
    emitTrackingChanged(tracker);
  };

  if (!session.pendingSince || !session.pendingState || Date.now() - session.pendingSince > SIGN_IN_WINDOW_MS) {
    await fail("no sign-in was started from this app");
    return;
  }
  if (redirect.kind === "error") {
    await fail(redirect.error);
    return;
  }
  // The state is what ties the answer to the sign-in this app started; a missing one is no match.
  if (redirect.state !== session.pendingState) {
    await fail("the answer does not belong to this sign-in");
    return;
  }
  try {
    const tokens = await provider.exchangeCode(redirect.code, session.pendingVerifier ?? "");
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
    emitTrackingChanged(tracker);
  } catch (error) {
    await fail(error instanceof Error ? error.message : String(error));
  }
}

/** The account is kept on screen, asking to sign in again. */
export async function markSignInNeeded(tracker: TrackerId, provider: TrackerProvider): Promise<void> {
  const session = await loadSession(tracker);
  if (session.needsSignIn || !session.accessToken) return;
  await saveSession(tracker, { ...session, needsSignIn: true });
  logger.warn("tracking", `${provider.name} refused the sign-in; sign-in needed`);
  emitTrackingChanged(tracker);
}

const refreshing = new Map<TrackerId, Promise<string>>();

/**
 * A new access token from the refresh token. A refusal (TrackerAuthError) puts the account into
 * "sign in again"; any other failure - no network, a timeout, the service down - is thrown as it is
 * and leaves the session alone, so the next request simply tries again.
 */
function refresh(tracker: TrackerId, provider: TrackerProvider): Promise<string> {
  const running = refreshing.get(tracker);
  if (running) return running;
  const run = (async () => {
    const session = await loadSession(tracker);
    if (!session.refreshToken) {
      await markSignInNeeded(tracker, provider);
      throw new TrackerSignedOutError(provider);
    }
    try {
      const tokens = await provider.refreshTokens(session.refreshToken);
      await updateSession(tracker, {
        accessToken: tokens.accessToken,
        refreshToken: tokens.refreshToken ?? session.refreshToken,
        expiresAt: tokens.expiresAt,
        needsSignIn: false,
      });
      logger.info("tracking", `${provider.name} access token refreshed`);
      return tokens.accessToken;
    } catch (error) {
      if (!(error instanceof TrackerAuthError)) {
        logger.warn("tracking", `${provider.name} token not refreshed, will retry: ${error instanceof Error ? error.message : String(error)}`);
        throw error;
      }
      await markSignInNeeded(tracker, provider);
      throw new TrackerSignedOutError(provider);
    }
  })().finally(() => refreshing.delete(tracker));
  refreshing.set(tracker, run);
  return run;
}

/** A signed-in session that is not waiting for a new sign-in, or null. */
async function usableSession(tracker: TrackerId): Promise<(TrackerSession & { accessToken: string; user: NonNullable<TrackerSession["user"]> }) | null> {
  const session = await loadSession(tracker);
  if (!session.accessToken || !session.user || session.needsSignIn) return null;
  return session as TrackerSession & { accessToken: string; user: NonNullable<TrackerSession["user"]> };
}

/**
 * Runs `work` with a good token and the account's id. Throws TrackerSignedOutError when there is no
 * usable sign-in. A token refused mid-way is refreshed once and the work retried, since a token can
 * be revoked before its stated expiry; a second refusal signs the account out.
 */
export async function withToken<T>(tracker: TrackerId, provider: TrackerProvider, work: (token: string, viewerId: number) => Promise<T>): Promise<T> {
  const session = await usableSession(tracker);
  if (!session) throw new TrackerSignedOutError(provider);
  const viewerId = session.user.id;
  const token = session.expiresAt != null && session.expiresAt - REFRESH_MARGIN_MS <= Date.now()
    ? await refresh(tracker, provider)
    : session.accessToken;
  try {
    return await work(token, viewerId);
  } catch (error) {
    if (!(error instanceof TrackerAuthError)) throw error;
    logger.warn("tracking", `${provider.name} refused the token; refreshing once`);
    const fresh = await refresh(tracker, provider);
    try {
      return await work(fresh, viewerId);
    } catch (retryError) {
      if (retryError instanceof TrackerAuthError) {
        await markSignInNeeded(tracker, provider);
        throw new TrackerSignedOutError(provider);
      }
      throw retryError;
    }
  }
}

export async function getAccount(tracker: TrackerId, provider: TrackerProvider): Promise<TrackerAccount> {
  const session = await loadSession(tracker);
  return {
    tracker,
    configured: provider.configured(),
    user: session.accessToken ? (session.user ?? null) : null,
    expiresAt: session.expiresAt ?? null,
    // Expiry alone is no reason to ask: the refresh token renews it without the person.
    needsSignIn: Boolean(session.accessToken) && Boolean(session.needsSignIn),
    signInError: session.signInError ?? null,
  };
}

export async function signOut(tracker: TrackerId, provider: TrackerProvider): Promise<void> {
  await saveSession(tracker, {});
  logger.info("tracking", `${provider.name} signed out`);
  emitTrackingChanged(tracker);
}
