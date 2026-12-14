// What a source call's requests were answered with, for its error: a Cloudflare (or Anubis) check
// it stopped at, or the last page a site returned (see run() in runtime.ts).
import type { BridgeHandler } from "../../platform/types";
import type { SitePage } from "@shared/cloudflare";
import { isCloudflareChallenge } from "./cloudflare";
import type { NetFetchResult } from "./netFetch";

function isChallengeAnswer(result: unknown): boolean {
  const answer = result as Partial<NetFetchResult> | null;
  return !!answer && typeof answer.status === "number" && isCloudflareChallenge(answer.status, answer.headers ?? {}, answer.body ?? "");
}

/** The pages a bridge answer stopped at a Cloudflare check on. */
export function challengedUrls(kind: Parameters<BridgeHandler>[0], payload: Record<string, unknown>, result: unknown): string[] {
  if (kind === "netFetch") return isChallengeAnswer(result) ? [payload.url as string] : [];
  if (kind === "browserFetch") return isChallengeAnswer(result) ? [payload.pageUrl as string] : [];
  if (kind === "netFetchAll" && Array.isArray(result)) {
    const requests = (payload.requests as Array<{ url: string }>) ?? [];
    return result.flatMap((answer, index) => (isChallengeAnswer(answer) && requests[index] ? [requests[index].url] : []));
  }
  return [];
}

const HTML_TITLE = /<title[^>]*>([^<]{0,160})/i;

function pageOfAnswer(url: string | undefined, answer: unknown): SitePage | null {
  const result = answer as Partial<NetFetchResult> | null;
  if (!url || !URL.canParse(url) || !result || typeof result.status !== "number") return null;
  const type = Object.entries(result.headers ?? {}).find(([name]) => name.toLowerCase() === "content-type")?.[1] ?? "";
  const html = /html/i.test(String(type));
  // Only what shows a site refusing or replacing a page: a document, or any 4xx/5xx (as NetworkFailureLog.kt does).
  if (!html && result.status < 400) return null;
  const title = html ? (HTML_TITLE.exec((result.body ?? "").slice(0, 32_768))?.[1].replace(/\s+/g, " ").trim() || null) : null;
  return { url, status: result.status, title };
}

/** The last page a bridge answer was, for the error of a call that then fails (siteCheckError). */
export function pageOfBridgeAnswer(kind: Parameters<BridgeHandler>[0], payload: Record<string, unknown>, result: unknown): SitePage | null {
  if (kind === "netFetch") return pageOfAnswer(payload.url as string | undefined, result);
  if (kind === "browserFetch") return pageOfAnswer(payload.pageUrl as string | undefined, result);
  if (kind === "netFetchAll" && Array.isArray(result)) {
    const requests = (payload.requests as Array<{ url: string }>) ?? [];
    for (let i = result.length - 1; i >= 0; i--) {
      const page = pageOfAnswer(requests[i]?.url, result[i]);
      if (page) return page;
    }
  }
  return null;
}
