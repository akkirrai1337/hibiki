import type { TrafficBucket } from "@shared/types";
import type { HttpPort } from "../platform/types";
import { countDataBytes } from "./networkConfig";

const buckets = new Map<string, TrafficBucket>();
const services = new Map([
  ["graphql.anilist.co", "anilist"], ["api.myanimelist.net", "mal"], ["myanimelist.net", "mal"],
  ["shikimori.one", "shikimori"], ["shikimori.io", "shikimori"], ["api.aniskip.com", "aniskip"],
  ["anime-kitsu.strem.fun", "art"], ["v3-cinemeta.strem.io", "art"],
]);

function bucket(url: string, purpose?: string) {
  let domain = "unknown";
  try { domain = new URL(url).hostname; } catch { /* never store the raw input */ }
  purpose ??= services.get(domain) ?? "source";
  if (buckets.size >= 512 && !buckets.has(purpose + ":" + domain)) domain = "other";
  const key = purpose + ":" + domain;
  const row = buckets.get(key) ?? { purpose, domain, requests: 0, hits: 0, errors: 0, retries: 0, transferred: 0, decoded: 0, unknownSize: 0 };
  buckets.set(key, row);
  return row;
}

export const trafficBreakdown = () => Array.from(buckets.values(), (item) => ({ ...item }));
export function cacheHit(url: string, purpose?: string) {
  bucket(url, purpose).hits++;
}

function transfer(row: TrafficBucket, size: number) {
  if (Number.isSafeInteger(size) && size >= 0) row.transferred += size;
  else row.unknownSize++;
}

export function countImage(url: string, status: number, cached: boolean, length?: string) {
  const parsed = new URL(url);
  const kind = parsed.hostname === "wsrv.nl" ? parsed.searchParams.get("hibiki") : null;
  const row = bucket(url, kind === "logo" || kind === "banner" ? kind : "poster");
  row.requests++;
  if (cached || status === 304) { row.hits++; return; }
  if (!status || status >= 400) row.errors++;
  transfer(row, Number(length));
}

export function measuredHttp(port: HttpPort): HttpPort {
  return {
    async request(input) {
      const row = bucket(input.url, input.purpose);
      row.requests++;
      if (input.retry) row.retries++;
      try {
        const result = await port.request(input);
        // AniSkip answers 404 for an episode it has no times for: an answer, not a failure.
        if (result.status >= 400 && !(result.status === 404 && row.purpose === "aniskip")) row.errors++;
        if (result.status === 304) row.hits++;
        const decoded = new TextEncoder().encode(result.body).byteLength;
        row.decoded += decoded;
        const empty = result.status === 304 || result.status === 204 || input.method === "HEAD";
        const bytes = empty ? 0 : result.transferredBytes ?? Number(result.headers?.["content-length"]?.[0]);
        transfer(row, bytes);
        // The historical daily counter uses the decoded size as an estimate for chunked replies.
        countDataBytes(Number.isFinite(bytes) ? bytes : decoded, input.url);
        return result;
      } catch (error) {
        row.errors++;
        row.unknownSize++;
        throw error;
      }
    },
  };
}
