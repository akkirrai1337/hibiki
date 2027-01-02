// Reading an HLS stream's playlists, for saving it (downloads.ts) and for telling its size (streamSize.ts).
import { getPlatform } from "../platform";

export type RequestHeaders = Record<string, string> | null | undefined;

export async function fetchText(url: string, headers: RequestHeaders, signal: AbortSignal): Promise<string> {
  const res = await getPlatform().http.request({ url, ...(headers && { headers }), signal });
  if (res.status < 200 || res.status >= 300) throw new Error(`HTTP ${res.status}`);
  return res.body;
}

/** An attribute of an HLS tag line (`NAME="value"` or `NAME=value`), unquoted. */
function tagAttribute(line: string, name: string): string | undefined {
  const match = new RegExp(`[:,]${name}=("([^"]*)"|[^,]*)`).exec(line);
  return match ? (match[2] ?? match[1]) : undefined;
}

/** Resolves a master playlist down to a single media playlist by taking its first listed variant
 * - a direct PlayerLink's own `quality` was already picked upstream, so this only exists to unwrap
 * the occasional source that still hands back a master playlist instead of the final media one.
 * When that variant's sound is a separate rendition, its URL comes back as `audioUrl`. */
export async function resolveMediaPlaylist(url: string, headers: RequestHeaders, signal: AbortSignal): Promise<{ url: string; text: string; audioUrl: string | undefined; averageBitrate: number | undefined; peakBitrate: number | undefined }> {
  let currentUrl = url;
  let text = await fetchText(currentUrl, headers, signal);
  let audioUrl: string | undefined;
  let averageBitrate: number | undefined;
  let peakBitrate: number | undefined;
  if (text.includes("#EXT-X-STREAM-INF")) {
    const lines = text.split("\n").map((l) => l.trim());
    const infIndex = lines.findIndex((l) => l.startsWith("#EXT-X-STREAM-INF"));
    const variantLine = lines.slice(infIndex + 1).find((l) => l && !l.startsWith("#"));
    const info = lines[infIndex];
    if (!info || !variantLine) throw new Error("empty master playlist");
    averageBitrate = Number(tagAttribute(info, "AVERAGE-BANDWIDTH")) || undefined;
    peakBitrate = Number(tagAttribute(info, "BANDWIDTH")) || undefined;
    const group = tagAttribute(info, "AUDIO");
    const renditions = group
      ? lines.filter((l) => l.startsWith("#EXT-X-MEDIA:") && tagAttribute(l, "TYPE") === "AUDIO" && tagAttribute(l, "GROUP-ID") === group && tagAttribute(l, "URI"))
      : [];
    const rendition = renditions.find((l) => tagAttribute(l, "DEFAULT") === "YES") ?? renditions[0];
    if (rendition) audioUrl = new URL(tagAttribute(rendition, "URI")!, currentUrl).toString();
    currentUrl = new URL(variantLine, currentUrl).toString();
    text = await fetchText(currentUrl, headers, signal);
  }
  return { url: currentUrl, text, audioUrl, averageBitrate, peakBitrate };
}

function hasSegments(uris: string[]): uris is [string, ...string[]] {
  return uris.length > 0;
}

/** The segments of a media playlist, its fMP4 init segment and its total #EXTINF duration. */
export function parseMediaPlaylist(text: string): { segmentUris: [string, ...string[]]; segmentSeconds: number[]; initUri: string | undefined; durationSeconds: number } {
  if (/#EXT-X-KEY:METHOD=(?!NONE)/i.test(text)) throw new Error("an encrypted stream isn't supported");
  if (/#EXT-X-BYTERANGE/i.test(text)) throw new Error("a byte-range playlist isn't supported");
  const segmentUris: string[] = [];
  const segmentSeconds: number[] = [];
  let initUri: string | undefined;
  let durationSeconds = 0;
  let pendingExtinf = 0;
  for (const rawLine of text.split("\n")) {
    const line = rawLine.trim();
    if (line.startsWith("#EXT-X-MAP:")) {
      if (initUri !== undefined) throw new Error("a playlist with several init segments isn't supported");
      if (tagAttribute(line, "BYTERANGE")) throw new Error("a byte-range playlist isn't supported");
      initUri = tagAttribute(line, "URI");
      continue;
    }
    const extinf = /^#EXTINF:([\d.]+)/.exec(line);
    if (extinf) {
      pendingExtinf = Number(extinf[1]);
      continue;
    }
    if (!line || line.startsWith("#")) continue;
    segmentUris.push(line);
    segmentSeconds.push(pendingExtinf);
    durationSeconds += pendingExtinf;
    pendingExtinf = 0;
  }
  if (!hasSegments(segmentUris)) throw new Error("the playlist has no segments");
  return { segmentUris, segmentSeconds, initUri, durationSeconds };
}
