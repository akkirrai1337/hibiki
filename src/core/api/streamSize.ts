// About how much an episode's stream weighs, without downloading it: a file says its size itself, an
// HLS stream by its declared average bitrate, else by some of its segments. Only headers and
// playlists are read, never a body of the video.
import type { PlayerLink } from "@shared/types";
import { logger } from "../logger";
import { getPlatform } from "../platform";
import { parseMediaPlaylist, resolveMediaPlaylist, type RequestHeaders } from "./hlsPlaylist";

const TIMEOUT_MS = 10_000;
/** How many segments are measured, spread over the whole episode: they differ several times over, and
 * three from its middle came out a quarter short of the file. */
const SAMPLES = 10;

async function contentLength(url: string, headers: RequestHeaders, signal: AbortSignal): Promise<number | null> {
  const host = new URL(url).host;
  if (!refusesHead.has(host)) {
    const response = await getPlatform().http.request({ url, method: "HEAD", headers: headers ?? undefined, signal });
    const length = Number(response.headers["content-length"]?.[0]);
    if (response.status >= 200 && response.status < 300 && length > 0) return length;
    refusesHead.add(host);
  }
  return lengthOfGet(url, headers, signal);
}

/** Servers that answer HEAD with an error, or without a length (Kodik's CDN: 405). */
const refusesHead = new Set<string>();

/** The length an ordinary answer declares; it is dropped at its headers, before any of its body is read. */
async function lengthOfGet(url: string, headers: RequestHeaders, signal: AbortSignal): Promise<number | null> {
  const controller = new AbortController();
  const abort = () => controller.abort();
  if (signal.aborted) return null;
  signal.addEventListener("abort", abort, { once: true });
  let length = 0;
  try {
    await getPlatform().downloads.fetchToFile({
      url,
      headers: headers ?? undefined,
      signal: controller.signal,
      // Never written: the transfer ends in `append`, which is asked before any file is opened.
      filePath: "",
      append: (response) => {
        length = Number(response.headers["content-length"]?.[0]);
        controller.abort();
        throw new Error("only the headers were wanted");
      },
    });
  } catch {
    // That is how it always ends.
  } finally {
    signal.removeEventListener("abort", abort);
  }
  return length > 0 ? length : null;
}

async function hlsSize(url: string, headers: RequestHeaders, signal: AbortSignal): Promise<{ bytes: number; audioUrl?: string } | null> {
  const resolved = await resolveMediaPlaylist(url, headers, signal);
  const media = parseMediaPlaylist(resolved.text);
  if (!(media.durationSeconds > 0)) return null;
  // A declared bitrate counts the separate sound in already.
  if (resolved.averageBitrate) return { bytes: (resolved.averageBitrate * media.durationSeconds) / 8 };
  const indexes = [...new Set(Array.from({ length: SAMPLES }, (_, i) => Math.floor(((i + 0.5) / SAMPLES) * media.segmentUris.length)))].filter((index) => media.segmentSeconds[index] > 0);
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
