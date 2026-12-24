// Shikimori: OAuth2 authorization code (no PKCE, a client secret instead), REST v2 for the account's
// rates, REST v1 for titles, and a GraphQL call for what REST leaves out - the MAL id (the key the
// services share) and the synopsis as plain text.
//
// The site requires a User-Agent naming the application and allows 5 requests a second / 90 a
// minute, so every request goes through one queue spaced for the minute limit. Access tokens live a
// day; the refresh token renews them.
//
// Hot-fix (Shikimori sign-in):
// 1) shikimori.one now 301/308-redirects to shikimori.io. Node/undici fetch follows redirects but
//    STRIPS the Authorization header on cross-origin redirects, so API calls sent to shikimori.one
//    arrived at shikimori.io without Bearer token. Token exchange still looked successful (POST body
//    is preserved on 308), but whoami/currentUser saw an unauthenticated request and returned
//    200 + JSON null, which the UI surfaced as "no data in the answer"/"token not accepted".
//    Fix: use the canonical https://shikimori.io base to avoid redirects.
// 2) /api/v1/users/whoami and /api/v1/animes no longer exist (404). Use /api/users/whoami and
//    /api/animes. Profile is fetched via GraphQL currentUser first, with REST whoami as fallback,
//    and 200+null is treated as an auth rejection (not malformed data).
import type { TrackerEntryChange, TrackerMediaDetails, TrackerStatus } from "@shared/types";
import { logger } from "../../logger";
import { createJsonClient, type JsonResponse } from "../http";
import { TrackerAuthError, TrackerNotFoundError, clampScore, parseCodeRedirect, timeOf, type TrackerEntry, type TrackerLibraryItem, type TrackerProvider, type TrackerTokens } from "../provider";

declare const __SHIKIMORI_CLIENT_ID__: string | undefined;
declare const __SHIKIMORI_CLIENT_SECRET__: string | undefined;

// Canonical host (see hot-fix note above): avoids shikimori.one -> shikimori.io redirect.
const BASE = "https://shikimori.io";
export const SHIKIMORI_REDIRECT = "hibiki://shikimori-auth";
/** The GraphQL API's page size. */
const BATCH = 50;
/** The v2 rates index's largest page. */
const RATES_PAGE = 1000;

// Shikimori requires a User-Agent naming the OAuth2 application.
const request = createJsonClient({ name: "Shikimori", minGapMs: 700, userAgent: "Hibiki" });

