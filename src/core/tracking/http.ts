// One JSON-over-HTTP client per tracker host: a queue that spaces a burst out under the service's
// rate limit, one wait-and-retry on 429, and the body parsed in one place.
//
// Per host on purpose - a slow Shikimori import must not hold up a MyAnimeList save - which is why
// this is a factory and not one module-level queue. (AniList keeps its own in anilist.ts: GraphQL
// errors come back differently.)
import { logger } from "../logger";
import { getPlatform } from "../platform";

export interface JsonResponse<T> {
  status: number;
  /** The parsed body, or null when it was not JSON (an outage page, an empty 204). */
  data: T | null;
}

export interface JsonRequest {
  url: string;
  method?: string;
  headers?: Record<string, string>;
  body?: string;
  timeoutMs?: number;
}

export type JsonClient = <T>(request: JsonRequest) => Promise<JsonResponse<T>>;

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

export function createJsonClient(options: { name: string; minGapMs: number; userAgent?: string }): JsonClient {
  let queue: Promise<unknown> = Promise.resolve();
  let lastRequestAt = 0;

  async function send<T>(request: JsonRequest): Promise<JsonResponse<T>> {
    const wait = lastRequestAt + options.minGapMs - Date.now();
    if (wait > 0) await sleep(wait);
    const method = request.method ?? "GET";
    // The path only: a query string can carry a search someone typed.
    const what = `${method} ${new URL(request.url).pathname}`;
    try {
      for (let attempt = 0; ; attempt++) {
        const startedAt = Date.now();
        const response = await getPlatform().http.request({
          url: request.url,
          retry: attempt > 0,
          method,
          headers: {
            Accept: "application/json",
            ...(options.userAgent ? { "User-Agent": options.userAgent } : {}),
            ...request.headers,
          },
          body: request.body,
          timeoutMs: request.timeoutMs ?? 20_000,
        });
        logger.debug("tracking", `${options.name} ${what}: http ${response.status} in ${Date.now() - startedAt}ms`);
        if (response.status === 429 && attempt === 0) {
          const retryAfter = Number(response.headers["retry-after"]?.[0]);
          const waitSeconds = Number.isFinite(retryAfter) && retryAfter > 0 ? Math.min(retryAfter, 120) : 30;
          logger.warn("tracking", `${options.name} rate limit hit; retrying in ${waitSeconds}s`);
          await sleep(waitSeconds * 1000);
          continue;
        }
        let data: T | null = null;
        try {
          data = response.body ? (JSON.parse(response.body) as T) : null;
        } catch {
          // Not JSON: reported by the caller through the status.
        }
        return { status: response.status, data };
      }
    } finally {
      lastRequestAt = Date.now();
    }
  }

  return <T>(request: JsonRequest): Promise<JsonResponse<T>> => {
    const run = queue.then(() => send<T>(request));
    queue = run.catch(() => undefined);
    return run;
  };
}
