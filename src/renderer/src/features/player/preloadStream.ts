// The first seconds of a stream put into the player's disk cache (lib/videoCache.ts) before it is asked
// for, so the next episode starts from there. An HLS stream of one quality only: with several, which one
// the player will begin on is known only to the engine, and a plain file cannot be cached by pieces.
// Never awaited by anything that plays: whatever goes wrong here, the episode loads as it always has.
import type { PlayerLink } from "@shared/types";
import { hibiki } from "@/lib/hibiki";
import { playbackUrl } from "@/lib/playbackUrl";
import { streamRequestUrl } from "@/lib/streamProxy";
import { countVideoBytes } from "@/lib/trafficStats";
import { usePlayerPrefsStore } from "@/stores/playerPrefsStore";
import { playsNatively } from "./source/nativeSource";
import { OBJECT_LIMIT_BYTES, segmentKey, videoCache } from "@/lib/videoCache";

const PRELOAD_SECONDS = 12;
const MAX_SEGMENTS = 4;
const PLAYLIST_LIMIT_BYTES = 4 * 1024 * 1024;
const TIMEOUT_MS = 30_000;

/** A body read up to a limit: a small answer can unpack into gigabytes. */
async function readCapped(response: Response, limit: number): Promise<Uint8Array<ArrayBuffer>> {
  if (!response.ok || !response.body) throw new Error(`HTTP ${response.status}`);
  const reader = response.body.getReader();
  const chunks: Uint8Array[] = [];
  let size = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    size += value.byteLength;
    if (size > limit) {
      await reader.cancel();
      throw new Error("too large");
    }
    chunks.push(value);
  }
  const bytes = new Uint8Array(size);
  let offset = 0;
  for (const chunk of chunks) {
    bytes.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return bytes;
}

/** The segments that cover `seconds` from `startAt` on, with the init segment they need first; null for
 * a playlist this does not read (several qualities, pieces of one file). */
export function openingSegments(playlist: string, base: string, startAt: number, seconds = PRELOAD_SECONDS): string[] | null {
  if (!playlist.trimStart().startsWith("#EXTM3U") || /#EXT-X-(STREAM-INF|BYTERANGE)/.test(playlist)) return null;
  const urls: string[] = [];
  let init: string | null = null;
  let duration = 0;
  let at = 0;
  for (const raw of playlist.split("\n")) {
    const line = raw.trim();
    if (line.startsWith("#EXT-X-MAP:")) {
      if (line.includes("BYTERANGE=")) return null;
      init = /URI="([^"]+)"/.exec(line)?.[1] ?? null;
    } else if (line.startsWith("#EXTINF:")) {
      duration = Number.parseFloat(line.slice(8)) || 0;
    } else if (line && !line.startsWith("#")) {
      const end = at + duration;
      if (end > startAt && urls.length < MAX_SEGMENTS && (urls.length === 0 || at < startAt + seconds)) urls.push(new URL(line, base).toString());
      at = end;
    }
  }
  return init && urls.length > 0 ? [new URL(init, base).toString(), ...urls] : urls;
}

export async function preloadStream(link: PlayerLink, startAtSeconds: number, signal: AbortSignal): Promise<number> {
  if (link.type !== "DIRECT_HLS" || link.audioUrl) return 0;
  const streamUrl = playbackUrl(link.url);
  // By hand: AbortSignal.any is newer than some phones' web view.
  const stop = new AbortController();
  const abort = () => stop.abort();
  if (signal.aborted) return 0;
  signal.addEventListener("abort", abort, { once: true });
  const timer = setTimeout(abort, TIMEOUT_MS);
  let sessionId: string | null = null;
  try {
    const session = (sessionId = await hibiki.player.registerHeaders(streamUrl, link.headers));
    const load = async (url: string, limit: number) => {
      const response = await fetch(streamRequestUrl(session, url), { signal: stop.signal });
      const bytes = await readCapped(response, limit);
      return { bytes, url: response.headers.get("X-Hibiki-Final-Url") || (throughProxy(session, url) ? url : response.url || url) };
    };
    const playlist = await load(streamUrl, PLAYLIST_LIMIT_BYTES);
    const segments = openingSegments(new TextDecoder().decode(playlist.bytes), playlist.url, startAtSeconds) ?? [];
    // mpv reads from a cache of its own.
    if (hibiki.player.native && playsNatively(link, usePlayerPrefsStore.getState().upscale)) {
      const { bytes } = await hibiki.player.native.preload({ session, urls: segments });
      countVideoBytes(bytes, playlist.url);
      return bytes;
    }
    let loaded = 0;
    for (const url of segments) {
      // As the player asks for it: hls.js gives every whole segment the range 0-0.
      const key = segmentKey({ type: "media-fragment", url, rangeStart: 0, rangeEnd: 0 } as Parameters<typeof segmentKey>[0]);
      if (!key || (await videoCache.get(key))) continue;
      const { bytes } = await load(url, OBJECT_LIMIT_BYTES);
      countVideoBytes(bytes.byteLength, url);
      await videoCache.put(key, bytes.buffer);
      loaded += bytes.byteLength;
    }
    return loaded;
  } finally {
    clearTimeout(timer);
    signal.removeEventListener("abort", abort);
    if (sessionId) void hibiki.player.unregisterHeaders(sessionId);
  }
}

/** Whether a request goes through the host's proxy, whose own address says nothing of the stream's. */
function throughProxy(sessionId: string, url: string): boolean {
  return streamRequestUrl(sessionId, url) !== url;
}
