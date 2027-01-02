// api.yani.tv, YummyAnime's own JSON API: requests, the session, and the errors it answers with.
import type { SourceContext } from "../types";

const BASE_URL = "https://api.yani.tv";
export const SITE_URL = "https://ru.yummyani.me";
/** Identifies the application, not a person; the API wants one on every request. */
const APPLICATION_TOKEN = "wawegr8j13it4rdw";
const TOKEN_KEY = "session_token";
const TOKEN_DATE_KEY = "session_token_at";
/** The site asks for a new token every two or three days, so a session in use does not run out. */
const TOKEN_RENEW_MS = 2 * 24 * 60 * 60_000;

const BASE_HEADERS = { Lang: "ru", "X-Application": APPLICATION_TOKEN };

type Params = Record<string, string | number | null | undefined>;

export function withQuery(path: string, params: Params): string {
  const query = Object.entries(params)
    .filter(([, value]) => value !== null && value !== undefined)
    .map(([key, value]) => `${encodeURIComponent(key)}=${encodeURIComponent(String(value))}`)
    .join("&");
  return query ? `${path}?${query}` : path;
}

/** A public read. The headers never vary, so the host's caches and title snapshots recognise the request. */
export async function get<T>(context: SourceContext, path: string, params: Params = {}): Promise<T> {
  const response = await context.fetch(BASE_URL + withQuery(path, params), { headers: BASE_HEADERS });
  if (!response.ok) throw new Error(`YummyAnime returned HTTP ${response.status}`);
  return (JSON.parse(response.body) as { response: T }).response;
}

/** The API answers with a JSON envelope; its errors carry a human message worth showing. */
function apiError(status: number, body: string): Error {
  try {
    const { error } = JSON.parse(body) as { error?: unknown };
    if (error) return new Error(String(error));
  } catch {
    // Not JSON: the status is all there is.
  }
  return new Error(`YummyAnime returned HTTP ${status}`);
}

/** A request made as the signed-in account, when there is one. */
export async function callApi<T>(context: SourceContext, method: "GET" | "POST" | "PUT" | "PATCH" | "DELETE", path: string, body?: unknown): Promise<T> {
  const token = context.storage.get(TOKEN_KEY);
  const response = await context.fetch(BASE_URL + path, {
    method,
    // What was just posted, voted or read has to be in the next answer.
    fresh: true,
    headers: {
      ...BASE_HEADERS,
      // The site's own scheme, not Bearer.
      ...(token ? { Authorization: `Yummy ${token}` } : {}),
      ...(body === undefined ? {} : { "Content-Type": "application/json" }),
    },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  });
  if (!response.ok) throw apiError(response.status, response.body);
  if (!response.body.trim()) return undefined as T;
  const envelope = JSON.parse(response.body) as { response: T; error?: unknown } | null;
  if (envelope?.error) throw apiError(response.status, response.body);
  return envelope?.response as T;
}

export function saveToken(context: SourceContext, token: string): void {
  context.storage.set(TOKEN_KEY, token);
  context.storage.set(TOKEN_DATE_KEY, String(Date.now()));
}

/** Renews the token when it is due. A failure changes nothing: the one in use still works. */
export async function keepSession(context: SourceContext): Promise<void> {
  if (!isSignedIn(context) || Date.now() - Number(context.storage.get(TOKEN_DATE_KEY) ?? 0) < TOKEN_RENEW_MS) return;
  const renewed = await callApi<{ token?: string | null } | null>(context, "GET", "/profile/token").catch(() => null);
  if (renewed?.token) saveToken(context, renewed.token);
}

export const isSignedIn = (context: SourceContext) => !!context.storage.get(TOKEN_KEY);
export const forgetToken = (context: SourceContext) => context.storage.remove(TOKEN_KEY);

export function requireAccount(context: SourceContext): void {
  if (!isSignedIn(context)) throw new Error("Not signed in to YummyAnime");
}

export function text(value: unknown): string | null {
  if (value === null || value === undefined) return null;
  return String(value).trim() || null;
}

/** The API's links come without a scheme. */
export function link(value: unknown): string | null {
  const url = text(value);
  return url?.startsWith("//") ? `https:${url}` : url;
}
