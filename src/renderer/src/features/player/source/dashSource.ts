// The dash.js path for a DIRECT_DASH stream: creates the player, routes requests through the stream
// proxy where there is one, gives up on a manifest that plays nothing, and fills in codecs a manifest
// leaves out. Log scopes: player:load (the trace), player:dash.
import type { MediaPlayerClass } from "dashjs";
import { fillMissingCodecs } from "@/lib/dashCodecs";
import { streamRequestUrl, usesStreamProxy } from "@/lib/streamProxy";
import { log } from "@/lib/log";
import { DashErrorPolicy } from "../streamPolicy";
import type { SourceContext } from "./types";

// A CDN returned HTTP 200 and Content-Length: 148 for a body that expanded to
// gigabytes of repeated HTML. Count decoded bytes before buffering them. This
// limit only applies to the codec probe, never to playback segments.
const MAX_PROBE_BYTES = 16 * 1024 * 1024;

async function readProbe(response: Response, controller: AbortController): Promise<Uint8Array> {
  if (!response.body) throw new Error("Missing DASH response body");
  const rejectBody = (message: string): never => {
    const error = new Error(message);
    controller.abort(error);
    throw error;
  };
  const reader = response.body.getReader();
  let bytes = new Uint8Array(0);
  let size = 0;
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      const next = size + value.byteLength;
      if (next > MAX_PROBE_BYTES) rejectBody("DASH probe exceeded size limit");
      if (next > bytes.length) {
        const grown = new Uint8Array(Math.min(MAX_PROBE_BYTES, Math.max(next, bytes.length * 2)));
        grown.set(bytes);
        bytes = grown;
      }
      bytes.set(value, size);
      if (size < 128) {
        const prefix = new TextDecoder().decode(bytes.subarray(0, Math.min(next, 128)));
        if (/^\s*<(?:!doctype\s+html|html)[\s>]/i.test(prefix)) rejectBody("DASH probe received HTML");
      }
      size = next;
    }
    return bytes.subarray(0, size);
  } finally {
    reader.releaseLock();
  }
}

export async function startDashSource(ctx: SourceContext): Promise<void> {
  const { video, link, streamUrl, sessionId, trace, isCancelled, register, reportPlaybackFailure, setPlaybackError, elementOwnsSourceRef } = ctx;
  let dash: MediaPlayerClass | null = null;
  const probe = new AbortController();
  register({
    stopTimers() {},
    destroy() { probe.abort(); dash?.destroy(); },
  });
  const { MediaPlayer: DashMediaPlayer } = await import("dashjs");
  if (isCancelled()) return;
  elementOwnsSourceRef.current = false;
  // A manifest that names no codecs plays nothing in dash.js ("No streams to play"): read them
  // from the init segments and hand dash.js the completed manifest instead (lib/dashCodecs.ts).
  let manifestSource = streamUrl;
  try {
    const load = async (url: string) => {
      const response = await fetch(streamRequestUrl(sessionId, url), { signal: probe.signal });
      if (!response.ok) throw new Error(`HTTP ${response.status}`);
      return readProbe(response, probe);
    };
    const filled = await fillMissingCodecs(new TextDecoder().decode(await load(streamUrl)), streamUrl, load);
    if (filled) {
      trace("DASH manifest names no codecs; filled them from the init segments");
      manifestSource = `data:application/dash+xml;base64,${btoa(unescape(encodeURIComponent(filled)))}`;
    }
  } catch (error) {
    if (!probe.signal.aborted) trace(`DASH manifest pre-check skipped: ${error instanceof Error ? error.message : String(error)}`);
  }
  if (isCancelled()) return;
  // fillMissingCodecs tolerates individual init failures. Never let dash.js
  // fetch the same unsafe body again, even if the codec reader caught the error.
  if (probe.signal.aborted) {
    trace(probe.signal.reason.message);
    if (!reportPlaybackFailure(link, "playback failed")) setPlaybackError("playback failed");
    return;
  }
  dash = DashMediaPlayer().create();
  if (usesStreamProxy()) {
    // Requests go through the proxy, but each response is reported under its upstream URL (the
    // final one after redirects, X-Hibiki-Final-Url): dash.js resolves the manifest's relative
    // segment URLs against that, and against the proxy they would point nowhere.
    const upstreamByRequest = new Map<string, string>();
    dash.addRequestInterceptor(async (request) => {
      const proxied = streamRequestUrl(sessionId, request.url);
      if (proxied !== request.url) upstreamByRequest.set(proxied, request.url);
      request.url = proxied;
      return request;
    });
    dash.addResponseInterceptor(async (response) => {
      const headers = (response.headers ?? {}) as Record<string, string>;
      const upstream = headers["x-hibiki-final-url"] ?? headers["X-Hibiki-Final-Url"] ?? upstreamByRequest.get(response.request.url);
      upstreamByRequest.delete(response.request.url);
      if (upstream) response.url = upstream;
      return response;
    });
  }
  // Same reasoning as hls.js above: dash.js retries transient errors on its own, but a
  // manifest that's simply dead keeps re-erroring forever with nothing surfaced unless
  // this caps it and gives up into the visible error overlay.
  const dashErrors = new DashErrorPolicy();
  dash.on(DashMediaPlayer.events.STREAM_INITIALIZED, () => dashErrors.initialized());
  dash.on(DashMediaPlayer.events.ERROR, (e) => {
    log.error("player:dash", "dash.js error:", e);
    // Nothing in the manifest is playable, or it is not a manifest at all: dash.js gives up on its
    // own, so waiting for more errors (or the startup timeout) would only keep the spinner turning.
    const code = typeof e.error === "object" && e.error ? e.error.code : undefined;
    const { MANIFEST_ERROR_ID_NOSTREAMS_CODE, MANIFEST_LOADER_PARSING_FAILURE_ERROR_CODE } = DashMediaPlayer.errors;
    if (dashErrors.error(code === MANIFEST_ERROR_ID_NOSTREAMS_CODE || code === MANIFEST_LOADER_PARSING_FAILURE_ERROR_CODE)) {
      const detail = typeof e.error === "object" && e.error ? e.error.message : e.error;
      const reason = detail || "playback failed";
      if (!reportPlaybackFailure(link, reason)) setPlaybackError(reason);
      dash?.destroy();
    }
  });
  dash.initialize(video, manifestSource, true);
}
