import type { HibikiApi } from "@shared/hibikiApi";
import { IPC } from "@shared/ipc";
import { downloadKeyId, downloadKeyOf } from "@shared/downloadKey";
import { subtitleTextToVtt } from "@shared/subtitles";
import type { ActiveDownload, DownloadedEpisodeFile, DownloadedParts, DownloadedSubtitle, DownloadProgress, DownloadRequest, DownloadWaiting, PlayerLink } from "@shared/types";
import type { ExtensionRuntime } from "../extensions/runtime";
import {
  cacheAnime,
  cachePlaybackGroups,
  deleteDownloadedEpisodeRow,
  getDownloadedEpisode,
  isDownloadFileInUse,
  listDownloadedEpisodes,
  recordDownloadedEpisode,
} from "../offlineCache";
import { logger } from "../logger";
import { getNetworkConfig, onNetworkConfigChange } from "../networkConfig";
import { getPlatform } from "../platform";
import { fetchText, parseMediaPlaylist, resolveMediaPlaylist, type RequestHeaders } from "./hlsPlaylist";
import { estimateStreamSize } from "./streamSize";

// Same ordering as the watch page's own selectPlayerLink (see the route file) - a direct,
// playable link over a third-party embed page, since only the former can actually be fetched and
// saved to disk from here.
const LINK_TYPE_PRIORITY: Record<string, number> = { DIRECT_HLS: 0, DIRECT_MP4: 0, DIRECT_DASH: 1, EMBED: 2 };

function selectPlayerLink(links: PlayerLink[], preferredQuality?: string | null, preferredPlayer?: string | null): PlayerLink | undefined {
  if (links.length === 0) return undefined;
  const sorted = [...links].sort((a, b) => (LINK_TYPE_PRIORITY[a.type] ?? 0) - (LINK_TYPE_PRIORITY[b.type] ?? 0));
  // Only ever a preference, not a hard requirement - a quality the picker offered when the dialog
  // was open (e.g. a source whose availability shifts between requests) not being present in this
  // fetch just falls back to the same type-priority pick as if nothing had been requested.
  if (preferredQuality) {
    // The exact pick first (two players can both offer a "1080p"), then the quality from any player.
    const match =
      (preferredPlayer ? sorted.find((l) => l.quality === preferredQuality && l.playerName === preferredPlayer) : undefined) ??
      sorted.find((l) => l.quality === preferredQuality);
    if (match) return match;
  }
  return sorted[0];
}

