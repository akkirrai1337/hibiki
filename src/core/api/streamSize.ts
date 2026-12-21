// About how much an episode's stream weighs, without downloading it: a file says its size itself, an
// HLS stream by its declared average bitrate, else by a few of its segments. Only headers and
// playlists are asked for, never a body of the video.
import type { PlayerLink } from "@shared/types";
import { logger } from "../logger";
import { getPlatform } from "../platform";
import { parseMediaPlaylist, resolveMediaPlaylist, type RequestHeaders } from "./hlsPlaylist";

const TIMEOUT_MS = 10_000;
/** Where in the episode the measured segments are, away from the opening's and the ending's stills. */
const SAMPLED_AT = [0.25, 0.5, 0.75];

async function contentLength(url: string, headers: RequestHeaders, signal: AbortSignal): Promise<number | null> {
  // HEAD only: a server that does not know it answers an error, where a ranged GET it does not know
  // would be answered with the whole file.
  const response = await getPlatform().http.request({ url, method: "HEAD", headers: headers ?? undefined, signal });
  if (response.status < 200 || response.status >= 300) return null;
  const length = Number(response.headers["content-length"]?.[0]);
  return length > 0 ? length : null;
}

async function hlsSize(url: string, headers: RequestHeaders, signal: AbortSignal): Promise<{ bytes: number; audioUrl?: string } | null> {
  const resolved = await resolveMediaPlaylist(url, headers, signal);
  const media = parseMediaPlaylist(resolved.text);
  if (!(media.durationSeconds > 0)) return null;
  // A declared bitrate counts the separate sound in already.
  if (resolved.averageBitrate) return { bytes: (resolved.averageBitrate * media.durationSeconds) / 8 };
  const indexes = [...new Set(SAMPLED_AT.map((at) => Math.floor(at * media.segmentUris.length)))].filter((index) => media.segmentSeconds[index] > 0);
  const lengths = await Promise.all(indexes.map((index) => contentLength(new URL(media.segmentUris[index], resolved.url).toString(), headers, signal).catch(() => null)));
  let bytes = 0;
  let seconds = 0;
  lengths.forEach((length, i) => {
    if (length === null) return;
    bytes += length;
    seconds += media.segmentSeconds[indexes[i]];
  });
  if (seconds > 0) return { bytes: (bytes / seconds) * media.durationSeconds, audioUrl: resolved.audioUrl };
  // The peak says more than the stream takes, but still roughly how much.
  return resolved.peakBitrate ? { bytes: (resolved.peakBitrate * media.durationSeconds) / 8 } : null;
}

/** The whole episode in bytes, roughly; null when the stream does not tell. */
export async function estimateStreamSize(link: PlayerLink): Promise<number | null> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), TIMEOUT_MS);
  try {
    if (link.type === "DIRECT_MP4") return await contentLength(link.url, link.headers, controller.signal);
    if (link.type !== "DIRECT_HLS") return null;
    const video = await hlsSize(link.url, link.headers, controller.signal);
    if (!video) return null;
    const audioUrl = link.audioUrl ?? video.audioUrl;
    const audio = audioUrl ? await hlsSize(audioUrl, link.audioHeaders ?? link.headers, controller.signal) : null;
    return Math.round(video.bytes + (audio?.bytes ?? 0));
  } catch (error) {
    logger.debug("download", `size not known: ${error instanceof Error ? error.message : String(error)}`);
    return null;
  } finally {
    clearTimeout(timer);
  }
}
