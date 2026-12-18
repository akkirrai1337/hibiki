// MyAnimeList: OAuth2 authorization code with PKCE (MAL supports only the `plain` method, so the
// challenge is the verifier itself), then REST API v2 for titles and the account's list.
//
// Every refresh rotates the refresh token - the single-flight refresh in oauth.ts exists for
// exactly that. MAL hides titles it rates as adult unless asked, so the list asks (nsfw=true): the
// list is the person's own.
import type { TrackerEntryChange, TrackerMediaDetails, TrackerStatus } from "@shared/types";
import { createJsonClient, type JsonResponse } from "../http";
import { TrackerAuthError, TrackerNotFoundError, clampScore, parseCodeRedirect, timeOf, type TrackerEntry, type TrackerLibraryItem, type TrackerProvider, type TrackerTokens } from "../provider";

declare const __MAL_CLIENT_ID__: string | undefined;
declare const __MAL_CLIENT_SECRET__: string | undefined;

const API = "https://api.myanimelist.net/v2";
const OAUTH = "https://myanimelist.net/v1/oauth2";
export const MAL_REDIRECT = "hibiki://mal-auth";
const MEDIA_FIELDS = "alternative_titles,main_picture,media_type,start_date,num_episodes";
/** The list endpoint's largest page. */
const LIST_PAGE = 1000;

const request = createJsonClient({ name: "MyAnimeList", minGapMs: 1000 });

function clientId(): string {
  return typeof __MAL_CLIENT_ID__ === "string" ? __MAL_CLIENT_ID__.trim() : "";
}

/** Only "web" MAL clients are issued a secret; an "other" (public, PKCE-only) client has none. */
function clientSecret(): string {
  return typeof __MAL_CLIENT_SECRET__ === "string" ? __MAL_CLIENT_SECRET__.trim() : "";
}

interface OAuthTokens {
  access_token: string;
  refresh_token?: string;
  expires_in?: number;
}

interface MalAnime {
  status?: string;
  id: number;
  title: string;
  synopsis?: string | null;
  main_picture?: { medium?: string | null; large?: string | null } | null;
  alternative_titles?: { synonyms?: string[] | null; en?: string | null; ja?: string | null } | null;
  media_type?: string | null;
  start_date?: string | null;
  num_episodes?: number | null;
}

interface MalListStatus {
  status?: string | null;
  score?: number | null;
  num_episodes_watched?: number | null;
  is_rewatching?: boolean | null;
  updated_at?: string | null;
}

interface MalAnimeWithStatus extends MalAnime {
  my_list_status?: MalListStatus | null;
}

interface MalListPage {
  data?: Array<{ node: MalAnime; list_status?: MalListStatus | null }> | null;
  paging?: { next?: string | null } | null;
}

const STATUS_FROM: Record<string, TrackerStatus> = {
  watching: "watching",
  completed: "completed",
  on_hold: "on_hold",
  dropped: "dropped",
  plan_to_watch: "planned",
};

/** A rewatch is a flag on MAL, on top of "completed" - what the site itself sets. */
const STATUS_TO: Record<TrackerStatus, string> = {
  watching: "watching",
  planned: "plan_to_watch",
  completed: "completed",
  dropped: "dropped",
  on_hold: "on_hold",
  rewatching: "completed",
};

function bearer(token: string): Record<string, string> {
  return { Authorization: `Bearer ${token}` };
}

function ensureOk<T>(response: JsonResponse<T>, what: string): T {
  if (response.status === 401) throw new TrackerAuthError(`MyAnimeList refused the token (${what})`);
  if (response.status === 404) throw new TrackerNotFoundError(`MyAnimeList has no such ${what}`);
  if (response.status < 200 || response.status >= 300) throw new Error(`MyAnimeList ${what} failed: HTTP ${response.status}`);
  if (response.data == null) throw new Error(`MyAnimeList ${what}: no data in the answer`);
  return response.data;
}

/** The token endpoint: a 400/401 there means the code or refresh token is no good any more. */
function tokensFrom(response: JsonResponse<OAuthTokens>, what: string): TrackerTokens {
  if (response.status === 400 || response.status === 401) throw new TrackerAuthError(`MyAnimeList refused the ${what}`);
  const data = ensureOk(response, what);
  if (!data.access_token) throw new Error(`MyAnimeList ${what}: no token in the answer`);
  return {
    accessToken: data.access_token,
    refreshToken: data.refresh_token,
    // MAL states it (about a month); an hour when it does not, so a refresh comes early, not late.
    expiresAt: Date.now() + (data.expires_in && data.expires_in > 0 ? data.expires_in : 60 * 60) * 1000,
  };
}

function tokenCall(values: Record<string, string>, what: string): Promise<TrackerTokens> {
  const secret = clientSecret();
  return request<OAuthTokens>({
    url: `${OAUTH}/token`,
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({ client_id: clientId(), ...(secret ? { client_secret: secret } : {}), ...values }).toString(),
  }).then((response) => tokensFrom(response, what));
}

