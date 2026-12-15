// What the tracking orchestration asks of one tracker - and nothing more: auth, media lookup, the
// account's entry for a title, and the account's whole list for an import.
//
// Transport and field mapping stay inside each provider module (providers/*.ts); links, queues and
// the safety rules stay in tracker.ts. The renderer never sees a provider: it goes through the IPC
// API, which already carries a TrackerId on every call.
import type { AnimeTitle, TrackerId, TrackerMedia, TrackerStatus } from "@shared/types";
import type { EntryChange } from "./rules";

/** What a sign-in leaves behind. `expiresAt` is epoch ms, null when the service does not say. */
export interface TrackerTokens {
  accessToken: string;
  /** Present for the services that rotate it (MAL, Shikimori); AniList has none. */
  refreshToken?: string;
  expiresAt: number | null;
}

/** The browser came back. Either a code to exchange, a token directly (AniList), or an error. */
export type TrackerRedirect =
  | { kind: "code"; code: string; state: string | null }
  | { kind: "token"; accessToken: string; expiresAt: number | null }
  | { kind: "error"; error: string };

/** One title's entry on the account's list. */
export interface TrackerEntry {
  status: TrackerStatus | null;
  progress: number;
  favourite: boolean;
  /** The service's own handle for the entry, where deleting or updating it needs one. */
  entryId?: number;
  /** 0-10, or null when not rated. */
  score?: number | null;
  /** Epoch ms of the service's last change, when it says. */
  updatedAt?: number | null;
}

/** A media result with everything matching needs. */
export interface TrackerMediaDetails extends TrackerMedia {
  /** The MAL id - the shared key between AniList, Shikimori and MAL itself. */
  malId: number | null;
  /** Every name the service files it under. */
  names: string[];
}

/** One line of the account's list, for the library import. */
export interface TrackerLibraryItem {
  media: TrackerMediaDetails;
  entry: TrackerEntry | null;
}

/** A request the service refused because the token is no longer good: sign in again. */
export class TrackerAuthError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "TrackerAuthError";
  }
}

export interface TrackerProvider {
  readonly id: TrackerId;
  readonly name: string;
  readonly capabilities: {
    favourite: boolean;
    import: boolean;
    /** The service hands out refresh tokens. */
    refresh: boolean;
  };

  // --- auth ------------------------------------------------------------------------------------
  /** The hibiki:// URL the service redirects back to (registered with the OAuth app). */
  readonly redirectUri: string;
  /** Whether this build has the client id/secret for it. */
  configured(): boolean;
  authorizeUrl(state: string, codeChallenge: string | null): string;
  parseRedirect(url: string): TrackerRedirect | null;
  exchangeCode(code: string, codeVerifier: string | null): Promise<TrackerTokens>;
  refreshTokens(refreshToken: string): Promise<TrackerTokens>;
  viewer(token: string): Promise<{ id: number; name: string; avatarUrl: string | null }>;

  // --- catalog ---------------------------------------------------------------------------------
  search(token: string, query: string, limit: number): Promise<TrackerMediaDetails[]>;
  media(token: string, id: number): Promise<TrackerMediaDetails>;
  /**
   * The names to match a source title by. Per provider on purpose: Shikimori's catalog holds
   * Russian titles, AniList's and MAL's do not.
   */
  namesOfTitle(anime: AnimeTitle): string[];

  // --- the account's list ----------------------------------------------------------------------
  entry(token: string, viewerId: number, mediaId: number): Promise<TrackerEntry | null>;
  /** Writes only the fields `change` names; returns the entry as the service has it afterwards. */
  save(token: string, viewerId: number, mediaId: number, change: EntryChange): Promise<TrackerEntry | null>;
  /** Absent where the service has no favourites API (MAL v2). */
  setFavourite?(token: string, mediaId: number, favourite: boolean): Promise<void>;
  remove(token: string, viewerId: number, mediaId: number): Promise<void>;
  library(token: string, viewerId: number): Promise<TrackerLibraryItem[]>;
}
