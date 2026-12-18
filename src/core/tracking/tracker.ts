// What AniList has of its own, beside what all trackers share (liveSync.ts, import.ts): its sign-in (the
// implicit grant, with no code to exchange and no refresh token), and taking a title off the list or
// putting it among the favourites from the title page.
import type { TrackerAccount, TrackerId, TrackerLink } from "@shared/types";
import { logger } from "../logger";
import { getPlatform } from "../platform";
import { ANILIST_REDIRECT, anilistAuthorizeUrl, anilistClientId, deleteEntry, getMediaWithEntry, getViewer, parseAniListRedirect, toggleFavourite } from "./anilist";
import { dropListCache } from "./listCache";
import { getLinkRow, guarded, linkView, writeLinkRow } from "./liveSync";
import { emitTrackingChanged } from "./oauth";
import { aniListService } from "./providers/anilist";
import { loadSession, newSessionEpoch, saveSession, updateSession } from "./session";

const TRACKER: TrackerId = "anilist";

/** How long a sign-in started here waits for its redirect; one arriving without one is refused. */
const SIGN_IN_WINDOW_MS = 15 * 60 * 1000;

// --- the account -----------------------------------------------------------------------------------

export async function getAccount(): Promise<TrackerAccount> {
  const session = await loadSession(TRACKER);
  const expired = session.expiresAt != null && session.expiresAt <= Date.now();
  return {
    tracker: TRACKER,
    configured: anilistClientId() !== "",
    user: session.accessToken ? (session.user ?? null) : null,
    expiresAt: session.expiresAt ?? null,
    needsSignIn: Boolean(session.accessToken) && (Boolean(session.needsSignIn) || expired),
    signInError: session.signInError ?? null,
    sync: !session.syncOff,
  };
}

/** In the system browser; the redirect arrives as a deep link (completeSignIn). */
export async function beginSignIn(): Promise<void> {
  const clientId = anilistClientId();
  if (!clientId) throw new Error("This build has no AniList client id");
  await updateSession(TRACKER, { pendingSince: Date.now(), signInError: null });
  logger.info("tracking", "AniList sign-in started in the browser");
  await getPlatform().app.openExternal(anilistAuthorizeUrl(clientId));
}

/** Whether `url` is AniList coming back from a sign-in - for the hosts' deep-link handlers. */
export function isAniListRedirect(url: string): boolean {
  return url.toLowerCase().startsWith(ANILIST_REDIRECT);
}

/** Finishes a sign-in from the redirect the browser handed to the app. Never throws: the outcome is
 * in the account (user, or signInError) and announced through trackingChanged. */
export async function completeSignIn(url: string): Promise<void> {
  const session = await loadSession(TRACKER);
  const redirect = parseAniListRedirect(url);
  logger.info("tracking", `AniList sign-in redirect received (${redirect ? (redirect.ok ? "with a token" : "with an error") : "unreadable"})`);
  // Ends this sign-in only: one started since, or finished since, is left as it is.
  const fail = async (error: string) => {
    logger.warn("tracking", `AniList sign-in failed: ${error.slice(0, 200)}`);
    if ((await loadSession(TRACKER)).pendingSince !== session.pendingSince) return;
    await updateSession(TRACKER, { pendingSince: null, signInError: error.slice(0, 200) });
    emitTrackingChanged(TRACKER);
  };
  if (!redirect) return;
  if (!session.pendingSince || Date.now() - session.pendingSince > SIGN_IN_WINDOW_MS) {
    // The browser handing the same redirect over again (a reload, a second "open hibiki"), after
    // the sign-in it finished: nothing to do, and no error over an account that works.
    if (session.accessToken && !session.needsSignIn) {
      logger.info("tracking", "AniList sign-in redirect ignored: no sign-in is waiting and the account is signed in");
      return;
    }
    await fail("no sign-in was started from this app");
    return;
  }
  if (!redirect.ok) {
    await fail(redirect.error);
    return;
  }
  try {
    const user = await getViewer(redirect.accessToken);
    newSessionEpoch(TRACKER);
    await saveSession(TRACKER, {
      syncOff: session.syncOff,
      accessToken: redirect.accessToken,
      expiresAt: redirect.expiresInSeconds != null ? Date.now() + redirect.expiresInSeconds * 1000 : null,
      user,
      needsSignIn: false,
      pendingSince: null,
      signInError: null,
    });
    logger.info("tracking", `AniList signed in as ${user.name}`);
    emitTrackingChanged(TRACKER);
  } catch (error) {
    await fail(error instanceof Error ? error.message : String(error));
  }
}

// --- the title page --------------------------------------------------------------------------------

/**
 * Takes the title off the account's list, asked for on the title page. It also stops syncing it:
 * otherwise the next finished episode would put it straight back, which would look like the delete
 * had failed. The link goes the way an unlink by hand does, so it is never re-made on its own.
 */
export function removeFromList(sourceId: string, animeId: string): Promise<TrackerLink | null> {
  return guarded(aniListService, async (token) => {
    const row = await getLinkRow(TRACKER, sourceId, animeId);
    if (row?.remoteId == null) return null;
    const { entry } = await getMediaWithEntry(token, row.remoteId);
    if (entry?.id != null) await deleteEntry(token, entry.id);
    await dropListCache(TRACKER);
    logger.info("tracking", `${sourceId}/${animeId}: removed from the AniList list (${row.remoteId}), syncing stopped`);
    await writeLinkRow({ tracker: TRACKER, sourceId, animeId, remoteId: null, remoteTitle: null, linkedBy: "user", checkedAt: Date.now() });
    emitTrackingChanged(TRACKER);
    return null;
  }, null);
}

/** Puts the title in the account's favourites, or takes it out. */
export function setFavourite(sourceId: string, animeId: string, favourite: boolean): Promise<TrackerLink | null> {
  return guarded(aniListService, async (token, viewerId) => {
    const row = await getLinkRow(TRACKER, sourceId, animeId);
    if (row?.remoteId == null) return null;
    const current = await getMediaWithEntry(token, row.remoteId);
    // ToggleFavourite flips whatever is there, so it is sent only when the answer differs.
    if (current.favourite !== favourite) {
      await toggleFavourite(token, row.remoteId);
      await dropListCache(TRACKER);
    }
    logger.info("tracking", `${sourceId}/${animeId} -> AniList ${row.remoteId} favourite ${favourite ? "on" : "off"}${current.favourite === favourite ? " (already)" : ""}`);
    emitTrackingChanged(TRACKER);
    const { media, entry, favourite: now } = await aniListService.entry(token, viewerId, row.remoteId);
    return linkView(aniListService, row, media, entry, now);
  }, null);
}