function clientId(): string {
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

interface ShikimoriAnime {
  status?: string;
  id: number;
  name: string;
  russian?: string | null;
  kind?: string | null;
  episodes?: number | null;
  episodes_aired?: number | null;
  aired_on?: string | null;
  image?: { original?: string | null; preview?: string | null } | null;
  url?: string | null;
}

interface ShikimoriRate {
  id: number;
  target_id: number;
  score: number;
  status: string;
  episodes: number;
  updated_at?: string | null;
}

interface Facts {
  malId: number | null;
  description: string | null;
}

const STATUS_FROM: Record<string, TrackerStatus> = {
  planned: "planned",
  watching: "watching",
  rewatching: "rewatching",
  completed: "completed",
  on_hold: "on_hold",
  dropped: "dropped",
};

function bearer(token: string): Record<string, string> {
  return { Authorization: `Bearer ${token}` };
}

function ensureOk<T>(response: JsonResponse<T>, what: string): T {
  if (response.status === 401) throw new TrackerAuthError(`Shikimori refused the token (${what})`);
  if (response.status === 404) throw new TrackerNotFoundError(`Shikimori has no such ${what}`);
  if (response.status < 200 || response.status >= 300) throw new Error(`Shikimori ${what} failed: HTTP ${response.status}`);
  if (response.data == null) throw new Error(`Shikimori ${what}: no data in the answer`);
  return response.data;
}

/** The token endpoint: a 400/401 there means the code or refresh token is no good any more. */
function tokensFrom(response: JsonResponse<OAuthTokens>, what: string): TrackerTokens {
  if (response.status === 400 || response.status === 401) throw new TrackerAuthError(`Shikimori refused the ${what}`);
  const data = ensureOk(response, what);
  if (!data.access_token) throw new Error(`Shikimori ${what}: no token in the answer`);
  return {
    accessToken: data.access_token,
    refreshToken: data.refresh_token,
    expiresAt: Date.now() + (data.expires_in ?? 24 * 60 * 60) * 1000,
  };
}

function tokenCall(values: Record<string, string>, what: string): Promise<TrackerTokens> {
  return request<OAuthTokens>({
    url: `${BASE}/oauth/token`,
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({ client_id: clientId(), client_secret: clientSecret(), ...values }).toString(),
  }).then((response) => tokensFrom(response, what));
}

/** Image and page paths come relative to the site. */
function absolute(path: string | null | undefined): string | null {
  if (!path) return null;
  return path.startsWith("http") ? path : `${BASE}${path.startsWith("/") ? "" : "/"}${path}`;
}

function chunks<T>(values: T[], size: number): T[][] {
  const result: T[][] = [];
  for (let index = 0; index < values.length; index += size) result.push(values.slice(index, index + size));
  return result;
}

/**
 * The MAL id and synopsis for Shikimori ids. Best effort: a failed batch leaves its titles without
 * a shared id (in a combined view they then stay apart) rather than failing the whole list.
 */
async function factsFor(token: string, ids: number[], includeDescription = false): Promise<Map<number, Facts>> {
  const facts = new Map<number, Facts>();
  const fields = includeDescription ? "id malId description" : "id malId";
  const query = `query ($ids: String) { animes(ids: $ids, limit: ${BATCH}) { ${fields} } }`;
  for (const batch of chunks(ids, BATCH)) {
    try {
      const response = await request<{ data?: { animes?: Array<{ id: string; malId?: string | null; description?: string | null }> } }>({
        url: `${BASE}/api/graphql`,
        method: "POST",
        headers: { ...bearer(token), "Content-Type": "application/json" },
        body: JSON.stringify({ query, variables: { ids: batch.join(",") } }),
      });
      for (const anime of ensureOk(response, "title lookup").data?.animes ?? []) {
        const malId = Number(anime.malId);
        facts.set(Number(anime.id), { malId: Number.isInteger(malId) && malId > 0 ? malId : null, description: anime.description ?? null });
      }
    } catch (error) {
      if (error instanceof TrackerAuthError) throw error;
      logger.warn("tracking", `Shikimori title lookup failed for ${batch.length} title(s): ${error instanceof Error ? error.message : String(error)}`);
    }
  }
  return facts;
}

function toDetails(anime: ShikimoriAnime, facts: Facts | undefined, view: "summary" | "card" = "summary"): TrackerMediaDetails {
  const russian = anime.russian?.trim() || null;
  const year = Number(anime.aired_on?.slice(0, 4));
  return {
    id: anime.id,
    malId: facts?.malId ?? null,
    title: anime.name,
    altTitle: russian && russian !== anime.name ? russian : null,
    names: [anime.name, russian].filter((name): name is string => Boolean(name)),
    year: Number.isInteger(year) && year > 0 ? year : null,
    format: anime.kind?.toUpperCase() ?? null,
    episodes: anime.episodes && anime.episodes > 0 ? anime.episodes : null,
    coverUrl: absolute((view === "card" ? anime.image?.original : null) ?? anime.image?.preview),
    url: absolute(anime.url) ?? `${BASE}/animes/${anime.id}`,
    description: facts?.description ?? null,
  };
}

type RateFields = Pick<ShikimoriRate, "status" | "episodes" | "score" | "updated_at">;

function entryOf(rate: RateFields): TrackerEntry {
  return {
    status: STATUS_FROM[rate.status] ?? null,
    progress: rate.episodes ?? 0,
    score: rate.score > 0 ? rate.score : null,
    updatedAt: timeOf(rate.updated_at),
  };
}

async function restEntry(token: string, viewerId: number, mediaId: number): Promise<TrackerEntry | null> {
  const rates = ensureOk(await request<ShikimoriRate[]>({
    url: `${BASE}/api/v2/user_rates?user_id=${viewerId}&target_id=${mediaId}&target_type=Anime`,
    headers: bearer(token),
  }), "entry");
  if (!Array.isArray(rates) || (rates.length && rates[0]?.target_id !== mediaId)) throw new Error("Invalid Shikimori entry");
  return rates[0] ? entryOf(rates[0]) : null;
}

/**
 * Titles' names on Shikimori - its own and the Russian one - by MyAnimeList id, which Shikimori's
 * ids are. Public data, asked without an account; whatever Shikimori refuses or fails is left out.
 */
export async function shikimoriNamesByMalIds(malIds: number[]): Promise<Map<number, string[]>> {
  const names = new Map<number, string[]>();
  for (const batch of chunks(malIds, BATCH)) {
    try {
      const response = await request<ShikimoriAnime[]>({ url: `${BASE}/api/animes?ids=${batch.join(",")}&limit=${BATCH}` });
      if (response.status < 200 || response.status >= 300 || !Array.isArray(response.data)) {
        logger.warn("tracking", `Shikimori names for an import: HTTP ${response.status}`);
        break;
      }
      for (const anime of response.data) {
        names.set(anime.id, [anime.russian?.trim(), anime.name?.trim()].filter((name): name is string => Boolean(name)));
      }
    } catch (error) {
      logger.warn("tracking", `Shikimori names for an import: ${error instanceof Error ? error.message : String(error)}`);
      break;
    }
  }
  return names;
}

async function animesByIds(token: string, ids: number[]): Promise<Map<number, ShikimoriAnime>> {
  const animes = new Map<number, ShikimoriAnime>();
  for (const batch of chunks(ids, BATCH)) {
    const page = ensureOk(await request<ShikimoriAnime[]>({
      url: `${BASE}/api/animes?ids=${batch.join(",")}&limit=${BATCH}`,
      headers: bearer(token),
    }), "titles");
    for (const anime of page) animes.set(anime.id, anime);
  }
  return animes;
}

async function allRates(token: string, viewerId: number): Promise<ShikimoriRate[]> {
  const rates = new Map<number, ShikimoriRate>();
  for (let page = 1; page <= 50; page++) {
    const batch = ensureOk(await request<ShikimoriRate[]>({
      url: `${BASE}/api/v2/user_rates?user_id=${viewerId}&target_type=Anime&page=${page}&limit=${RATES_PAGE}`,
      headers: bearer(token),
    }), "list");
    const before = rates.size;
    for (const rate of batch) rates.set(rate.id, rate);
    // A short page is the last; one that brought nothing new means the server ignores paging.
    if (batch.length < RATES_PAGE || rates.size === before) break;
  }
  return [...rates.values()];
}

export const shikimoriProvider: TrackerProvider = {
  id: "shikimori",
  name: "Shikimori",
  idsAreMal: true,
  redirectUri: SHIKIMORI_REDIRECT,
  configured: () => clientId() !== "" && clientSecret() !== "",

  authorizeUrl(state) {
    const params = new URLSearchParams({ client_id: clientId(), redirect_uri: SHIKIMORI_REDIRECT, response_type: "code", scope: "user_rates", state });
    return `${BASE}/oauth/authorize?${params.toString()}`;
  },

  parseRedirect: (url) => parseCodeRedirect(url, SHIKIMORI_REDIRECT),

  exchangeCode: (code) => tokenCall({ grant_type: "authorization_code", code, redirect_uri: SHIKIMORI_REDIRECT }, "sign-in code"),

  refreshTokens: (refreshToken) => tokenCall({ grant_type: "refresh_token", refresh_token: refreshToken }, "refresh token"),

  async viewer(token) {
    // Prefer GraphQL: the REST whoami endpoint has changed paths over time and returns 200 + JSON
    // null (not 401) when the token is not accepted, which would be misread as "no data".
    const gql = await request<{ data?: { currentUser?: { id: string | number; nickname: string; avatarUrl?: string | null } | null } | null; errors?: unknown[] }>({
      url: `${BASE}/api/graphql`,
      method: "POST",
      headers: { ...bearer(token), "Content-Type": "application/json" },
      body: JSON.stringify({ query: "{ currentUser { id nickname avatarUrl } }" }),
    });
    if (gql.status === 401) throw new TrackerAuthError("Shikimori refused the token (profile)");
    const current = gql.data?.data?.currentUser;
    if (gql.status >= 200 && gql.status < 300 && current?.id) {
      return { id: Number(current.id), name: current.nickname, avatarUrl: absolute(current.avatarUrl) };
    }

    // Fallback to REST whoami for older API behavior.
    const response = await request<{ id: number; nickname: string; avatar?: string | null; image?: { x160?: string | null } | null }>({
      url: `${BASE}/api/users/whoami`,
      headers: bearer(token),
    });
    if (response.status === 401) throw new TrackerAuthError("Shikimori refused the token (profile)");
    if (response.status >= 200 && response.status < 300 && response.data == null) {
      throw new TrackerAuthError("Shikimori did not accept the token (profile)");
    }
    const user = ensureOk(response, "profile");
    return { id: user.id, name: user.nickname, avatarUrl: absolute(user.image?.x160 ?? user.avatar) };
  },

  async media(token, mediaId, view) {
    // The REST detail endpoint includes a description even when the caller only needs a link.
    const anime = (await animesByIds(token, [mediaId])).get(mediaId);
    if (!anime) throw new TrackerNotFoundError("Shikimori has no such title");
    const facts = await factsFor(token, [mediaId], view === "card");
    return { ...toDetails(anime, facts.get(mediaId), view), finished: anime.status === "released" };
  },

  async search(token, query, limit) {
    const q = query.trim();
    if (!q) return [];
    const params = new URLSearchParams({ search: q, limit: String(limit) });
    const animes = ensureOk(await request<ShikimoriAnime[]>({ url: `${BASE}/api/animes?${params.toString()}`, headers: bearer(token) }), "search");
    // Shikimori's anime ids are MyAnimeList's: the shared id without a lookup per result.
    return animes.map((anime) => toDetails(anime, { malId: anime.id, description: null }));
  },

  async entry(token, viewerId, mediaId) {
    const media = await this.media(token, mediaId);
    return { media, entry: await restEntry(token, viewerId, mediaId) };
  },

  async syncEntry(token, viewerId, mediaId) {
    const query = "query ($ids: String) { animes(ids: $ids, limit: 1) { id episodes userRate { id status episodes score } } }";
    type SyncAnime = { id: string; episodes: number; userRate?: (RateFields & { id: string }) | null };
    const result = ensureOk(await request<{ data?: { animes?: SyncAnime[] }; errors?: unknown[] }>({
      url: `${BASE}/api/graphql`,
      method: "POST",
      headers: { ...bearer(token), "Content-Type": "application/json" },
      body: JSON.stringify({ query, variables: { ids: String(mediaId) } }),
    }), "sync");
    const anime = result.data?.animes?.find((item) => Number(item?.id) === mediaId);
    if (!anime || !Number.isInteger(anime.episodes) || anime.episodes < 0) {
      throw new Error("Shikimori sync: missing title or episode count");
    }
    // A missing private field is not proof that the account has no entry.
    const rate = anime.userRate;
    const entry = rate?.id && !result.errors?.length && Number.isInteger(rate.episodes) && rate.episodes >= 0 && STATUS_FROM[rate.status]
      ? entryOf(rate)
      : await restEntry(token, viewerId, mediaId);
    return { media: { episodes: anime.episodes || null }, entry };
  },

  async save(token, viewerId, mediaId, change: TrackerEntryChange) {
    // One call for a new entry and an existing one alike, as Tachiyomi's Shikimori tracker does.
    const userRate: Record<string, unknown> = { user_id: viewerId, target_id: mediaId, target_type: "Anime" };
    if (change.status) userRate.status = change.status;
    if (change.progress != null) userRate.episodes = Math.max(0, Math.floor(change.progress));
    if (change.score != null) userRate.score = clampScore(change.score);
    ensureOk(await request<ShikimoriRate>({
      url: `${BASE}/api/v2/user_rates`,
      method: "POST",
      headers: { ...bearer(token), "Content-Type": "application/json" },
      body: JSON.stringify({ user_rate: userRate }),
    }), "save");
  },

  async library(token, viewerId): Promise<TrackerLibraryItem[]> {
    const rates = await allRates(token, viewerId);
    const ids = [...new Set(rates.map((rate) => rate.target_id))];
    const animes = await animesByIds(token, ids);
    const facts = await factsFor(token, ids);
    const items: TrackerLibraryItem[] = [];
    for (const rate of rates) {
      const anime = animes.get(rate.target_id);
      if (anime) items.push({ media: toDetails(anime, facts.get(anime.id)), entry: entryOf(rate) });
      else logger.debug("tracking", `Shikimori rate ${rate.id}: title ${rate.target_id} not returned, left out`);
    }
    return items;
  },
};
