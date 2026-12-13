// The dash.js path for a DIRECT_DASH stream: creates the player, routes requests through the stream
// proxy where there is one, gives up on a manifest that plays nothing, and fills in codecs a manifest
// leaves out. Log scopes: player:load (the trace), player:dash.
import type { MediaPlayerClass } from "dashjs";
import { fillMissingCodecs } from "@/lib/dashCodecs";
import { streamRequestUrl, usesStreamProxy } from "@/lib/streamProxy";
import { log } from "@/lib/log";
import { DashErrorPolicy } from "../streamPolicy";
import type { SourceContext } from "./types";

export async function startDashSource(ctx: SourceContext): Promise<void> {
  const { video, link, streamUrl, sessionId, trace, isCancelled, register, reportPlaybackFailure, setPlaybackError, elementOwnsSourceRef } = ctx;
  let dash: MediaPlayerClass | null = null;
  register({
    stopTimers() {},
    destroy() { dash?.destroy(); },
  });
  const { MediaPlayer: DashMediaPlayer } = await import("dashjs");
  if (isCancelled()) return;
  elementOwnsSourceRef.current = false;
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
    // Nothing in the manifest is playable: dash.js gives up on its own, so waiting for more
    // errors (or the startup timeout) would only keep the spinner turning.
    const code = typeof e.error === "object" && e.error ? e.error.code : undefined;
    if (dashErrors.error(code === DashMediaPlayer.errors.MANIFEST_ERROR_ID_NOSTREAMS_CODE)) {
      const detail = typeof e.error === "object" && e.error ? e.error.message : e.error;
      const reason = detail || "playback failed";
      if (!reportPlaybackFailure(link, reason)) setPlaybackError(reason);
      dash?.destroy();
    }
  });
  // A manifest that names no codecs plays nothing in dash.js ("No streams to play"): read them
  // from the init segments and hand dash.js the completed manifest instead (lib/dashCodecs.ts).
  let manifestSource = streamUrl;
  try {
    const load = async (url: string) => {
      const response = await fetch(streamRequestUrl(sessionId, url));
      if (!response.ok) throw new Error(`HTTP ${response.status}`);
      return response;
    };
    const filled = await fillMissingCodecs(await (await load(streamUrl)).text(), streamUrl, async (url) => new Uint8Array(await (await load(url)).arrayBuffer()));
    if (filled) {
      trace("DASH manifest names no codecs; filled them from the init segments");
      manifestSource = `data:application/dash+xml;base64,${btoa(unescape(encodeURIComponent(filled)))}`;
    }
  } catch (error) {
    trace(`DASH manifest pre-check skipped: ${error instanceof Error ? error.message : String(error)}`);
  }
  if (isCancelled()) return;
  dash.initialize(video, manifestSource, true);
}
