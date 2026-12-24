// The path for HLS streams and plain files on the phone and on Windows: mpv (nativeVideo.ts makes the
// <video> element stand for it). This starts a stream there and carries out what its server
// (MpvStreamServer.kt, main/mpv/streamServer.ts) and mpv report: a link renewed when it expires, a failure passed on, or - where
// mpv is not to be had or can't open the stream - the web view's own players instead.
// Log scopes: player:load (the trace), player:mpv.
import type { PlayerLink } from "@shared/types";
import { hibiki } from "@/lib/hibiki";
import { audioTrackLabel, matchAudioTrack } from "@/lib/hlsAudio";
import { autoQualityCap, playerBufferSeconds, recordThroughput, subscribeConnection } from "@/lib/connectionQuality";
import { log } from "@/lib/log";
import { playbackUrl } from "@/lib/playbackUrl";
import { countVideoBytes, countVideoCacheHit } from "@/lib/trafficStats";
import { usePlayerPrefsStore } from "@/stores/playerPrefsStore";
import { playbackUrlLabel } from "../playerUtils";
import { watchStalls } from "../stallTracker";
import { startPosition } from "../streamPolicy";
import { isWebGpuAvailable, type UpscaleMode } from "../upscaler";
import { takeOverVideo, type NativeVideo } from "./nativeVideo";
import type { HlsSourceContext } from "./types";

/** Fresh links asked for in a row without a segment in between. */
const MAX_RENEWALS = 2;
/** An end this far before the stream's length is a break, not the end. */
const EARLY_END_SECONDS = 20;

/** Set once mpv turned out not to work here. */
let engineMissing = false;
/** Streams mpv could not open, left to the web view for this session. */
const refusedStreams = new Set<string>();
let loads = 0;
/** The stream that plays, where it has a lighter rendition to go over to. */
let lowering: string | null = null;

/** Whether `url` goes to a lighter picture by itself when the line cannot carry it. */
export const lowersByItself = (url: string) => lowering === url;

/**
 * Whether `link` plays on mpv. DASH stays with dash.js - ffmpeg's reading of it is not up to it - and so
 * does, on the phone, any stream while the picture enhancer is on: it works on the page's own frames.
 */
export function playsNatively(link: PlayerLink | undefined, upscale: UpscaleMode): boolean {
  if (!link || !hibiki.player.native || engineMissing || link.type === "DIRECT_DASH") return false;
  if (!hibiki.player.native.attach && upscale !== "off" && isWebGpuAvailable()) return false;
  const url = playbackUrl(link.url);
  return !refusedStreams.has(url) && /^(https?|data|hibiki-download):/i.test(url);
}

export interface NativeSourceContext extends HlsSourceContext {
  hls: boolean;
  /** Starts the same link again, now on the web view's players. */
  useWebPlayer: () => void;
}

/** Takes the element over at once; the stream itself starts when the returned function is called. */
export function prepareNativeSource(video: HTMLVideoElement, options: Pick<NativeSourceContext, "link" | "streamUrl" | "pendingSourceSwitchRef" | "retryPositionMsRef" | "startPositionMsRef">) {
  const pending = options.pendingSourceSwitchRef.current;
  const from = startPosition(options.link.url, pending, options.retryPositionMsRef.current, options.startPositionMsRef.current);
  const prefs = usePlayerPrefsStore.getState();
  const start = {
    position: from.seconds,
    paused: from.from === "switch" && !pending!.resume,
    speed: prefs.playbackSpeed,
    volume: prefs.volume,
    muted: prefs.muted,
  };
  return { start, element: takeOverVideo(video, hibiki.player.native!, options.streamUrl, start) };
}

