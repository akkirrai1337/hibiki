// Shikimori: OAuth2 authorization code, REST v2 for the list, REST v1 for the catalog, and a small
// GraphQL call for the MAL id (Shikimori keeps its own anime id; malId is a cross-reference).
//
// The site requires a User-Agent naming the application and allows 5 rps / 90 rpm, so every request
// goes through one queue spaced for the minute limit. Access tokens last a day; refresh tokens
// renew them.
import type { AnimeTitle, TrackerStatus } from "@shared/types";
import { logger } from "../../logger";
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

declare const __SHIKIMORI_CLIENT_ID__: string | undefined;
declare const __SHIKIMORI_CLIENT_SECRET__: string | undefined;

const BASE = "https://shikimori.one";
const GRAPHQL_URL = `${BASE}/api/graphql`;
export const SHIKIMORI_REDIRECT = "hibiki://shikimori-auth";

// 90 requests a minute is the binding limit; a little under 700 ms keeps a burst safely below it.
const client = createJsonClient({ minGapMs: 700, userAgent: "hibiki" });

export function shikimoriClientId(): string {
  return typeof __SHIKIMORI_CLIENT_ID__ === "string" ? __SHIKIMORI_CLIENT_ID__.trim() : "";
}

function clientSecret(): string {
  return typeof __SHIKIMORI_CLIENT_SECRET__ === "string" ? __SHIKIMORI_CLIENT_SECRET__.trim() : "";
}

interface OAuthTokens {
  access_token: string;
  refresh_token?: string;
  expires_in?: number;
}

interface ShikimoriUser {
  id: number;
  nickname: string;
  avatar?: string | null;
  image?: { x160?: string | null } | null;
}

interface ShikimoriAnime {
  id: number;
  name: string;
  russian: string;
  kind?: string | null;
  score?: string | null;
  status?: string | null;
  episodes: number;
  aired_on?: string | null;
  description?: string | null;
  image?: { original?: string | null; preview?: string | null } | null;
  url?: string | null;
}

interface ShikimoriRate {
  id: number;
  user_id: number;
  target_id: number;
  target_type: string;
  score: number;
  status: string;
  episodes: number;
  rewatches: number;
  text?: string | null;
  updated_at?: string | null;
}

const STATUS_FROM_SHIKIMORI: Record<string, TrackerStatus> = {
  planned: "planned",
  watching: "watching",
  rewatching: "rewatching",
  completed: "completed",
  on_hold: "on_hold",
  dropped: "dropped",
};

const STATUS_TO_SHIKIMORI: Record<TrackerStatus, string> = {
  planned: "planned",
  watching: "watching",
  rewatching: "rewatching",
  completed: "completed",
  on_hold: "on_hold",
  dropped: "dropped",
};

function ensureOk<T>(response: JsonResponse<T>, what: string): T {
  if (response.status === 401) throw new TrackerAuthError(`Shikimori refused the token (${what})`);
  if (response.status < 200 || response.status >= 300) throw new Error(`Shikimori ${what} failed: HTTP ${response.status}`);
  return response.data as T;
}

function bearer(token: string): Record<string, string> {
  return { Authorization: `Bearer ${token}` };
}

async function tokensFrom(response: JsonResponse<OAuthTokens>, what: string): Promise<TrackerTokens> {
  const data = ensureOk(response, what);
  return {
    accessToken: data.access_token,
    refreshToken: data.refresh_token,
    // The access token lives a day; the response says for how long when it says anything.
    expiresAt: Date.now() + (data.expires_in ?? 24 * 60 * 60) * 1000,
  };
}

function formBody(values: Record<string, string>): string {
  return new URLSearchParams(values).toString();
}

export function shikimoriAuthorizeUrl(state: string): string {
  const params = new URLSearchParams({
    client_id: shikimoriClientId(),
    redirect_uri: SHIKIMORI_REDIRECT,
    response_type: "code",
    scope: "user_rates",
    state,
  });
  return `${BASE}/oauth/authorize?${params.toString()}`;
}

