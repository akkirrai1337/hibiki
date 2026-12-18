import type { DownloadedEpisodeFile, PlayerLink } from "@shared/types";
import { downloadFileUrl } from "@/lib/hibiki";
import { log } from "@/lib/log";
import { findLocalSegments, type LocalSegment } from "./localSegments";

/** A downloaded HLS episode is saved as one raw MPEG-TS file (see main/ipc/downloads.ts's
 * downloadHls) - Chromium's <video> has no native demuxer for that container outside of Media
 * Source Extensions, so handing it to `video.src` directly fails immediately with
 * "FFmpegDemuxer: open context failed" (confirmed: the file itself is a perfectly valid H.264
 * stream, ffprobe reads it fine - this is purely about how a bare <video> element is willing to
 * open it). hls.js already solves exactly this for live HLS by transmuxing TS into fragmented MP4
 * for MSE - this just gives it a one-segment, single-file "playlist" (this app's downloads only
 * ever produce one output file per episode, so there's nothing to actually list) referencing the
 * local file through this app's own download-serving protocol, so hls.js's existing pipeline
 * handles a downloaded episode exactly the way it already handles a live stream's segments,
 * instead of a second parallel playback path needing its own testing/maintenance. A real
 * MP4 download (DIRECT_MP4 sources) skips all of this - Chromium plays that container natively,
 * so it's handed to `video.src` as-is, same as before.
 *
 * `durationSeconds` drives the playlist's own `#EXTINF`/`#EXT-X-TARGETDURATION` - it's the real
 * total, summed from the source playlist's own #EXTINF values while downloading (see
 * downloads.ts's downloadHls), not a placeholder: a made-up value here is exactly what showed up
 * on the timeline as a nonsense multi-hour duration before, since hls.js/the <video> element take
 * it at face value for the displayed duration and the 90%-watched threshold alike. An episode
 * downloaded before that was tracked falls back to a permissive placeholder (still wrong, but
 * only discovered as such once real data arrives - see the `ended` handling this leans on).
 *
 * A stream saved as several files gets one such playlist per file: fMP4 fragments behind their
 * init segment (`#EXT-X-MAP`), and a separate audio track as the link's `audioUrl`, which the
 * player pairs with the video the same way it does online. */
export function localFileLink({ filePath, durationMs, quality, subtitles: saved, parts }: DownloadedEpisodeFile, segments: LocalSegment[] | null = null): PlayerLink {
  // Saved beside the episode as WebVTT when it was downloaded.
  const subtitles = saved.map((subtitle) => ({ url: downloadFileUrl(subtitle.filePath), label: subtitle.label, language: subtitle.language }));
  if (!/\.(ts|m4s)$/i.test(filePath) && !parts.audio) return { url: downloadFileUrl(filePath), type: "DIRECT_MP4", quality, subtitles };
  const durationSeconds = durationMs ? Math.ceil(durationMs / 1000) : 100_000;
  const playlist = (mediaFile: string, initFile: string | undefined, pieces: LocalSegment[] | null = null) => {
    const text = [
      "#EXTM3U",
      // EXT-X-MAP in a playlist without I-frames needs version 6, byte ranges version 4.
      `#EXT-X-VERSION:${initFile ? 6 : pieces ? 4 : 3}`,
      `#EXT-X-TARGETDURATION:${pieces ? Math.ceil(Math.max(...pieces.map((piece) => piece.durationSeconds))) : durationSeconds}`,
      "#EXT-X-PLAYLIST-TYPE:VOD",
      ...(initFile ? [`#EXT-X-MAP:URI="${downloadFileUrl(initFile)}"`] : []),
      ...(pieces
        ? pieces.flatMap((piece) => [`#EXTINF:${piece.durationSeconds.toFixed(5)},`, `#EXT-X-BYTERANGE:${piece.length}@${piece.offset}`, downloadFileUrl(mediaFile)])
        : [`#EXTINF:${durationSeconds},`, downloadFileUrl(mediaFile)]),
      "#EXT-X-ENDLIST",
      "",
    ].join("\n");
    return `data:application/vnd.apple.mpegurl;base64,${btoa(unescape(encodeURIComponent(text)))}`;
  };
  return {
    url: playlist(filePath, parts.videoInit, segments),
    type: "DIRECT_HLS",
    quality,
    subtitles,
    ...(parts.audio ? { audioUrl: playlist(parts.audio, parts.audioInit) } : {}),
  };
}

/** The link of a downloaded episode, its MPEG-TS file split into the pieces it was downloaded in. */
export async function openLocalFile(file: DownloadedEpisodeFile): Promise<PlayerLink> {
  if (!/\.ts$/i.test(file.filePath) || !file.durationMs) return localFileLink(file);
  const startedAt = performance.now();
  const segments = await findLocalSegments(downloadFileUrl(file.filePath), file.durationMs).catch((error: unknown) => {
    log.info("player", `downloaded copy not split: ${error instanceof Error ? error.message : String(error)}`);
    return null;
  });
  log.info("player", `downloaded copy: ${segments ? `${segments.length} pieces` : "one piece"}, found in ${Math.round(performance.now() - startedAt)}ms`);
  return localFileLink(file, segments);
}