function sanitizeFilename(name: string): string {
  return name.replace(/[\\/:*?"<>|]+/g, " ").replace(/\s+/g, " ").trim().slice(0, 120) || "untitled";
}

/**
 * A short tag the same episode always gets and no other one does, put in its file name: two
 * episodes with the same label ("Episode 1" in two dubs, two titles of the same name) used to be
 * written into one file, the second over the first.
 */
export function episodeFileTag(request: Pick<DownloadRequest, "sourceId" | "animeId" | "episodeId">): string {
  let hash = 0x811c9dc5;
  for (const char of `${request.sourceId}\0${request.animeId}\0${request.episodeId}`) {
    hash ^= char.charCodeAt(0);
    hash = Math.imul(hash, 0x01000193);
  }
  return (hash >>> 0).toString(36).padStart(7, "0");
}

function isAbortError(err: unknown): boolean {
  return err instanceof Error && err.name === "AbortError";
}

// One entry per episode with a download that's running *or paused* - a paused download keeps its
// entry (and its partial file) around so resume can pick up where it left off; only an explicit
// cancel removes it. `controller` is per attempt, not per download: pausing aborts the current one
// but the episode's entry (and its resume point below) survives for the next `controller` a resume
// creates.
interface DownloadState {
  request: DownloadRequest;
  runtime: ExtensionRuntime;
  link: PlayerLink;
  outFile: string;
  controller: AbortController;
  cancelled: boolean;
  // True only while a fetch for this download is actually in flight - a cancel that arrives while
  // paused (nothing in flight) has nothing for `controller.abort()` to interrupt, so it needs to
  // know to do the cleanup itself instead of relying on runDownload's catch block to get triggered.
  running: boolean;
  // HLS resume point - the streams (the video, plus its audio when that comes separately) only need
  // resolving once, then each just tracks how far through its segments its file already goes.
  hlsTracks?: HlsTrack[];
  // The files saved beside `outFile` (separate audio, fMP4 init segments).
  parts: DownloadedParts;
  // Subtitle files written so far, so a cancel or a failure removes them too.
  subtitleFiles: string[];
  // Summed from the playlist's own #EXTINF values the moment it's resolved - the real total
  // duration, for the synthetic single-file HLS playlist the watch page wraps a downloaded .ts in
  // to play it back (see localFileLink in the watch route) instead of a made-up placeholder.
  durationMs?: number;
  // DIRECT_MP4 resume point.
  bytesReceived: number;
  // The file's server continues it from where it stopped; without that a stop starts it over.
  resumable: boolean;
  // Stopped by the app itself (no Wi-Fi, the player needs the line), not by the person: back in the
  // queue instead of paused.
  heldBack: boolean;
  // The last percent reported to the renderer - carried over into a "paused" status so the chip
  // keeps showing where it actually left off instead of resetting to 0 until the next real
  // progress tick arrives after resuming.
  lastPercent: number;
}

/** One HLS stream being saved into its own file. */
interface HlsTrack {
  kind: "video" | "audio";
  filePath: string;
  headers: RequestHeaders;
  playlistUrl: string;
  /** The fMP4 init segment, saved first into a file of its own. */
  init?: { uri: string; filePath: string; done: boolean };
  segmentUris: string[];
  nextIndex: number;
}

/** Resolves one stream and decides the files it lands in: `<base><suffix>.<ext>`, plus an
 * `.init.mp4` beside it for fMP4. */
async function prepareHlsTrack(kind: HlsTrack["kind"], url: string, headers: RequestHeaders, base: string, signal: AbortSignal) {
  const resolved = await resolveMediaPlaylist(url, headers, signal);
  const media = parseMediaPlaylist(resolved.text);
  const suffix = kind === "audio" ? ".audio" : "";
  // fMP4 fragments only play behind their init segment; packed audio (.aac) keeps its own type.
  const firstSegmentPath = new URL(media.segmentUris[0], resolved.url).pathname.toLowerCase();
  const ext = media.initUri ? "m4s" : kind === "audio" && firstSegmentPath.endsWith(".aac") ? "aac" : "ts";
  const track: HlsTrack = {
    kind,
    filePath: `${base}${suffix}.${ext}`,
    headers,
    playlistUrl: resolved.url,
    init: media.initUri ? { uri: media.initUri, filePath: `${base}${suffix}.init.mp4`, done: false } : undefined,
    segmentUris: media.segmentUris,
    nextIndex: 0,
  };
  return { track, durationSeconds: media.durationSeconds, audioUrl: resolved.audioUrl };
}

/** Downloads whatever's left of an HLS stream (from each track's `nextIndex` on - 0 for a fresh
 * start, wherever a previous pause left off otherwise) and appends each segment's raw bytes to that
 * track's file - MPEG-TS, packed AAC and fMP4 fragments are all made to be concatenated, so the
 * result plays without an ffmpeg remux this app doesn't bundle. A separate audio track (the link's
 * `audioUrl`, or the master playlist's audio rendition) is saved the same way into a file of its
 * own, and an fMP4 init segment into one more; offline playback pairs them up again. AES-encrypted
 * and byte-range streams aren't supported - those surface as a plain thrown error, which the caller
 * reports back as a failed download rather than silently producing an undecodable file.
 *
 * Each segment is written only once it has fully arrived (`buffered`), so a pause in the middle of
 * one leaves the file ending exactly at the previous segment and resume appends it whole. */
async function downloadHls(state: DownloadState, onProgress: (percent: number) => void): Promise<void> {
  const { link, controller } = state;
  if (!state.hlsTracks) {
    const base = state.outFile.replace(/\.[^./\\]+$/, "");
    const video = await prepareHlsTrack("video", link.url, link.headers, base, controller.signal);
    const tracks = [video.track];
    const audioUrl = link.audioUrl ?? video.audioUrl;
    if (audioUrl) tracks.push((await prepareHlsTrack("audio", audioUrl, link.audioHeaders ?? link.headers, base, controller.signal)).track);
    const audio = tracks.find((track) => track.kind === "audio");
    state.outFile = video.track.filePath;
    state.parts = {
      ...(video.track.init ? { videoInit: video.track.init.filePath } : {}),
      ...(audio ? { audio: audio.filePath } : {}),
      ...(audio?.init ? { audioInit: audio.init.filePath } : {}),
    };
    state.hlsTracks = tracks;
    // #EXTINF is mandatory per segment in the HLS spec, so this is normally an exact total: only
    // left unset (falling back to the watch page's own placeholder) if the playlist is malformed
    // enough to have none of them at all.
    if (video.durationSeconds > 0) state.durationMs = Math.round(video.durationSeconds * 1000);
  }
  const tracks = state.hlsTracks;
  const total = tracks.reduce((sum, track) => sum + track.segmentUris.length + (track.init ? 1 : 0), 0);
  const reportProgress = () => {
    const done = tracks.reduce((sum, track) => sum + track.nextIndex + (track.init?.done ? 1 : 0), 0);
    onProgress(Math.round((done / total) * 100));
  };

  for (const track of tracks) {
    const fetchPiece = async (uri: string, filePath: string, append: boolean, what: string) => {
      try {
        await getPlatform().downloads.fetchToFile({
          url: new URL(uri, track.playlistUrl).toString(),
          headers: track.headers ?? undefined,
          filePath,
          append,
          buffered: true,
          signal: controller.signal,
        });
      } catch (error) {
        if (error instanceof Error && /^HTTP \d+$/.test(error.message)) throw new Error(`${track.kind} ${what}: ${error.message}`);
        throw error;
      }
    };
    if (track.init && !track.init.done) {
      await fetchPiece(track.init.uri, track.init.filePath, false, "init segment");
      track.init.done = true;
      reportProgress();
    }
    // A fresh start replaces whatever file is there; a resume continues it.
    for (let i = track.nextIndex; i < track.segmentUris.length; i++) {
      await fetchPiece(track.segmentUris[i], track.filePath, i > 0, `segment ${i + 1}/${track.segmentUris.length}`);
      track.nextIndex = i + 1;
      reportProgress();
    }
  }
}

/** Every file a download writes: the main one and the parts beside it. */
const downloadFiles = (state: { outFile: string; parts: DownloadedParts }) => [state.outFile, ...Object.values(state.parts)];

/** A plain progressive download (DIRECT_MP4), resumed via an HTTP Range request when
 * `state.bytesReceived > 0`. If the server doesn't actually honor the range (some don't, and just
 * send the whole file back with a 200 instead of a 206 Partial Content), this falls back to
 * restarting the file from scratch rather than corrupting it by appending a *second* full copy
 * onto what's already there. */
async function downloadDirect(state: DownloadState, onProgress: (percent: number) => void): Promise<void> {
  const { link, controller } = state;
  const resuming = state.bytesReceived > 0;
  const headers = { ...(link.headers ?? {}), ...(resuming ? { Range: `bytes=${state.bytesReceived}-` } : {}) };
  let rangeHonored = false;
  let base = 0;
  await getPlatform().downloads.fetchToFile({
    url: link.url,
    headers,
    filePath: state.outFile,
    append: (response) => {
      rangeHonored = response.status === 206;
      state.resumable = rangeHonored || /\bbytes\b/i.test(response.headers["accept-ranges"]?.join() ?? "");
      if (resuming && !rangeHonored) state.bytesReceived = 0;
      base = state.bytesReceived;
      return resuming && rangeHonored;
    },
    signal: controller.signal,
    onProgress: (received, contentLength) => {
      state.bytesReceived = base + received;
      const total = rangeHonored ? base + (contentLength ?? 0) : (contentLength ?? 0);
      if (total > 0) onProgress(Math.round((state.bytesReceived / total) * 100));
    },
  });
}

/** A file-name-safe tag for a track: its language, else its label. */
function subtitleTag(track: { label?: string | null; language?: string | null }): string {
  const raw = (track.language || track.label || "sub").toLowerCase();
  return raw.replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 24) || "sub";
}

/**
 * Every subtitle track of the episode, saved beside the video as WebVTT - the one format the
 * player's <track> reads, so nothing needs converting at playback. Best-effort: a track that fails
 * leaves the episode downloaded without it, and is named in the log.
 */
async function downloadSubtitles(state: DownloadState): Promise<DownloadedSubtitle[]> {
  const tracks = (state.link.subtitles ?? []).filter((track, index, all) => track.url && all.findIndex((other) => other.url === track.url) === index);
  if (tracks.length === 0) return [];
  const { files } = getPlatform();
  const base = state.outFile.replace(/\.[^./\\]+$/, "");
  const label = jobLabel(state.request);
  const saved: DownloadedSubtitle[] = [];
  for (const [index, track] of tracks.entries()) {
    const name = track.label ?? track.language ?? `#${index + 1}`;
    try {
      const text = await fetchText(track.url, track.headers ?? state.link.headers, state.controller.signal);
      // Read by what it holds, the way the player reads it.
      const vtt = subtitleTextToVtt(text);
      if (!vtt) throw new Error("not a subtitle file");
      const filePath = `${base}.${index + 1}.${subtitleTag(track)}.vtt`;
      if (!state.subtitleFiles.includes(filePath)) state.subtitleFiles.push(filePath);
      await files.writeText(filePath, vtt);
      saved.push({ filePath, label: name, language: track.language ?? null });
    } catch (error) {
      if (isAbortError(error)) throw error;
      logger.warn("download", `${label}: subtitle "${name}" not saved: ${errorText(error)}`);
    }
  }
  if (saved.length > 0) logger.info("download", `${label}: ${saved.length}/${tracks.length} subtitle track(s) saved`);
  return saved;
}

/** Everything a downloaded episode's title page needs to still work offline: the episode row
 * itself, plus (best-effort - a hiccup here shouldn't fail a download that otherwise completed
 * fine) a snapshot of the anime's own detail and its playback groups, for whenever the source
 * itself isn't reachable later (see sources.ts's own fallback-to-cache). */
async function cacheForOffline(state: DownloadState, subtitles: DownloadedSubtitle[]): Promise<void> {
  const { sourceId, animeId, groupId, episodeId, episodeNumber, episodeLabel } = state.request;
  // The episode's own row is what makes it a download at all: without it the file is nowhere in the
  // app. Tried a few times (the file is not fetched again), then the download fails.
  const fileSizeBytes = await downloadedSize(state);
  if (fileSizeBytes === null) throw new Error("downloaded file is missing");
  const entry = { sourceId, animeId, groupId, episodeId, episodeNumber, episodeLabel, filePath: state.outFile, fileSizeBytes, durationMs: state.durationMs ?? null, quality: state.link.quality ?? null, subtitles, parts: state.parts };
  for (let attempt = 0; ; attempt++) {
    try {
      await recordDownloadedEpisode(entry);
      break;
    } catch (error) {
      if (attempt >= RECORD_RETRY_MS.length) throw new Error(`could not save the episode to the library: ${errorText(error)}`);
      await new Promise((resolve) => setTimeout(resolve, RECORD_RETRY_MS[attempt]));
    }
  }
  try {
    const [anime, groups] = await Promise.all([state.runtime.getById(sourceId, animeId), state.runtime.getPlaybackGroups(sourceId, animeId)]);
    await cacheAnime(sourceId, animeId, anime);
    await cachePlaybackGroups(sourceId, animeId, groups);
  } catch {
    // Downloaded fine either way - offline browsing for this title just won't have a description/
    // episode list ready until the next successful (online) visit happens to cache it instead.
  }
}

/** Waits before each further try at writing a finished episode's row. */
const RECORD_RETRY_MS = [300, 1500];

const removeQuietly = (filePath: string) => getPlatform().files.remove(filePath).catch(() => {});
const removeDownloadFiles = (state: { outFile: string; parts: DownloadedParts; subtitleFiles?: string[] }) => Promise.all([...downloadFiles(state), ...(state.subtitleFiles ?? [])].map(removeQuietly));

/** The bytes on disk across every file of a download; null when one of them is missing. */
async function downloadedSize(state: { outFile: string; parts: DownloadedParts }): Promise<number | null> {
  const stats = await Promise.all(downloadFiles(state).map((filePath) => getPlatform().files.stat(filePath)));
  return stats.every(Boolean) ? stats.reduce((sum, stat) => sum + stat!.size, 0) : null;
}

// At most this many transfers actually run at once - queuing the rest instead of firing off
// everything a user selects at once keeps a "download all 10" from saturating bandwidth/disk I/O
// (and hammering the source with that many simultaneous getPlayerLinks + segment requests) the
// same way one download at a time never did.
// How many is Settings > Network's "Parallel downloads" (core/networkConfig.ts), 2 by default.

// A queued job is either a fresh download (still needs its link resolved - that happens lazily,
// right when it's actually dequeued, not up front for the whole batch at once) or a paused one
// waiting for a slot to resume into - both go through the same slot-limited pipe.
// Both are known by downloadKeyId, never the bare episode id.
type QueuedJob = { kind: "start"; request: DownloadRequest } | { kind: "resume"; key: string };

function jobKey(job: QueuedJob): string {
  return job.kind === "start" ? downloadKeyId(job.request) : job.key;
}

/** How a download is named in the log: which title and episode, not its opaque ids. */
function jobLabel(request: DownloadRequest): string {
  return `${request.sourceId} "${request.animeTitle}" ${request.episodeLabel}`;
}

/** Why a download may not run right now, though it is its turn; null when it may. */
function heldFor(request: DownloadRequest): DownloadWaiting | null {
  const { downloadsWaitForWifi, downloadsYield } = getNetworkConfig();
  if (downloadsWaitForWifi && !request.anyNetwork) return "wifi";
  return downloadsYield ? "player" : null;
}

const errorText = (err: unknown) => (err instanceof Error ? err.message : String(err));

/** The episode-download part of `window.hibiki`. Progress (including the final
 * done/error/paused/cancelled) goes out as `downloads:progress` events. */
export function createDownloadsApi(runtime: ExtensionRuntime): Omit<HibikiApi["downloads"], "onProgress"> {
  // By downloadKeyId.
  const downloads = new Map<string, DownloadState>();
  // Dequeued and waiting for the source's links - no state of its own yet, but already this
  // download's: a cancel or pause in this window is kept here and acted on once the links arrive.
  const resolving = new Map<string, { request: DownloadRequest; cancelled: boolean; paused: boolean }>();
  let activeCount = 0;
  const jobQueue: QueuedJob[] = [];
  const send = (progress: DownloadProgress) => getPlatform().events.emit(IPC.downloadsProgress, progress);

  async function runDownload(state: DownloadState): Promise<void> {
    const key = downloadKeyId(state.request);
    const at = downloadKeyOf(state.request);
    const label = jobLabel(state.request);
    const startedAt = Date.now();
    state.running = true;
    const resuming = state.hlsTracks?.some((track) => track.nextIndex > 0 || track.init?.done) || state.bytesReceived > 0;
    logger.info("download", `${label}: ${resuming ? `resumed at ${state.lastPercent}%` : "started"} (${state.link.type}, ${state.link.quality ?? "?"}, ${state.link.playerName ?? "?"})`);
    try {
      send({ ...at, status: "downloading", percent: state.lastPercent });
      const onProgress = (percent: number) => {
        state.lastPercent = percent;
        send({ ...at, status: "downloading", percent });
      };
      if (state.link.type === "DIRECT_HLS") await downloadHls(state, onProgress);
      else await downloadDirect(state, onProgress);

      const subtitles = await downloadSubtitles(state);
      downloads.delete(key);
      await cacheForOffline(state, subtitles);
      const size = (await downloadedSize(state)) ?? 0;
      logger.info("download", `${label}: done in ${Math.round((Date.now() - startedAt) / 1000)}s, ${(size / 1024 / 1024).toFixed(1)} MB`);
      send({ ...at, status: "done", filePath: state.outFile });
    } catch (err) {
      if (!isAbortError(err)) {
        logger.warn("download", `${label}: failed at ${state.lastPercent}%: ${errorText(err)}`);
        downloads.delete(key);
        // Nothing can resume it now (its entry is gone): what it wrote is only litter.
        await removeDownloadFiles(state);
        send({ ...at, status: "error", message: err instanceof Error ? err.message : String(err) });
        return;
      }
      if (state.cancelled) {
        downloads.delete(key);
        // A half-written file left behind by a cancelled download isn't useful to anyone - clean it
        // up rather than leaving a truncated video sitting in the downloads folder.
        await removeDownloadFiles(state);
        logger.info("download", `${label}: cancelled at ${state.lastPercent}%`);
        send({ ...at, status: "cancelled" });
      } else if (state.heldBack) {
        logger.info("download", `${label}: held at ${state.lastPercent}% (${heldFor(state.request) ?? "no longer needed"})`);
        requeue(key);
      } else {
        logger.info("download", `${label}: paused at ${state.lastPercent}%`);
        // Just paused - the entry (and the partial file on disk) stays put for resume to continue.
        // `percent: state.lastPercent` so the chip keeps showing where it actually left off instead
        // of resetting to 0 (DownloadProgress.percent just wouldn't be there at all otherwise).
        send({ ...at, status: "paused", percent: state.lastPercent });
      }
    } finally {
      state.running = false;
      state.heldBack = false;
    }
  }

  /** A download stopped by the app goes back into the queue, ahead of those not begun. */
  function requeue(key: string): void {
    const at = jobQueue.findIndex((job) => job.kind === "start");
    jobQueue.splice(at === -1 ? jobQueue.length : at, 0, { kind: "resume", key });
    const state = downloads.get(key)!;
    sendQueued(state.request, state.lastPercent);
  }

  function sendQueued(request: DownloadRequest, percent?: number): void {
    const waiting = heldFor(request);
    send({ ...downloadKeyOf(request), status: "queued", ...(percent !== undefined ? { percent } : {}), ...(waiting ? { waiting } : {}) });
  }

  const requestOf = (job: QueuedJob) => (job.kind === "start" ? job.request : downloads.get(job.key)?.request);

  async function resolveAndRunDownload(request: DownloadRequest): Promise<void> {
    // Wrapped in its own try/catch (distinct from runDownload's) since this part - resolving the
    // link, making the anime's folder - has no AbortController/state of its own yet to report
    // through consistently, and this now runs from inside pumpQueue's fire-and-forget dispatch,
    // where an uncaught rejection here would otherwise surface as an unhandled promise rejection
    // instead of a normal "error" status on the episode's own card.
    const key = downloadKeyId(request);
    const pending = { request, cancelled: false, paused: false };
    resolving.set(key, pending);
    try {
      const links = await runtime.getPlayerLinks(request.sourceId, request.animeId, request.groupId, request.episodeId).finally(() => {
        if (resolving.get(key) === pending) resolving.delete(key);
      });
      // Already reported as cancelled, by cancel() itself.
      if (pending.cancelled) {
        logger.info("download", `${jobLabel(request)}: cancelled before it began`);
        return;
      }
      const link = selectPlayerLink(links, request.quality, request.playerName);
      if (!link || link.type === "EMBED" || link.type === "DIRECT_DASH" || (link.audioUrl && link.type !== "DIRECT_HLS")) {
        const why = !link ? `no link among ${links.length}` : link.audioUrl && link.type !== "DIRECT_HLS" ? `separate audio beside ${link.type}` : link.type;
        logger.info("download", `${jobLabel(request)}: can't be downloaded (${why})`);
        send({ ...downloadKeyOf(request), status: "unsupported" });
        return;
      }

      const { files, paths } = getPlatform();
      const animeDir = files.join(paths.downloads, sanitizeFilename(request.animeTitle));
      await files.mkdir(animeDir);
      const ext = link.type === "DIRECT_MP4" ? "mp4" : "ts";
      const outFile = files.join(animeDir, `${sanitizeFilename(request.episodeLabel).slice(0, 100)} [${episodeFileTag(request)}].${ext}`);

      const state: DownloadState = { request, runtime, link, outFile, controller: new AbortController(), cancelled: false, running: false, parts: {}, subtitleFiles: [], bytesReceived: 0, resumable: link.type === "DIRECT_HLS", heldBack: false, lastPercent: 0 };
      downloads.set(key, state);
      // Paused while its links were on their way: kept, not begun, for a resume to start.
      if (pending.paused) {
        send({ ...downloadKeyOf(request), status: "paused", percent: 0 });
        return;
      }
      // Wi-Fi went, or the player ran short, meanwhile.
      if (heldFor(request)) {
        requeue(key);
        return;
      }
      await runDownload(state);
    } catch (err) {
      if (pending.cancelled) return;
      logger.warn("download", `${jobLabel(request)}: could not start: ${errorText(err)}`);
      send({ ...downloadKeyOf(request), status: "error", message: errorText(err) });
    }
  }

  function pumpQueue(): void {
    while (activeCount < getNetworkConfig().maxDownloads) {
      const next = jobQueue.findIndex((job) => {
        const request = requestOf(job);
        return !request || heldFor(request) === null;
      });
      if (next === -1) return;
      const [job] = jobQueue.splice(next, 1);
      activeCount++;
      const settle = () => {
        activeCount--;
        pumpQueue();
      };
      if (job.kind === "start") {
        void resolveAndRunDownload(job.request).finally(settle);
      } else {
        const state = downloads.get(job.key);
        if (!state) {
          settle();
          continue;
        }
        state.controller = new AbortController();
        void runDownload(state).finally(settle);
      }
    }
  }

  let { downloadsWaitForWifi, downloadsYield } = getNetworkConfig();
  onNetworkConfigChange((config) => {
    if (config.downloadsWaitForWifi !== downloadsWaitForWifi || config.downloadsYield !== downloadsYield) {
      ({ downloadsWaitForWifi, downloadsYield } = config);
      for (const state of downloads.values()) {
        // Its video all here, only the last touches are left: not worth a stop.
        const reason = state.running && state.lastPercent < 100 && !state.controller.signal.aborted ? heldFor(state.request) : null;
        // For the player only what can go on from where it stopped: a file started over each time the
        // line is short would cost more than it gives.
        if (reason === "wifi" || (reason === "player" && state.resumable)) {
          state.heldBack = true;
          state.controller.abort();
        }
      }
      // What each queued one waits for has changed.
      for (const job of jobQueue) {
        const request = requestOf(job);
        if (request) sendQueued(request, job.kind === "resume" ? downloads.get(job.key)?.lastPercent : undefined);
      }
    }
    // A higher limit starts queued downloads right away instead of at the next finished one.
    pumpQueue();
  });

  return {
    // Resolves as soon as the job is queued - a download can run for a while (potentially hundreds
    // of HLS segment requests), and the renderer only needs this call to *start* the job, not block
    // on its completion.
    async start(request: DownloadRequest): Promise<void> {
      const key = downloadKeyId(request);
      // One cancelled while its links were on their way may be asked for again at once.
      if (downloads.has(key) || (resolving.has(key) && !resolving.get(key)!.cancelled) || jobQueue.some((j) => jobKey(j) === key)) return;
      jobQueue.push({ kind: "start", request: { ...request } });
      sendQueued(request);
      pumpQueue();
    },

    async pause(sourceId: string, animeId: string, episodeId: string): Promise<void> {
      // Aborting is what actually stops the in-flight request - `runDownload`'s catch block sees
      // that abort, notices `cancelled` is still false, and reports "paused" instead of tearing the
      // entry down, leaving it ready to resume into later. The freed slot (via the `.finally` in
      // pumpQueue, once the abort actually unwinds runDownload) lets the next queued job start.
      const key = downloadKeyId({ sourceId, animeId, episodeId });
      const pending = resolving.get(key);
      if (pending) {
        pending.paused = true;
        return;
      }
      const state = downloads.get(key);
      if (!state) return;
      // Paused by hand after all, even if the app was just stopping it itself.
      state.heldBack = false;
      state.controller.abort();
    },

    async resume(sourceId: string, animeId: string, episodeId: string): Promise<void> {
      const key = downloadKeyId({ sourceId, animeId, episodeId });
      const state = downloads.get(key);
      // Waiting for Wi-Fi: "download now" takes this one off that rule.
      const queued = jobQueue.find((job) => jobKey(job) === key);
      const waiting = queued && requestOf(queued);
      if (waiting) {
        if (heldFor(waiting) !== "wifi") return;
        waiting.anyNetwork = true;
        sendQueued(waiting, state?.lastPercent);
        pumpQueue();
        return;
      }
      if (!state || state.running) return;
      jobQueue.push({ kind: "resume", key });
      sendQueued(state.request, state.lastPercent);
      pumpQueue();
    },

    async cancel(sourceId: string, animeId: string, episodeId: string): Promise<void> {
      const key = downloadKeyId({ sourceId, animeId, episodeId });
      // Still just waiting in line, never actually started - nothing for an abort to interrupt, so
      // this is the one case cancel doesn't go through runDownload's own cleanup path at all.
      const queuedIndex = jobQueue.findIndex((j) => jobKey(j) === key);
      if (queuedIndex !== -1) {
        jobQueue.splice(queuedIndex, 1);
        const state = downloads.get(key);
        downloads.delete(key);
        if (state) await removeDownloadFiles(state);
        send({ sourceId, animeId, episodeId, status: "cancelled" });
        return;
      }
      // Its links are still on their way: marked, and dropped the moment they arrive.
      const pending = resolving.get(key);
      if (pending) {
        pending.cancelled = true;
        send({ sourceId, animeId, episodeId, status: "cancelled" });
        return;
      }
      const state = downloads.get(key);
      if (!state) return;
      state.cancelled = true;
      if (state.running) {
        // The abort below is what triggers the actual cleanup, via runDownload's catch block.
        state.controller.abort();
        return;
      }
      // Nothing's in flight (the download is currently paused) - there's no fetch for abort() to
      // interrupt, and so nothing that would otherwise reach runDownload's catch block to do the
      // cleanup. Do it here instead.
      downloads.delete(key);
      await removeDownloadFiles(state);
      send({ sourceId, animeId, episodeId, status: "cancelled" });
    },

    list: () => listDownloadedEpisodes(),

    async active(): Promise<ActiveDownload[]> {
      const entry = (request: DownloadRequest, status: ActiveDownload["status"], percent: number): ActiveDownload => ({
        ...downloadKeyOf(request),
        groupId: request.groupId,
        episodeNumber: request.episodeNumber,
        animeTitle: request.animeTitle,
        episodeLabel: request.episodeLabel,
        quality: request.quality ?? null,
        playerName: request.playerName ?? null,
        status,
        percent,
        ...(status === "queued" && heldFor(request) ? { waiting: heldFor(request)! } : {}),
      });
      const waiting = new Set(jobQueue.map(jobKey));
      // Started (running or paused) first, in the order they were asked for, then those not begun.
      const started = [...downloads].map(([key, state]) =>
        entry(state.request, state.running ? "downloading" : waiting.has(key) ? "queued" : "paused", state.lastPercent));
      const gettingLinks = [...resolving.values()].filter((pending) => !pending.cancelled).map((pending) => entry(pending.request, pending.paused ? "paused" : "downloading", 0));
      const notBegun = jobQueue.flatMap((job) => (job.kind === "start" ? [entry(job.request, "queued", 0)] : []));
      return [...started, ...gettingLinks, ...notBegun];
    },
    estimateSize: estimateStreamSize,

    async getForEpisode(sourceId: string, animeId: string, episodeId: string): Promise<DownloadedEpisodeFile | null> {
      const row = await getDownloadedEpisode(sourceId, animeId, episodeId);
      if (!row) return null;
      // Only a file known to be gone counts: one that could not be looked at is left to the player.
      const missing = await downloadedSize({ outFile: row.filePath, parts: row.parts }).then((size) => size === null, () => false);
      return missing ? { ...row, missing } : row;
    },

    async remove(sourceId: string, animeId: string, episodeId: string): Promise<void> {
      const row = await getDownloadedEpisode(sourceId, animeId, episodeId);
      await deleteDownloadedEpisodeRow(sourceId, animeId, episodeId);
      // A download from before file names were unique can share its file with another episode's:
      // that one keeps it.
      if (row && !(await isDownloadFileInUse(row.filePath))) {
        await removeDownloadFiles({ outFile: row.filePath, parts: row.parts });
        await Promise.all(row.subtitles.map((subtitle) => removeQuietly(subtitle.filePath)));
      }
    },
  };
}