function parseRedirect(raw: string): TrackerRedirect | null {
  if (!raw.toLowerCase().startsWith(SHIKIMORI_REDIRECT)) return null;
  const params = new URLSearchParams(raw.slice(SHIKIMORI_REDIRECT.length).replace(/^\/?[?#]/, ""));
  const error = params.get("error");
  if (error) return { kind: "error", error: params.get("error_description") || error };
  const code = params.get("code");
  if (!code) return { kind: "error", error: "no code in the redirect" };
  return { kind: "code", code, state: params.get("state") };
}

async function exchangeCode(code: string): Promise<TrackerTokens> {
  return tokensFrom(await client.request<OAuthTokens>({
    url: `${BASE}/oauth/token`,
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: formBody({
      grant_type: "authorization_code",
      client_id: shikimoriClientId(),
      client_secret: clientSecret(),
      code,
      redirect_uri: SHIKIMORI_REDIRECT,
    }),
  }), "token exchange");
}

async function refreshTokens(refreshToken: string): Promise<TrackerTokens> {
  return tokensFrom(await client.request<OAuthTokens>({
    url: `${BASE}/oauth/token`,
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: formBody({
      grant_type: "refresh_token",
      client_id: shikimoriClientId(),
      client_secret: clientSecret(),
      refresh_token: refreshToken,
    }),
  }), "token refresh");
}

async function viewer(token: string): Promise<{ id: number; name: string; avatarUrl: string | null }> {
  const user = ensureOk(await client.request<ShikimoriUser>({
    url: `${BASE}/api/v1/users/whoami`,
    headers: bearer(token),
  }), "whoami");
  return { id: user.id, name: user.nickname, avatarUrl: user.image?.x160 ?? user.avatar ?? null };
}

function chunks<T>(values: T[], size: number): T[][] {
  const result: T[][] = [];
  for (let index = 0; index < values.length; index += size) result.push(values.slice(index, index + size));
  return result;
}

interface ShikimoriFacts {
  malId: number | null;
  description: string | null;
}

/**
 * The MAL id and description for Shikimori anime ids, in batches of the GraphQL limit. Best
 * effort: a failed lookup leaves the titles without a shared id (they then stay separate rows) and
 * without a synopsis rather than failing the list.
 */
async function factsFor(token: string | null, ids: number[]): Promise<Map<number, ShikimoriFacts>> {
  const result = new Map<number, ShikimoriFacts>();
  const query = "query ($ids: String) { animes(ids: $ids, limit: 50) { id malId description } }";
  for (const batch of chunks(ids, 50)) {
    try {
      const response = await client.request<{ data?: { animes?: Array<{ id: string; malId?: string | null; description?: string | null }> } }>({
        url: GRAPHQL_URL,
        method: "POST",
        headers: { "Content-Type": "application/json", ...(token ? bearer(token) : {}) },
        body: JSON.stringify({ query, variables: { ids: batch.join(",") } }),
      });
      for (const anime of ensureOk(response, "GraphQL facts lookup").data?.animes ?? []) {
        result.set(Number(anime.id), { malId: anime.malId ? Number(anime.malId) : null, description: anime.description ?? null });
      }
    } catch (error) {
      logger.warn("tracking", `Shikimori GraphQL lookup failed: ${error instanceof Error ? error.message : String(error)}`);
    }
  }
  return result;
}

function yearOf(airedOn: string | null | undefined): number | null {
  const year = Number(airedOn?.slice(0, 4));
  return Number.isFinite(year) && year > 0 ? year : null;
}

function toMediaDetails(anime: ShikimoriAnime, malId: number | null): TrackerMediaDetails {
  const names = [anime.name, anime.russian].filter((name): name is string => typeof name === "string" && name.trim().length > 0);
  return {
    id: anime.id,
    malId,
    title: anime.name,
    altTitle: anime.russian && anime.russian !== anime.name ? anime.russian : null,
    names,
    year: yearOf(anime.aired_on),
    format: anime.kind ?? null,
    episodes: anime.episodes > 0 ? anime.episodes : null,
    description: anime.description ?? null,
    coverUrl: anime.image?.original ?? anime.image?.preview ?? null,
    url: anime.url ? (anime.url.startsWith("http") ? anime.url : `${BASE}${anime.url}`) : `${BASE}/animes/${anime.id}`,
  };
}

async function search(token: string, query: string, limit: number): Promise<TrackerMediaDetails[]> {
  const animes = ensureOk(await client.request<ShikimoriAnime[]>({
    url: `${BASE}/api/v1/animes?search=${encodeURIComponent(query)}&limit=${Math.min(limit, 50)}`,
    headers: token ? bearer(token) : {},
  }), "search");
  // No GraphQL lookup here: matching only needs names and years, and a search runs many times
  // during an import. The MAL id and description are resolved when a title is opened or the list
  // is loaded, where they are actually used.
  return animes.map((anime) => toMediaDetails(anime, null));
}

async function media(token: string, id: number): Promise<TrackerMediaDetails> {
  const anime = ensureOk(await client.request<ShikimoriAnime>({
    url: `${BASE}/api/v1/animes/${id}`,
    headers: token ? bearer(token) : {},
  }), "anime");
  const facts = (await factsFor(token || null, [id])).get(id);
  const card = toMediaDetails(anime, facts?.malId ?? null);
  return { ...card, description: card.description ?? facts?.description ?? null };
}

function namesOfTitle(anime: AnimeTitle): string[] {
  // Russian is included on purpose: unlike AniList and MAL, Shikimori's catalog holds Russian titles.
  return [anime.englishName, anime.originalName, anime.russianName, ...(anime.synonyms ?? [])]
    .filter((name): name is string => typeof name === "string" && name.trim().length > 0);
}

function entryFromRate(rate: ShikimoriRate): TrackerEntry {
  return {
    status: STATUS_FROM_SHIKIMORI[rate.status] ?? null,
    progress: rate.episodes ?? 0,
    // Shikimori keeps favourites apart from rates; the page does not claim to know it.
    favourite: false,
    entryId: rate.id,
    score: rate.score || null,
    updatedAt: rate.updated_at ? Date.parse(rate.updated_at) : null,
  };
}

async function ratesOf(token: string, viewerId: number, mediaId: number): Promise<ShikimoriRate[]> {
  const rates = ensureOk(await client.request<ShikimoriRate[]>({
    url: `${BASE}/api/v2/user_rates?user_id=${viewerId}&target_id=${mediaId}&target_type=Anime`,
    headers: bearer(token),
  }), "rate");
  return Array.isArray(rates) ? rates : [];
}

async function entry(token: string, viewerId: number, mediaId: number): Promise<TrackerEntry | null> {
  const rate = (await ratesOf(token, viewerId, mediaId))[0];
  return rate ? entryFromRate(rate) : null;
}

async function save(token: string, viewerId: number, mediaId: number, change: { status?: TrackerStatus; progress?: number; score?: number }): Promise<TrackerEntry | null> {
  const userRate: Record<string, unknown> = { user_id: viewerId, target_id: mediaId, target_type: "Anime" };
  if (change.status) userRate.status = STATUS_TO_SHIKIMORI[change.status];
  if (change.progress != null) userRate.episodes = change.progress;
  if (change.score != null) userRate.score = change.score;
  const rate = ensureOk(await client.request<ShikimoriRate>({
    url: `${BASE}/api/v2/user_rates`,
    method: "POST",
    headers: { ...bearer(token), "Content-Type": "application/json" },
    body: JSON.stringify({ user_rate: userRate }),
  }), "save");
  return rate ? entryFromRate(rate) : null;
}

async function setFavourite(token: string, mediaId: number, favourite: boolean): Promise<void> {
  ensureOk(await client.request<unknown>({
    url: `${BASE}/api/v1/favorites/Anime/${mediaId}`,
    method: favourite ? "POST" : "DELETE",
    headers: bearer(token),
  }), favourite ? "add favourite" : "remove favourite");
}

async function remove(token: string, viewerId: number, mediaId: number): Promise<void> {
  const rate = (await ratesOf(token, viewerId, mediaId))[0];
  if (!rate) return;
  ensureOk(await client.request<unknown>({
    url: `${BASE}/api/v2/user_rates/${rate.id}`,
    method: "DELETE",
    headers: bearer(token),
  }), "delete rate");
}

async function library(token: string, viewerId: number): Promise<TrackerLibraryItem[]> {
  const rates = ensureOk(await client.request<ShikimoriRate[]>({
    url: `${BASE}/api/v2/user_rates?user_id=${viewerId}&target_type=Anime&limit=1000`,
    headers: bearer(token),
  }), "list");
  const wanted = [...new Set((rates ?? []).map((rate) => rate.target_id))];
  const facts = await factsFor(token, wanted);
  const animes = new Map<number, ShikimoriAnime>();
  for (const batch of chunks(wanted, 50)) {
    const page = ensureOk(await client.request<ShikimoriAnime[]>({
      url: `${BASE}/api/v1/animes?ids=${batch.join(",")}&limit=50`,
      headers: bearer(token),
    }), "anime batch");
    for (const anime of page) animes.set(anime.id, anime);
  }
  return (rates ?? [])
    .map((rate): TrackerLibraryItem | null => {
      const anime = animes.get(rate.target_id);
      return anime ? { media: toMediaDetails(anime, facts.get(anime.id)?.malId ?? null), entry: entryFromRate(rate) } : null;
    })
    .filter((item): item is TrackerLibraryItem => item !== null);
}

export const shikimoriProvider: TrackerProvider = {
  id: "shikimori",
  name: "Shikimori",
  capabilities: { favourite: true, import: true, refresh: true },
  redirectUri: SHIKIMORI_REDIRECT,
  configured: () => shikimoriClientId() !== "" && clientSecret() !== "",
  authorizeUrl: (state) => shikimoriAuthorizeUrl(state),
  parseRedirect,
  exchangeCode,
  refreshTokens,
  viewer,
  search,
  media,
  namesOfTitle,
  entry,
  save,
  setFavourite,
  remove,
  library,
};
