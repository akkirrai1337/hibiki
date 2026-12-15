// Turning a resolve's captures into streams: which URLs count, checking they answer, and the headers
// and cookies the player needs to request them.
import { BrowserWindow } from "electron";
import type { PlayerLink, SubtitleTrack } from "@shared/types";
import { logger } from "../../../core/logger";
import { type ScriptTarget, type CaptureKind, type Capture } from "./page";
import { resolverUrlLabel, withTimeout } from "./navigation";

const VALIDATION_TIMEOUT_MS = 10_000;
const MAX_VALIDATION_CONCURRENCY = 3;

// Same net a bare <video src> or hls.js request would resolve to - not sniffing content-type,
// because captures come from a network-request hook (see below) that only sees the URL, same as
// Android's shouldInterceptRequest-based capture.
export const MEDIA_URL_PATTERN = /\.(m3u8|mpd|mp4)(\?|#|$)/i;
const PLAYLIST_URL_PATTERN = /\.m3u8(\?|#|$)/i;
const PLAYLIST_HEAD_BYTES = 2048;

// Transport framing, per-request scope, and conditional/caching headers: all of them describe the
// one request they were captured from, not the stream. Cookies are dropped here and re-added below
// from the media CDN's own jar rather than the embed page's.
const REPLAYABLE_HEADER_DENYLIST = new Set([
  "host",
  "connection",
  "content-length",
  "accept-encoding",
  "range",
  "if-range",
  "if-none-match",
  "if-modified-since",
  "if-match",
  "if-unmodified-since",
  "cookie",
  "te",
  "trailer",
  "transfer-encoding",
  "upgrade",
  "priority",
  "content-type",
]);

// Not every matching request is real content - a JS video-player library (Plyr, Video.js, ...)
// commonly has its <video> element point at a tiny placeholder/poster asset on its own CDN before
// the page ever loads whatever it's actually meant to play, and that placeholder request matches
// MEDIA_URL_PATTERN just as well as a real stream would (seen live: cdn.plyr.io/static/blank.mp4
// captured as a "candidate" for an Alloha resolve, ahead of the two real streams it also found).
export const PLACEHOLDER_URL_PATTERN = /cdn\.plyr\.io\/static\/blank\.mp4/i;

export interface ResolvedStream {
  url: string;
  type: string; // "HLS" | "MP4" | "DASH" - matches the Node-resolver contract (see execute.ts)
  quality: string | null;
  audioTrack?: string | null;
  headers: Record<string, string>;
  segments: [];
  subtitles?: SubtitleTrack[];
}

function streamTypeForUrl(url: string): string {
  const clean = url.split("?")[0].split("#")[0].toLowerCase();
  if (clean.endsWith(".m3u8")) return "HLS";
  if (clean.endsWith(".mpd")) return "DASH";
  return "MP4";
}

const CAPTURE_KIND_RANK: Record<CaptureKind, number> = { master: 0, video: 1, audio: 2, stream: 3, network: 4 };

// Validates a captured URL from *inside* the same browsing context that captured it (the resolve
// window/frame itself), not via this process's own fetch(). Node's fetch (undici) and Chromium's
// network stack are genuinely different TLS/HTTP clients (different ClientHello, ALPN, connection
// reuse, ...) - a CDN that fingerprints the request (seen live: vkvideo.cloud, via Alloha) can
// happily serve the real player (which also runs inside Chromium, via hls.js/dash.js's own
// fetch/XHR) while rejecting a validation check made from Node, producing a false negative that
// throws away a URL that would actually have played fine. Running the check through the same
// engine the eventual player uses removes that mismatch.
export interface StreamProbe {
  reachable: boolean;
  /** First bytes of the response, for playlists only - empty for everything else. */
  head: string;
}

/**
 * One reachability check per captured URL, cached for the whole resolve.
 *
 * For an HLS playlist the first couple of kilobytes come back with it, which is what tells a master
 * playlist (an index of every rendition) apart from a media playlist (one rendition's segments) -
 * see the probe loop, which stops the moment it has a master. Everything else asks for a single
 * byte, because a CDN that ignores Range would otherwise start sending a whole video file.
 */
async function probeStream(
  target: ScriptTarget,
  url: string,
  deadline: number,
  cache: Map<string, Promise<StreamProbe>>,
): Promise<StreamProbe> {
  const existing = cache.get(url);
  if (existing) return existing;

  const wantsHead = PLAYLIST_URL_PATTERN.test(url);
  const range = wantsHead ? `bytes=0-${PLAYLIST_HEAD_BYTES - 1}` : "bytes=0-0";
  const probe = (async (): Promise<StreamProbe> => {
    const startedAt = Date.now();
    try {
      const timeoutMs = Math.min(VALIDATION_TIMEOUT_MS, deadline - Date.now());
      const result = (await withTimeout(target.executeJavaScript(`
        (function () {
          var controller = new AbortController();
          var timer = setTimeout(function () { controller.abort(); }, ${VALIDATION_TIMEOUT_MS});
          return fetch(${JSON.stringify(url)}, { method: "GET", headers: { Range: ${JSON.stringify(range)} }, signal: controller.signal })
            .then(function (r) {
              if (!${JSON.stringify(wantsHead)}) return { ok: r.ok, status: r.status, head: "" };
              return r.text().then(function (text) {
                return { ok: r.ok, status: r.status, head: String(text).slice(0, ${PLAYLIST_HEAD_BYTES}) };
              });
            })
            .catch(function () { return { ok: false, status: 0, head: "" }; })
            .finally(function () { clearTimeout(timer); });
        })();
      `), timeoutMs, `Stream validation timed out for ${url}`)) as { ok: boolean; status: number; head: string };
      const reachable = result.ok || result.status === 206;
      logger.debug("resolve", `browser candidate validation ${reachable ? "ok" : "failed"} in ${Date.now() - startedAt}ms: ${resolverUrlLabel(url)} status=${result.status}`);
      return { reachable, head: result.head ?? "" };
    } catch (error) {
      logger.warn("resolve", `browser candidate validation errored after ${Date.now() - startedAt}ms: ${resolverUrlLabel(url)}; ${String(error)}`);
      return { reachable: false, head: "" };
    }
  })();
  cache.set(url, probe);
  return probe;
}

export async function buildResult(
  pageCaptures: Capture[],
  networkCaptures: Capture[],
  link: PlayerLink,
  win: BrowserWindow,
  target: ScriptTarget,
  deadline: number,
  probes: Map<string, Promise<StreamProbe>>,
  capturedRequestHeaders: ReadonlyMap<string, Record<string, string>>,
): Promise<ResolvedStream[]> {
  const buildStartedAt = Date.now();
  const seen = new Set<string>();
  const combined = [...pageCaptures, ...networkCaptures]
    .filter((c) => !PLACEHOLDER_URL_PATTERN.test(c.url))
    .filter((c) => (seen.has(c.url) ? false : (seen.add(c.url), true)))
    .sort((a, b) => CAPTURE_KIND_RANK[a.kind] - CAPTURE_KIND_RANK[b.kind]);
  if (combined.length === 0) throw new Error("Browser resolver found no playable stream");
  logger.debug("resolve", `browser candidates collected: ${combined.length} (${combined.map((capture) => `${capture.kind}/${capture.quality ?? "?"}@${resolverUrlLabel(capture.url)}`).join(", ")})`);

  // Refreshed after capture, not before - a Cloudflare-style clearance cookie set while the page
  // ran (exactly what challenge() exists for elsewhere in this app) needs to be in the header set
  // handed back for the *next* request (the actual stream fetch), not the embed page's own load.
  const baseHeaders: Record<string, string> = {
    ...(link.headers ?? {}),
    "User-Agent": win.webContents.getUserAgent(),
    Referer: link.url,
    Accept: "*/*",
    "Sec-Fetch-Dest": "video",
    "Sec-Fetch-Mode": "no-cors",
    "Sec-Fetch-Site": "cross-site",
  };
  // Browser-runtime streams were requested by the third-party embed page itself. Some CDNs
  // validate Origin as well as Referer (Alloha's vkvideo.cloud endpoint returns 403 to hls.js
  // without it even though the exact same signed URL works inside alloha.yani.tv), so preserve
  // that request identity when the stream moves into Hibiki's renderer.
  try {
    baseHeaders.Origin = new URL(link.url).origin;
  } catch {
    // The URL was already usable enough to load in the browser resolver; leave malformed edge
    // cases to the existing validation/fallback path rather than failing a successful capture.
  }
  // Prefer candidates that a same-page fetch can validate. That fetch is still subject to CORS,
  // though, while media elements and Hibiki's player are not (the latter has response headers
  // relaxed in playerHeaders.ts). MegaPlay is the important real-world case: its player visibly
  // consumes the captured HLS URL, but a script fetch from the same frame is rejected, which used
  // to misclassify every Anichi stream as dead and force the raw EMBED iframe. Android already
  // trusts these browser captures and lets the player perform the authoritative media request.
  const reachable = new Array<boolean>(combined.length).fill(false);
  let nextValidation = 0;
  async function validateWorker(): Promise<void> {
    for (;;) {
      const index = nextValidation++;
      if (index >= combined.length) return;
      // A resolver explicitly calling master()/video()/stream() is authoritative provider logic,
      // equivalent to a NODE resolver returning the URL directly. Validating it again was both
      // redundant and expensive for cross-origin players such as MegaPlay. Requests merely seen
      // in the network log are less trustworthy and still take the existing reachability check.
      if (combined[index].kind !== "network") {
        reachable[index] = true;
        continue;
      }
      reachable[index] = (await probeStream(target, combined[index].url, deadline, probes)).reachable;
    }
  }
  // URLs the probe loop already checked answer from the cache, so this is usually far less work
  // than it looks - most often none at all.
  await Promise.all(Array.from({ length: Math.min(MAX_VALIDATION_CONCURRENCY, combined.length) }, validateWorker));
  const reachableCaptures = combined.filter((_capture, index) => reachable[index]);
  const selected = reachableCaptures.length > 0 ? reachableCaptures : combined;
  logger.info("resolve", `browser candidate checks finished in ${Date.now() - buildStartedAt}ms: reachable=${reachableCaptures.length}/${combined.length}; returning=${selected.length}`);
  if (reachableCaptures.length === 0) {
    logger.warn("resolve", `same-page validation was blocked for ${combined.length} captured stream(s); returning browser captures`);
  }
  return Promise.all(selected.map(async (capture): Promise<ResolvedStream> => {
    // Cookies belong to the media CDN, not to the embed page. The hidden browser and the renderer
    // share Electron's session, but hls.js uses a cross-origin XHR without credentials, so Chromium
    // does not attach those CDN cookies by itself. Android explicitly refreshes CookieManager for
    // every captured stream URL for the same reason. The old code instead copied MegaPlay's own
    // cookies onto cdn.imgnex.top, leaving out the clearance/token cookie that made the capture's
    // browser request work and producing the 403 seen as hls.js levelLoadError.
    const streamCookies = await win.webContents.session.cookies.get({ url: capture.url });
    const capturedHeaders = capturedRequestHeaders.get(capture.url);
    const headers = { ...baseHeaders, ...(capturedHeaders ?? {}) };
    // Chromium owns these headers, and a captured value is about the *hidden* request rather than
    // the one being made. That matters more than it looks: registered headers are spread over every
    // later request to the same origin (see playerHeaders.ts), so one captured `Range: bytes=0-`
    // from a progressive MP4 would pin every segment and every seek to the start of the file, and a
    // captured validator would answer 304 to a request that needs a body.
    for (const name of Object.keys(headers)) {
      if (REPLAYABLE_HEADER_DENYLIST.has(name.toLowerCase())) delete headers[name];
    }
    if (streamCookies.length > 0) headers.Cookie = streamCookies.map((cookie) => `${cookie.name}=${cookie.value}`).join("; ");
    logger.debug(
      "resolve",
      `captured browser headers for ${new URL(capture.url).hostname}: ${capturedHeaders ? Object.keys(capturedHeaders).join(", ") : "none"}`,
    );
    return {
      url: capture.url,
      type: streamTypeForUrl(capture.url),
      quality: capture.quality,
      audioTrack: capture.track ?? null,
      headers,
      segments: [],
    };
  }));
}
