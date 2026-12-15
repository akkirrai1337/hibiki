// One JSON-over-HTTP client per tracker host: a single queue so a burst is spaced out under the
// service's rate limit, a Retry-After wait on 429, and JSON parsing in one place.
//
// Per host on purpose - a slow Shikimori import must not delay an AniList push - which is why this
// is a factory and not a shared module-level queue.
import { getPlatform } from "../platform";

export interface JsonResponse<T> {
  status: number;
  /** The parsed body, or null when it was not JSON (an outage page, an empty 204). */
  data: T | null;
  text: string;
}

export interface JsonRequest {
  url: string;
  method?: string;
  headers?: Record<string, string>;
  body?: string;
  timeoutMs?: number;
}

export interface JsonClient {
  request<T>(request: JsonRequest): Promise<JsonResponse<T>>;
}

export function createJsonClient(options: { minGapMs: number; userAgent?: string }): JsonClient {
  let queue: Promise<unknown> = Promise.resolve();
  let lastRequestAt = 0;

  const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

  async function spaced<T>(request: JsonRequest): Promise<JsonResponse<T>> {
    const wait = lastRequestAt + options.minGapMs - Date.now();
    if (wait > 0) await sleep(wait);
    try {
      for (let attempt = 0; ; attempt++) {
        const response = await getPlatform().http.request({
          url: request.url,
          method: request.method ?? "GET",
          headers: {
            Accept: "application/json",
            ...(options.userAgent ? { "User-Agent": options.userAgent } : {}),
            ...request.headers,
          },
          body: request.body,
          timeoutMs: request.timeoutMs ?? 20_000,
        });
        if (response.status === 429 && attempt === 0) {
          const retryAfter = Number(response.headers["retry-after"]?.[0]);
          const waitSeconds = Number.isFinite(retryAfter) && retryAfter > 0 ? retryAfter : 30;
          await sleep(waitSeconds * 1000);
          continue;
        }
        let data: T | null = null;
        try {
          data = JSON.parse(response.body) as T;
        } catch {
          // Not JSON: an outage page, or an empty body on 204.
        }
        return { status: response.status, data, text: response.body };
      }
    } finally {
      lastRequestAt = Date.now();
    }
  }

  return {
    request<T>(request: JsonRequest): Promise<JsonResponse<T>> {
      const run = queue.then(() => spaced<T>(request));
      queue = run.catch(() => undefined);
      return run;
    },
  };
}
