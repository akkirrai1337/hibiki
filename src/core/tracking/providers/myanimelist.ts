// MyAnimeList: OAuth2 authorization code with PKCE (the only method it supports is `plain`, so the
// challenge is the verifier itself), then REST v2 for the list and the catalog.
//
// Access tokens last an hour and refresh tokens a month, and every refresh rotates the refresh
// token - the single-flight refresh in auth.ts exists for exactly that. There is no favourites API
// in v2, so that capability is off.
import type { AnimeTitle, TrackerStatus } from "@shared/types";
import { createJsonClient, type JsonResponse } from "../http";
import {
  TrackerAuthError,
  type TrackerEntry,
  type TrackerLibraryItem,
  type TrackerMediaDetails,
  type TrackerProvider,
  type TrackerRedirect,
  type TrackerTokens,
} from "../provider";

declare const __MAL_CLIENT_ID__: string | undefined;
declare const __MAL_CLIENT_SECRET__: string | undefined;

const BASE = "https://api.myanimelist.net/v2";
const OAUTH_AUTHORIZE = "https://myanimelist.net/v1/oauth2/authorize";
const OAUTH_TOKEN = "https://myanimelist.net/v1/oauth2/token";
export const MAL_REDIRECT = "hibiki://mal-auth";

const client = createJsonClient({ minGapMs: 1000 });

export function malClientId(): string {
  return typeof __MAL_CLIENT_ID__ === "string" ? __MAL_CLIENT_ID__.trim() : "";
}

/** Only some MAL clients are issued a secret; a public PKCE client has none. */
function clientSecret(): string {
  return typeof __MAL_CLIENT_SECRET__ === "string" ? __MAL_CLIENT_SECRET__.trim() : "";
}

interface OAuthTokens {
  access_token: string;
  refresh_token?: string;
  expires_in?: number;
}

interface MalUser {
  id: number;
  name: string;
  picture?: string | null;
}

interface MalAnime {
  id: number;
  title: string;
  synopsis?: string | null;
  main_picture?: { medium?: string | null; large?: string | null } | null;
  alternative_titles?: { synonyms?: string[]; en?: string | null; ja?: string | null } | null;
  media_type?: string | null;
  start_date?: string | null;
  num_episodes?: number;
  my_list_status?: MalListStatus | null;
}

interface MalListStatus {
  status: string;
  score: number;
  num_episodes_watched: number;
  is_rewatching: boolean;
  updated_at?: string | null;
}

interface MalListPage {
  data?: Array<{ node: MalAnime; list_status?: MalListStatus | null }>;
  paging?: { next?: string | null };
}

const STATUS_FROM_MAL: Record<string, TrackerStatus> = {
  watching: "watching",
  completed: "completed",
  on_hold: "on_hold",
  dropped: "dropped",
  plan_to_watch: "planned",
};

const STATUS_TO_MAL: Record<TrackerStatus, string> = {
  watching: "watching",
  planned: "plan_to_watch",
  completed: "completed",
  dropped: "dropped",
  on_hold: "on_hold",
  rewatching: "watching",
};

function ensureOk<T>(response: JsonResponse<T>, what: string): T {
  if (response.status === 401) throw new TrackerAuthError(`MyAnimeList refused the token (${what})`);
  if (response.status < 200 || response.status >= 300) throw new Error(`MyAnimeList ${what} failed: HTTP ${response.status}`);
  return response.data as T;
}

function bearer(token: string): Record<string, string> {
  return { Authorization: `Bearer ${token}` };
}

function tokensFrom(response: JsonResponse<OAuthTokens>, what: string): TrackerTokens {
  const data = ensureOk(response, what);
  return {
    accessToken: data.access_token,
    refreshToken: data.refresh_token,
    // The documented access-token life is one hour; the response's expires_in is not relied on.
    expiresAt: Date.now() + 60 * 60 * 1000,
  };
}

