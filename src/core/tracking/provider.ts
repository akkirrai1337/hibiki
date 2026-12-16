// What the shared tracking code asks of a list service that signs in with the OAuth authorization
// code flow (Shikimori, MyAnimeList): the sign-in itself, one title's details, writes to the
// account's entry, and the account's whole list. AniList stays in anilist.ts/tracker.ts - its
// sign-in is the implicit grant and it also does the live library mirroring.
//
// Transport and field mapping stay inside each provider (providers/*.ts). The renderer never sees a
// provider: it goes through the IPC API, which carries a TrackerId on every call.
import type { TrackerEntryChange, TrackerId, TrackerMediaDetails, TrackerStatus } from "@shared/types";

/** What a sign-in or a refresh leaves behind. `expiresAt` is epoch ms, null when the service does
 * not say. */
export interface TrackerTokens {
  accessToken: string;
  /** Absent when the service did not send a new one: the old one stays good. */
  refreshToken?: string;
  expiresAt: number | null;
}

/** What the browser came back with. */
export type CodeRedirect =
  | { kind: "code"; code: string; state: string | null }
  | { kind: "error"; error: string; state: string | null };

/** One title's entry on the account's list. */
export interface TrackerEntry {
  status: TrackerStatus | null;
  progress: number;
  /** 0-10, null when not rated. */
  score: number | null;
  /** Epoch ms of the service's last change to it, when the service says. */
  updatedAt: number | null;
}

/** One line of the account's list. */
export interface TrackerLibraryItem {
  media: TrackerMediaDetails;
  entry: TrackerEntry;
}

/**
 * The service refused the credentials themselves: the token (401), or the refresh token at the
 * token endpoint. Only this asks the person to sign in again - a timeout or an outage is an ordinary
 * error and leaves the account as it is.
 */
export class TrackerAuthError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "TrackerAuthError";
  }
}

/** The service answered that there is no such title (404) - unlike a timeout or a refusal, which say
 * nothing about whether it exists. */
export class TrackerNotFoundError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "TrackerNotFoundError";
  }
}

export interface TrackerProvider {
  readonly id: TrackerId;
  readonly name: string;

  // --- sign-in ---------------------------------------------------------------------------------
  /** The hibiki:// address the service sends the browser back to (registered with the OAuth app). */
  readonly redirectUri: string;
  /** Whether this build has the client credentials for it. */
  configured(): boolean;
  /** `verifier` is the PKCE code verifier; a service without PKCE leaves it out. */
  authorizeUrl(state: string, verifier: string): string;
  /** Null for a link that is not this service's redirect. */
  parseRedirect(url: string): CodeRedirect | null;
  exchangeCode(code: string, verifier: string): Promise<TrackerTokens>;
  refreshTokens(refreshToken: string): Promise<TrackerTokens>;
  viewer(token: string): Promise<{ id: number; name: string; avatarUrl: string | null }>;

  // --- the account's list ----------------------------------------------------------------------
  /** Only the open list card needs a synopsis. */
  media(token: string, mediaId: number, view?: "summary" | "card"): Promise<TrackerMediaDetails>;
  /** Titles by name, for linking one: its own and the closest few. */
  search(token: string, query: string, limit: number): Promise<TrackerMediaDetails[]>;
  /** One title with the account's entry for it (null when it is on no list there). */
  entry(token: string, viewerId: number, mediaId: number): Promise<{ media: TrackerMediaDetails; entry: TrackerEntry | null }>;
  /** Fresh progress and episode count when the service can fetch both without a full title. */
  syncEntry?(token: string, viewerId: number, mediaId: number): Promise<{ media: Pick<TrackerMediaDetails, "episodes">; entry: TrackerEntry | null }>;
  /** Writes only the fields `change` names; creates the entry when the title is not listed yet. */
  save(token: string, viewerId: number, mediaId: number, change: TrackerEntryChange): Promise<void>;
  library(token: string, viewerId: number): Promise<TrackerLibraryItem[]>;
}

/** The services' redirects all look alike: hibiki://<host>[/]?code=...&state=... or ?error=... */
export function parseCodeRedirect(raw: string, redirectUri: string): CodeRedirect | null {
  const prefix = redirectUri.toLowerCase();
  const lower = raw.toLowerCase();
  // hibiki://mal-auth must not take hibiki://mal-authx.
  if (!lower.startsWith(prefix) || !/^(?:$|[/?#])/.test(lower.slice(prefix.length))) return null;
  const params = new URLSearchParams(raw.slice(redirectUri.length).replace(/^\/?[?#]/, ""));
  const error = params.get("error");
  const state = params.get("state");
  if (error) return { kind: "error", error: params.get("error_description") || error, state };
  const code = params.get("code");
  if (!code) return { kind: "error", error: "no code in the redirect", state };
  return { kind: "code", code, state: params.get("state") };
}

/** A score as the services store it: a whole number 0-10, 0 meaning "not rated". */
export function clampScore(score: number): number {
  return Math.max(0, Math.min(10, Math.round(score)));
}

/** Epoch ms from an ISO date the service sent, or null. */
export function timeOf(value: string | null | undefined): number | null {
  if (!value) return null;
  const parsed = Date.parse(value);
  return Number.isFinite(parsed) ? parsed : null;
}