function toDetails(anime: MalAnime, view: "summary" | "card" = "summary"): TrackerMediaDetails {
  const english = anime.alternative_titles?.en?.trim() || null;
  const names = [anime.title, english, anime.alternative_titles?.ja, ...(anime.alternative_titles?.synonyms ?? [])]
    .filter((name): name is string => typeof name === "string" && name.trim().length > 0);
  const year = Number(anime.start_date?.slice(0, 4));
  return {
    id: anime.id,
    malId: anime.id,
    title: anime.title,
    // The English title, or else the Japanese one, as AniList's entries carry.
    altTitle: [english, anime.alternative_titles?.ja?.trim()].find((name) => name && name !== anime.title) ?? null,
    names: [...new Set(names)],
    year: Number.isInteger(year) && year > 0 ? year : null,
    // Upper case, as AniList and Shikimori give theirs: TV, MOVIE, OVA...
    format: anime.media_type?.toUpperCase() ?? null,
    episodes: anime.num_episodes && anime.num_episodes > 0 ? anime.num_episodes : null,
    coverUrl: (view === "card" ? anime.main_picture?.large : null) ?? anime.main_picture?.medium ?? null,
    url: `https://myanimelist.net/anime/${anime.id}`,
    description: anime.synopsis?.trim() || null,
  };
}

function entryOf(status: MalListStatus): TrackerEntry {
  return {
    status: status.is_rewatching ? "rewatching" : (status.status ? STATUS_FROM[status.status] ?? null : null),
    progress: status.num_episodes_watched ?? 0,
    score: status.score && status.score > 0 ? status.score : null,
    updatedAt: timeOf(status.updated_at),
  };
}

export const myAnimeListProvider: TrackerProvider = {
  id: "mal",
  name: "MyAnimeList",
  idsAreMal: true,
  redirectUri: MAL_REDIRECT,
  configured: () => clientId() !== "",

  authorizeUrl(state, verifier) {
    const params = new URLSearchParams({
      response_type: "code",
      client_id: clientId(),
      state,
      redirect_uri: MAL_REDIRECT,
      code_challenge: verifier,
      code_challenge_method: "plain",
    });
    return `${OAUTH}/authorize?${params.toString()}`;
  },

  parseRedirect: (url) => parseCodeRedirect(url, MAL_REDIRECT),

  exchangeCode: (code, verifier) =>
    tokenCall({ grant_type: "authorization_code", code, redirect_uri: MAL_REDIRECT, code_verifier: verifier }, "sign-in code"),

  refreshTokens: (refreshToken) => tokenCall({ grant_type: "refresh_token", refresh_token: refreshToken }, "refresh token"),

  async viewer(token) {
    const user = ensureOk(await request<{ id: number; name: string; picture?: string | null }>({ url: `${API}/users/@me`, headers: bearer(token) }), "profile");
    return { id: user.id, name: user.name, avatarUrl: user.picture ?? null };
  },

  async media(token, mediaId, view) {
    const fields = view === "card" ? `${MEDIA_FIELDS},synopsis,status` : MEDIA_FIELDS;
    const anime = ensureOk(await request<MalAnime>({ url: `${API}/anime/${mediaId}?fields=${fields}`, headers: bearer(token) }), "title");
    return { ...toDetails(anime, view), finished: anime.status === "finished_airing" };
  },

  async search(token, query, limit) {
    // MAL refuses a query shorter than 3 characters or longer than 64.
    const q = query.trim().slice(0, 64);
    if (q.length < 3) return [];
    const params = new URLSearchParams({ q, limit: String(limit), fields: MEDIA_FIELDS, nsfw: "true" });
    const page = ensureOk(await request<MalListPage>({ url: `${API}/anime?${params.toString()}`, headers: bearer(token) }), "search");
    return (page.data ?? []).map((row) => toDetails(row.node));
  },

  async entry(token, _viewerId, mediaId) {
    const anime = ensureOk(await request<MalAnimeWithStatus>({ url: `${API}/anime/${mediaId}?fields=${MEDIA_FIELDS},my_list_status`, headers: bearer(token) }), "title");
    return { media: toDetails(anime), entry: anime.my_list_status ? entryOf(anime.my_list_status) : null };
  },

  async save(token, _viewerId, mediaId, change: TrackerEntryChange) {
    const form = new URLSearchParams();
    if (change.status) {
      form.set("status", STATUS_TO[change.status]);
      form.set("is_rewatching", change.status === "rewatching" ? "true" : "false");
    }
    if (change.progress != null) form.set("num_watched_episodes", String(Math.max(0, Math.floor(change.progress))));
    if (change.score != null) form.set("score", String(clampScore(change.score)));
    ensureOk(await request<MalListStatus>({
      url: `${API}/anime/${mediaId}/my_list_status`,
      method: "PUT",
      headers: { ...bearer(token), "Content-Type": "application/x-www-form-urlencoded" },
      body: form.toString(),
    }), "save");
  },

  async library(token): Promise<TrackerLibraryItem[]> {
    const items: TrackerLibraryItem[] = [];
    const seen = new Set<string>();
    let url: string | null = `${API}/users/@me/animelist?fields=list_status,${MEDIA_FIELDS}&limit=${LIST_PAGE}&nsfw=true`;
    while (url && !seen.has(url)) {
      seen.add(url);
      const page: MalListPage = ensureOk(await request<MalListPage>({ url, headers: bearer(token) }), "list");
      for (const row of page.data ?? []) {
        if (row.list_status) items.push({ media: toDetails(row.node), entry: entryOf(row.list_status) });
      }
      // Only ever MAL's own next page: the token goes with it.
      const next = page.paging?.next ?? null;
      url = next && next.startsWith(`${API}/`) ? next : null;
    }
    return items;
  },
};