function parseRedirect(raw: string): TrackerRedirect | null {
  if (!raw.toLowerCase().startsWith(MAL_REDIRECT)) return null;
  const params = new URLSearchParams(raw.slice(MAL_REDIRECT.length).replace(/^\/?[?#]/, ""));
  const error = params.get("error");
  if (error) return { kind: "error", error: params.get("error_description") || error };
  const code = params.get("code");
  if (!code) return { kind: "error", error: "no code in the redirect" };
  return { kind: "code", code, state: params.get("state") };
}

function authorizeUrl(state: string, codeChallenge: string | null): string {
  const params = new URLSearchParams({
    response_type: "code",
    client_id: malClientId(),
    state,
    redirect_uri: MAL_REDIRECT,
    code_challenge: codeChallenge ?? "",
    code_challenge_method: "plain",
  });
  return `${OAUTH_AUTHORIZE}?${params.toString()}`;
}

async function exchangeCode(code: string, codeVerifier: string | null): Promise<TrackerTokens> {
  const response = await client.request<OAuthTokens>({
    url: OAUTH_TOKEN,
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({
      client_id: malClientId(),
      ...(clientSecret() ? { client_secret: clientSecret() } : {}),
      grant_type: "authorization_code",
      code,
      redirect_uri: MAL_REDIRECT,
      code_verifier: codeVerifier ?? "",
    }).toString(),
  });
  return tokensFrom(response, "token exchange");
}

async function refreshTokens(refreshToken: string): Promise<TrackerTokens> {
  const response = await client.request<OAuthTokens>({
    url: OAUTH_TOKEN,
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({
      client_id: malClientId(),
      ...(clientSecret() ? { client_secret: clientSecret() } : {}),
      grant_type: "refresh_token",
      refresh_token: refreshToken,
    }).toString(),
  });
  return tokensFrom(response, "token refresh");
}

async function viewer(token: string): Promise<{ id: number; name: string; avatarUrl: string | null }> {
  const user = ensureOk(await client.request<MalUser>({
    url: `${BASE}/users/@me`,
    headers: bearer(token),
  }), "profile");
  return { id: user.id, name: user.name, avatarUrl: user.picture ?? null };
}

const MEDIA_FIELDS = "alternative_titles,main_picture,media_type,start_date,num_episodes,synopsis";

function namesOf(anime: MalAnime): string[] {
  return [
    anime.title,
    anime.alternative_titles?.en,
    anime.alternative_titles?.ja,
    ...(anime.alternative_titles?.synonyms ?? []),
  ].filter((name): name is string => typeof name === "string" && name.trim().length > 0);
}

function toMediaDetails(anime: MalAnime): TrackerMediaDetails {
  const names = namesOf(anime);
  const english = anime.alternative_titles?.en;
  return {
    id: anime.id,
    malId: anime.id,
    title: anime.title,
    altTitle: english && english !== anime.title ? english : null,
    names,
    year: anime.start_date ? Number(anime.start_date.slice(0, 4)) || null : null,
    format: anime.media_type ?? null,
    episodes: anime.num_episodes && anime.num_episodes > 0 ? anime.num_episodes : null,
    description: anime.synopsis ?? null,
    coverUrl: anime.main_picture?.large ?? anime.main_picture?.medium ?? null,
    url: `https://myanimelist.net/anime/${anime.id}`,
  };
}

function entryFrom(status: MalListStatus | null | undefined): TrackerEntry | null {
  if (!status) return null;
  return {
    status: status.is_rewatching ? "rewatching" : (STATUS_FROM_MAL[status.status] ?? null),
    progress: status.num_episodes_watched ?? 0,
    favourite: false,
    score: status.score || null,
    updatedAt: status.updated_at ? Date.parse(status.updated_at) : null,
  };
}

async function search(token: string, query: string, limit: number): Promise<TrackerMediaDetails[]> {
  const page = ensureOk(await client.request<{ data?: Array<{ node: MalAnime }> }>({
    url: `${BASE}/anime?q=${encodeURIComponent(query)}&limit=${Math.min(limit, 100)}&fields=${MEDIA_FIELDS}`,
    headers: token ? bearer(token) : {},
  }), "search");
  return (page.data ?? []).map((row) => toMediaDetails(row.node));
}

async function media(token: string, id: number): Promise<TrackerMediaDetails> {
  return toMediaDetails(ensureOk(await client.request<MalAnime>({
    url: `${BASE}/anime/${id}?fields=${MEDIA_FIELDS},my_list_status`,
    headers: token ? bearer(token) : {},
  }), "anime"));
}

function namesOfTitle(anime: AnimeTitle): string[] {
  return [anime.englishName, anime.originalName, ...(anime.synonyms ?? [])]
    .filter((name): name is string => typeof name === "string" && name.trim().length > 0);
}

async function entry(token: string, _viewerId: number, mediaId: number): Promise<TrackerEntry | null> {
  const anime = ensureOk(await client.request<MalAnime>({
    url: `${BASE}/anime/${mediaId}?fields=my_list_status`,
    headers: bearer(token),
  }), "entry");
  return entryFrom(anime.my_list_status);
}

async function save(token: string, _viewerId: number, mediaId: number, change: { status?: TrackerStatus; progress?: number; score?: number }): Promise<TrackerEntry | null> {
  const form = new URLSearchParams();
  if (change.status) {
    form.set("status", STATUS_TO_MAL[change.status]);
    // A rewatch is a flag on top of the status; any other status clears it.
    form.set("is_rewatching", change.status === "rewatching" ? "true" : "false");
  }
  if (change.progress != null) form.set("num_watched_episodes", String(change.progress));
  if (change.score != null) form.set("score", String(change.score));
  const status = ensureOk(await client.request<MalListStatus>({
    url: `${BASE}/anime/${mediaId}/my_list_status`,
    method: "PUT",
    headers: { ...bearer(token), "Content-Type": "application/x-www-form-urlencoded" },
    body: form.toString(),
  }), "save");
  return entryFrom(status);
}

async function remove(token: string, _viewerId: number, mediaId: number): Promise<void> {
  const response = await client.request<unknown>({
    url: `${BASE}/anime/${mediaId}/my_list_status`,
    method: "DELETE",
    headers: bearer(token),
  });
  // Already gone is the outcome asked for; retrying a lost delete must not look like a failure.
  if (response.status === 404) return;
  ensureOk(response, "delete");
}

async function library(token: string): Promise<TrackerLibraryItem[]> {
  const items: TrackerLibraryItem[] = [];
  const seen = new Set<string>();
  let url: string | null = `${BASE}/users/@me/animelist?fields=list_status,${MEDIA_FIELDS}&limit=1000`;
  while (url && !seen.has(url)) {
    seen.add(url);
    const page: MalListPage = ensureOk(await client.request<MalListPage>({ url, headers: bearer(token) }), "list");
    for (const row of page.data ?? []) items.push({ media: toMediaDetails(row.node), entry: entryFrom(row.list_status) });
    url = page.paging?.next ?? null;
  }
  return items;
}

export const myAnimeListProvider: TrackerProvider = {
  id: "mal",
  name: "MyAnimeList",
  capabilities: { favourite: false, import: true, refresh: true },
  redirectUri: MAL_REDIRECT,
  configured: () => malClientId() !== "",
  authorizeUrl,
  parseRedirect,
  exchangeCode,
  refreshTokens,
  viewer,
  search,
  media,
  namesOfTitle,
  entry,
  save,
  remove,
  library,
};