export function startNativeSource(ctx: NativeSourceContext, prepared: ReturnType<typeof prepareNativeSource>): void {
  const {
    video, link, streamUrl, audioUrl, sessionId, trace, traceId, isCancelled, register, loadActivity, hls,
    reportPlaybackFailure, setPlaybackError, setHlsAudio, preferredAudioTrackRef, refreshStreamRef, useWebPlayer,
  } = ctx;
  const player = hibiki.player.native!;
  const { start, element } = prepared;
  let load = ++loads;
  let renditions: { heights: number[]; height: number } | null = null;
  let over = false;
  let renewals = 0;
  let renewing = false;
  const stop = () => {
    if (over) return;
    over = true;
    offEvents();
    offConnection();
    offPrefs();
    offStalls();
    if (lowersByItself(streamUrl)) lowering = null;
    void player.stop({ load });
  };
  register({ stopTimers: () => {}, destroy: () => { trace(`detaching mpv: ${playbackUrlLabel(streamUrl)}`); stop(); element.release(); } });

  const fail = (reason: string) => {
    if (over || isCancelled()) return;
    log.warn("player:mpv", `[${traceId}] giving up on this stream: ${reason}`);
    if (!reportPlaybackFailure(link, reason)) setPlaybackError(reason);
    stop();
  };
  const renew = (status: number, reason: string) => {
    if (renewing) return;
    const expired = status >= 400 && status < 500 && element.started() && hls && !audioUrl;
    if (!expired || !refreshStreamRef.current || renewals >= MAX_RENEWALS) return fail(reason);
    renewing = true;
    renewals += 1;
    trace(`stream answered http ${status} mid-play; renewing its link while the buffer plays`);
    refreshStreamRef.current(link).then((fresh) => {
      renewing = false;
      if (over || isCancelled()) return;
      if (!fresh || fresh.type !== "DIRECT_HLS" || fresh.audioUrl) return fail(reason);
      const freshUrl = playbackUrl(fresh.url);
      trace(`continuing on a renewed link: ${playbackUrlLabel(freshUrl)}`);
      void player.renew({ load, from: streamUrl, to: freshUrl });
    }, (error: unknown) => {
      renewing = false;
      trace(`renewing the link failed: ${error instanceof Error ? error.message : String(error)}`);
      fail(reason);
    });
  };

  const offEvents = player.onEvent((event) => {
    if (event.load !== load || over || isCancelled()) return;
    switch (event.type) {
      case "received":
        loadActivity.mark();
        if (event.cached) countVideoCacheHit(event.bytes, event.url);
        else {
          countVideoBytes(event.bytes, event.url);
          if (event.ms > 0) {
            renewals = 0;
            recordThroughput(event.bytes, event.ms, streamUrl);
          }
        }
        return;
      case "refused":
        log.info("player:mpv", `[${traceId}] ${event.playlist ? "playlist" : "segment"} refused: ${event.reason}`);
        renew(event.status, event.reason);
        return;
      case "renditions":
        renditions = event;
        lowering = event.heights.some((height) => height < event.height) ? streamUrl : null;
        return;
      case "log":
        log.info("player:mpv", `[${traceId}] ${event.message}`);
        return;
      case "error":
        element.handle(event);
        if (event.engine) engineMissing = true;
        // Not a word against the stream yet: the other player may well take it.
        if (event.engine || !element.started()) {
          log.warn("player:mpv", `[${traceId}] ${event.reason}; playing it in the web view`);
          refusedStreams.add(streamUrl);
          stop();
          useWebPlayer();
          return;
        }
        fail(event.reason);
        return;
      case "ended":
        if (Number.isFinite(video.duration) && event.position < video.duration - EARLY_END_SECONDS) {
          log.warn("player:mpv", `[${traceId}] stream broke off at ${event.position.toFixed(1)}s of ${video.duration.toFixed(1)}s`);
          return fail("stream ended early");
        }
        element.handle(event);
        return;
      case "loaded": {
        trace(`mpv opened the stream; ${event.duration.toFixed(1)}s, sound tracks=${event.audioTracks.length}`);
        const tracks = event.audioTracks.map((track) => ({ name: track.title ?? undefined, lang: track.lang ?? undefined }));
        // Several dubs in one stream: the one picked for this title before, else the one the link is for.
        if (hls && tracks.length > 1) {
          const remembered = matchAudioTrack(tracks, preferredAudioTrackRef.current);
          const wanted = remembered >= 0 ? remembered : matchAudioTrack(tracks, link.audioTrack ?? link.translation);
          const selected = wanted >= 0 ? wanted : Math.max(0, event.audioTracks.findIndex((track) => track.selected));
          if (!event.audioTracks[selected].selected) element.setAudioTrack(event.audioTracks[selected].id);
          setHlsAudio({ labels: tracks.map(audioTrackLabel), selected, pick: (index) => {
            element.setAudioTrack(event.audioTracks[index].id);
            setHlsAudio((current) => (current ? { ...current, selected: index } : current));
          } });
        }
        element.handle(event);
        return;
      }
      default:
        element.handle(event);
    }
  });
  const offConnection = subscribeConnection(() => element.setBuffer(playerBufferSeconds()));
  const offPrefs = usePlayerPrefsStore.subscribe((state, previous) => {
    if (state.stableVolume !== previous.stableVolume) void player.setStableVolume({ value: state.stableVolume });
  });

  const bufferSeconds = playerBufferSeconds();
  const maxHeight = hls ? autoQualityCap(streamUrl) ?? 0 : 0;
  const open = (position: number, limit: number) => player.load({
    load, session: sessionId, url: streamUrl, hls, ...(audioUrl ? { audioUrl } : {}), maxHeight: limit, start: position,
    // As they are by now: the person may have paused, or changed the speed, while the headers were set up.
    paused: video.paused, speed: video.playbackRate, volume: video.volume, muted: video.muted, bufferSeconds: playerBufferSeconds(),
    stableVolume: usePlayerPrefsStore.getState().stableVolume,
  });
  // mpv keeps to one rendition. Where the line cannot carry it the stream is opened again at a lighter
  // one, from the same place; the picture stands still by then anyway.
  const offStalls = watchStalls(video, () => {
    if (over || isCancelled() || !renditions || usePlayerPrefsStore.getState().dataSaver === "off") return;
    const { heights, height } = renditions;
    const lighter = heights.filter((item) => item < height).sort((a, b) => b - a);
    if (!lighter.length) return;
    const cap = autoQualityCap(streamUrl) ?? Infinity;
    const next = lighter.find((item) => item <= cap) ?? lighter[lighter.length - 1];
    log.info("player:quality", `[${traceId}] ${height}p keeps stopping; going on in ${next}p from ${video.currentTime.toFixed(1)}s`);
    load = ++loads;
    renditions = null;
    open(video.currentTime, next).catch((error: unknown) => fail(error instanceof Error ? error.message : String(error)));
  });
  trace(`starting mpv at ${start.position.toFixed(1)}s; buffer ahead: ${bufferSeconds}s${maxHeight ? `; limit ${maxHeight}p` : ""}`);
  element.setBuffer(bufferSeconds);
  open(start.position, maxHeight).catch((error: unknown) => {
    if (over || isCancelled()) return;
    engineMissing = true;
    log.error("player:mpv", `[${traceId}] mpv is not available:`, error);
    stop();
    useWebPlayer();
  });
}

/** For tests: forgets what was learnt of this phone. */
export function resetNativeSource(): void {
  engineMissing = false;
  refusedStreams.clear();
}

export type { NativeVideo };
