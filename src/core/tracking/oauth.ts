// withToken and what stands behind it keep every tracker's sign-in, AniList's too (which has no
// refresh token: once refused or run out, it asks to sign in again).
//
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
import { TrackerAuthError, type TrackerProvider, type TrackerService } from "./provider";
import { loadSession, newSessionEpoch, saveSession, sessionEpoch, updateSession, type TrackerSession } from "./session";

/** A redirect arriving later than this after the sign-in began is refused. */
const SIGN_IN_WINDOW_MS = 15 * 60 * 1000;
/** A token this close to running out is refreshed first, so no request goes out with a dead one. */
const REFRESH_MARGIN_MS = 5 * 60 * 1000;

/** Signed out, or signed in but refused: what the account card shows. */
export class TrackerSignedOutError extends Error {
  constructor(provider: TrackerService) {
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
 * Starts a sign-in in the system browser, where the person is usually signed in to the service
 * already; the redirect comes back later as a hibiki:// deep link (completeSignIn).
 */
export async function beginSignIn(tracker: TrackerId, provider: TrackerProvider): Promise<void> {
  if (!provider.configured()) throw new Error(`This build has no ${provider.name} client id`);
  const state = randomToken(16);
  const verifier = randomToken(48);
  await updateSession(tracker, { pendingSince: Date.now(), pendingState: state, pendingVerifier: verifier, signInError: null });
  const url = provider.authorizeUrl(state, verifier);
  logger.info("tracking", `${provider.name} sign-in started in the browser`);
  await getPlatform().app.openExternal(url);
}

// The states whose code is being exchanged right now: the system can hand the same link over twice,
// and a code is good for one exchange - the second would fail and could write its error over the
// sign-in the first one finished.
const exchanging = new Set<string>();

/** Finishes a sign-in from the redirect. Never throws: the outcome is in the account (a user, or
 * signInError) and announced through tracking:changed. */
export async function completeSignIn(tracker: TrackerId, provider: TrackerProvider, url: string): Promise<void> {
  const redirect = provider.parseRedirect(url);
  if (!redirect) return;
  const session = await loadSession(tracker);
  logger.info("tracking", `${provider.name} sign-in redirect received (${redirect.kind === "error" ? "with an error" : "with a code"})`);

  // Ends this sign-in, and only this one: by then another may have been started, which is left alone.
  const fail = async (error: string) => {
    logger.warn("tracking", `${provider.name} sign-in failed: ${error.slice(0, 200)}`);
    const current = await loadSession(tracker);
    if (current.pendingState !== session.pendingState) return;
    await updateSession(tracker, { pendingSince: null, pendingState: null, pendingVerifier: null, signInError: error.slice(0, 200) });
    emitTrackingChanged(tracker);
  };

  if (!session.pendingSince || !session.pendingState || Date.now() - session.pendingSince > SIGN_IN_WINDOW_MS) {
    // The same redirect handed over again after the sign-in it finished: no error over a working account.
    if (session.accessToken && !session.needsSignIn) {
      logger.info("tracking", `${provider.name} sign-in redirect ignored: no sign-in is waiting and the account is signed in`);
      return;
    }
    await fail("no sign-in was started from this app");
    return;
  }
  // The state is what ties the answer - a code or an error - to the sign-in this app started. One
  // that does not match (a late answer to an earlier attempt, a link from anywhere else) is ignored
  // and the sign-in waiting goes on: it must not be able to end it.
  if (redirect.state !== session.pendingState) {
    logger.warn("tracking", `${provider.name} sign-in redirect ignored: it does not belong to the sign-in waiting`);
    return;
  }
  if (redirect.kind === "error") {
    await fail(redirect.error);
    return;
  }
  const state = redirect.state;
  if (exchanging.has(state)) {
    logger.info("tracking", `${provider.name} sign-in redirect ignored: its code is already being exchanged`);
    return;
  }
  exchanging.add(state);
  try {
    const tokens = await provider.exchangeCode(redirect.code, session.pendingVerifier ?? "");
    const user = await provider.viewer(tokens.accessToken);
    // Another sign-in started while this one was exchanged: that one is what the person wants now.
    if ((await loadSession(tracker)).pendingState !== state) {
      logger.info("tracking", `${provider.name} sign-in finished after another was started; dropped`);
      return;
    }
    newSessionEpoch(tracker);
    await saveSession(tracker, {
      syncOff: session.syncOff,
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
  } finally {
    exchanging.delete(state);
  }
}

/** The account is kept on screen, asking to sign in again - unless the refusal was of a sign-in that
 * has been replaced since (`epoch`), which says nothing about the one now. */
export async function markSignInNeeded(tracker: TrackerId, provider: TrackerService, epoch = sessionEpoch(tracker)): Promise<void> {
  if (epoch !== sessionEpoch(tracker)) return;
  const session = await loadSession(tracker);
  if (session.needsSignIn || !session.accessToken) return;
  await updateSession(tracker, { needsSignIn: true });
  logger.warn("tracking", `${provider.name} refused the sign-in; sign-in needed`);
  emitTrackingChanged(tracker);
}

const refreshing = new Map<TrackerId, { epoch: number; run: Promise<string> }>();

/**
 * A new access token from the refresh token, for the sign-in of `epoch`. A refusal
 * (TrackerAuthError) puts the account into "sign in again"; any other failure - no network, a
 * timeout, the service down - is thrown as it is and leaves the session alone, so the next request
 * simply tries again. Signed in or out meanwhile, the answer is thrown away.
 */
function refresh(tracker: TrackerId, provider: TrackerService, epoch: number): Promise<string> {
  const running = refreshing.get(tracker);
  if (running && running.epoch === epoch) return running.run;
  const run = (async () => {
    if (epoch !== sessionEpoch(tracker)) throw new TrackerSignedOutError(provider);
    const session = await loadSession(tracker);
    if (!session.refreshToken || !provider.refreshTokens) {
      await markSignInNeeded(tracker, provider, epoch);
      throw new TrackerSignedOutError(provider);
    }
    try {
      const tokens = await provider.refreshTokens(session.refreshToken);
      if (epoch !== sessionEpoch(tracker)) {
        logger.info("tracking", `${provider.name} token refreshed for a sign-in that has been replaced; dropped`);
        throw new TrackerSignedOutError(provider);
      }
      await updateSession(tracker, {
        accessToken: tokens.accessToken,
        refreshToken: tokens.refreshToken ?? session.refreshToken,
        expiresAt: tokens.expiresAt,
        needsSignIn: false,
      });
      logger.info("tracking", `${provider.name} access token refreshed`);
      return tokens.accessToken;
    } catch (error) {
      if (error instanceof TrackerSignedOutError) throw error;
      if (!(error instanceof TrackerAuthError)) {
        logger.warn("tracking", `${provider.name} token not refreshed, will retry: ${error instanceof Error ? error.message : String(error)}`);
        throw error;
      }
      await markSignInNeeded(tracker, provider, epoch);
      throw new TrackerSignedOutError(provider);
    }
  })().finally(() => {
    if (refreshing.get(tracker)?.run === run) refreshing.delete(tracker);
  });
  refreshing.set(tracker, { epoch, run });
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
export async function withToken<T>(tracker: TrackerId, provider: TrackerService, work: (token: string, viewerId: number) => Promise<T>): Promise<T> {
  // The sign-in this work belongs to: its token and its account, and never another's.
  const epoch = sessionEpoch(tracker);
  const session = await usableSession(tracker);
  if (!session) throw new TrackerSignedOutError(provider);
  const viewerId = session.user.id;
  // A token nothing can renew (AniList's) is used until it runs out.
  const margin = provider.refreshTokens ? REFRESH_MARGIN_MS : 0;
  const token = session.expiresAt != null && session.expiresAt - margin <= Date.now()
    ? await refresh(tracker, provider, epoch)
    : session.accessToken;
  try {
    return await work(token, viewerId);
  } catch (error) {
    if (!(error instanceof TrackerAuthError)) throw error;
    // Signed in again (maybe as someone else) or out while this ran: the retry would go out under
    // another sign-in than the one this work was meant for.
    if (epoch !== sessionEpoch(tracker)) throw new TrackerSignedOutError(provider);
    logger.warn("tracking", `${provider.name} refused the token${provider.refreshTokens ? "; refreshing once" : ""}`);
    const fresh = await refresh(tracker, provider, epoch);
    try {
      return await work(fresh, viewerId);
    } catch (retryError) {
      if (retryError instanceof TrackerAuthError) {
        await markSignInNeeded(tracker, provider, epoch);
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
    sync: !session.syncOff,
  };
}

export async function signOut(tracker: TrackerId, provider: TrackerService): Promise<void> {
  newSessionEpoch(tracker);
  await saveSession(tracker, { syncOff: (await loadSession(tracker)).syncOff });
  logger.info("tracking", `${provider.name} signed out`);
  emitTrackingChanged(tracker);
}
