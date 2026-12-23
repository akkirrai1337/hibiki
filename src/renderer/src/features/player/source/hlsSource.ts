// The hls.js path: creates the engine for a DIRECT_HLS stream (or lets the element play it natively
// where hls.js is unsupported), wires the load timeline into the log, and carries out what
// streamPolicy.ts decides for each error - retry, renew the link mid-play, recover, or give up.
// Log scopes: player:load (the trace), player:hls.
import type Hls from "hls.js";
import { playbackUrl } from "@/lib/playbackUrl";
import { audioTrackLabel, matchAudioTrack } from "@/lib/hlsAudio";
import { proxiedHlsLoader, usesStreamProxy } from "@/lib/streamProxy";
import { autoQualityCap, playerBufferSeconds, recordThroughput, subscribeConnection } from "@/lib/connectionQuality";
import { separateAudioMaster, syntheticManifestLoader } from "@/lib/hlsSeparateAudio";
import { codecFamily, preferredEfficientCodecs, redundantAvcLevels } from "@/lib/efficientCodecs";
import { countVideoBytes, countVideoCacheHit } from "@/lib/trafficStats";
import { videoCache } from "@/lib/videoCache";
import { hibiki } from "@/lib/hibiki";
import { log } from "@/lib/log";
import { setLevelLimit } from "../renditionCap";
import { MAX_NETWORK_RETRIES, StreamErrorPolicy, startPosition } from "../streamPolicy";
import { playbackUrlLabel } from "../playerUtils";
import { guardHlsStart } from "./hlsStart";
import type { HlsSourceContext } from "./types";

/** `earlier`: the start made again before `target`, whose own segment has no picture to begin with (hlsStart.ts). */
export async function startHlsSource(ctx: HlsSourceContext, earlier?: { from: number; target: number }): Promise<void> {
  const {
    video, link, streamUrl, audioUrl, sessionId, trace, traceId, traceStartedAt, setupStartedAt, isCancelled, register,
    loadActivity, rebase, reportPlaybackFailure, setPlaybackError, setHlsAudio,
    elementOwnsSourceRef, hlsInstanceRef, pendingSourceSwitchRef, retryPositionMsRef, startPositionMsRef,
    preferredAudioTrackRef, refreshStreamRef,
  } = ctx;
  let hls: Hls | null = null;
  let networkRetryTimer: number | null = null;
  let manifestTimer: number | null = null;
  let fragmentTimer: number | null = null;
  let bufferedTimer: number | null = null;
  let stopBufferWatch: (() => void) | null = null;
  let stopStartGuard: (() => void) | null = null;
  const handle = {
    stopTimers() {
      stopStartGuard?.();
      if (manifestTimer !== null) window.clearTimeout(manifestTimer);
      if (fragmentTimer !== null) window.clearTimeout(fragmentTimer);
      if (bufferedTimer !== null) window.clearTimeout(bufferedTimer);
      if (networkRetryTimer !== null) window.clearTimeout(networkRetryTimer);
      stopBufferWatch?.();
    },
    destroy() {
      if (hls) trace(`detaching hls: ${playbackUrlLabel(streamUrl)}`);
      hls?.destroy();
    },
  };
  register(handle);
  // HLS/DASH are large libraries and the catalog never needs them. Import only the engine
  // selected by this stream, keeping both out of the application's startup bundle.
  const { default: HlsEngine } = await import("hls.js");
  trace(`hls.js import ready in ${Math.round(performance.now() - setupStartedAt)}ms`);
  if (isCancelled()) return;
  elementOwnsSourceRef.current = !HlsEngine.isSupported();
  if (!HlsEngine.isSupported()) {
    video.src = streamUrl;
    return;
  }
  // Which stream this player instance is about to own. A switch that silently kept the old
  // stream, or a torn-down instance still loading, is otherwise invisible in an exported log.
  trace(`creating hls.js; nativeHls=${!HlsEngine.isSupported()}; attach target=${playbackUrlLabel(streamUrl)}`);
  // A host with a stream proxy (Android) gets every request routed through it; desktop keeps
  // hls.js's own loader. Separate audio is paired with the video in a master playlist made here.
  const hlsLoader = (base: typeof HlsEngine.DefaultConfig.loader) => {
    const network = usesStreamProxy() ? proxiedHlsLoader(base, sessionId) : base;
    return audioUrl ? syntheticManifestLoader(network, streamUrl, separateAudioMaster(streamUrl, audioUrl)) : network;
  };
  // hls.js's defaults keep every segment it has ever played (backBufferLength is Infinity) and
  // read ahead up to 10 minutes when the network allows, so a long session's buffered media
  // grew the renderer's memory for as long as the episode played. Thirty seconds behind the
  // playhead is plenty for a seek back; how far ahead is the "Buffer" setting (Settings > Network).
  // Where playback is about to jump to - the same order onLoadedMetadata seeks in. Without
  // it hls.js always fetched segment 1 first and only then the one the seek needed: seen
  // live, 871 KB downloaded and thrown away before resuming at 0:40, on every resume, retry
  // and fallback - on mobile data that one wasted segment was seconds of the startup.
  const target = earlier?.target ?? startPosition(link.url, pendingSourceSwitchRef.current, retryPositionMsRef.current, startPositionMsRef.current).seconds;
  const startAt = earlier?.from ?? target;
  if (startAt > 0) trace(`starting hls.js at ${startAt.toFixed(1)}s`);
  const bufferSeconds = playerBufferSeconds();
  trace(`buffer ahead: ${bufferSeconds}s`);
  // Segments served from the disk cache: neither traffic nor a measurement of the line's speed.
  const cachedFragments = new WeakSet<object>();
  hls = new HlsEngine({
    startPosition: startAt > 0 ? startAt : -1,
    // The first segment downloads while the media source is still being set up, instead of
    // only once it is ready.
    startFragPrefetch: true,
    backBufferLength: 30,
    // Read ahead as far as Settings > Network allows (40s by default, 15s on mobile data).
    maxBufferLength: bufferSeconds,
    maxMaxBufferLength: Math.round(bufferSeconds * 1.5),
    maxBufferSize: 60 * 1000 * 1000,
    // A rendition taller than the player shows is downloaded for nothing: in a small window
    // or picture-in-picture, hls.js stays at the one that fits (device pixels included).
    capLevelToPlayerSize: true,
    // Outermost: a renewed token's directory has to be in place before the request is counted
    // or sent through the proxy.
    // Inside it, segments already on disk (lib/videoCache.ts) are answered without a request.
    loader: rebase.hlsLoader(videoCache.hlsLoader(
      loadActivity.hlsLoader(usesStreamProxy() || audioUrl ? hlsLoader(HlsEngine.DefaultConfig.loader) : HlsEngine.DefaultConfig.loader),
      (context, bytes) => {
        if ("frag" in context) cachedFragments.add(context.frag as object);
        countVideoCacheHit(bytes, context.url);
      },
    )),
  });
  // Wi-Fi to mobile data mid-episode (or back): the read-ahead and the quality limit follow.
  const playerHls = hls;
  let applyHeightCap = () => {};
  stopBufferWatch = subscribeConnection(() => {
    applyHeightCap();
    const seconds = playerBufferSeconds();
    if (playerHls.config.maxBufferLength === seconds) return;
    playerHls.config.maxBufferLength = seconds;
    playerHls.config.maxMaxBufferLength = Math.round(seconds * 1.5);
    trace(`buffer ahead: ${seconds}s (network changed)`);
  });
  let manifestLoaded = false;
  let firstFragmentLoaded = false;
  let firstFragmentBuffered = false;
  manifestTimer = window.setTimeout(() => {
    if (!manifestLoaded && !isCancelled()) log.warn("player:hls", `[${traceId} +${Math.round(performance.now() - traceStartedAt)}ms] still waiting for HLS manifest response`);
  }, 5000);
  fragmentTimer = window.setTimeout(() => {
    if (!firstFragmentLoaded && !isCancelled()) log.warn("player:hls", `[${traceId} +${Math.round(performance.now() - traceStartedAt)}ms] manifest not followed by first HLS fragment response`);
  }, 12000);
  bufferedTimer = window.setTimeout(() => {
    if (!firstFragmentBuffered && !isCancelled()) log.warn("player:hls", `[${traceId} +${Math.round(performance.now() - traceStartedAt)}ms] first HLS fragment has not reached buffer`);
  }, 18000);
  hls.on(HlsEngine.Events.MANIFEST_LOADING, (_event, data) => {
    trace(`manifest request started: ${playbackUrlLabel(data.url)}`);
  });
  hls.on(HlsEngine.Events.MEDIA_ATTACHED, () => trace("hls.js media source attached to video element"));
  hls.on(HlsEngine.Events.BUFFER_CREATED, (_event, data) => {
    trace("media source buffers created", Object.entries(data.tracks).map(([name, track]) => `${name}:${track?.container ?? "?"}/${track?.codec ?? "?"}`).join(", "));
  });
  hls.on(HlsEngine.Events.MANIFEST_LOADED, (_event, data) => {
    manifestLoaded = true;
    if (manifestTimer !== null) window.clearTimeout(manifestTimer);
    trace(`manifest response received in ${Math.round(data.stats.loading.end - data.stats.loading.start)}ms; levels=${data.levels.length}; url=${playbackUrlLabel(data.url)}`);
  });
  hls.on(HlsEngine.Events.LEVEL_LOADED, (_event, data) => {
    trace(`level playlist loaded: level=${data.level}, fragments=${data.details.fragments.length}, live=${data.details.live}, url=${playbackUrlLabel(data.details.url)}`);
  });
  hls.on(HlsEngine.Events.FRAG_LOADING, (_event, data) => {
    if (data.frag.sn === "initSegment" || (typeof data.frag.sn === "number" && data.frag.sn < 3)) {
      trace(`fragment request started: sn=${data.frag.sn}, type=${data.frag.type}, level=${data.frag.level}, url=${playbackUrlLabel(data.frag.url)}`);
    }
  });
  hls.on(HlsEngine.Events.FRAG_LOADED, (_event, data) => {
    // Every segment is a measurement of the real speed to this CDN - what data saver's "auto"
    // decides the next episode's quality from (lib/connectionQuality.ts).
    const fromDisk = cachedFragments.has(data.frag);
    const loading = data.frag.stats?.loading;
    if (loading && !fromDisk) recordThroughput(data.frag.stats.loaded, loading.end - loading.first, streamUrl);
    if (!fromDisk) countVideoBytes(data.frag.stats.loaded, data.frag.url);
    errors.fragmentLoaded();
    if (firstFragmentLoaded) return;
    firstFragmentLoaded = true;
    if (fragmentTimer !== null) window.clearTimeout(fragmentTimer);
    const stats = data.frag.stats;
    trace(`first fragment response in ${stats ? Math.round(stats.loading.end - stats.loading.start) : "?"}ms; bytes=${stats?.loaded ?? data.payload.byteLength}; sn=${data.frag.sn}; url=${playbackUrlLabel(data.frag.url)}`);
  });
  hls.on(HlsEngine.Events.FRAG_BUFFERED, (_event, data) => {
    if (!firstFragmentBuffered) {
      firstFragmentBuffered = true;
      if (bufferedTimer !== null) window.clearTimeout(bufferedTimer);
      trace(`first fragment buffered; sn=${data.frag.sn}; buffer=${video.buffered.length ? `${video.buffered.start(0).toFixed(2)}-${video.buffered.end(video.buffered.length - 1).toFixed(2)}s` : "empty"}`);
    }
    errors.fragmentBuffered();
  });
  let appendedSegmentsLogged = 0;
  hls.on(HlsEngine.Events.BUFFER_APPENDED, (_event, data) => {
    if (appendedSegmentsLogged++ >= 5) return;
    const ranges = Object.entries(data.timeRanges).flatMap(([name, range]) => {
      if (!range || range.length === 0) return [];
      return [`${name}:${Array.from({ length: range.length }, (_, index) => `${range.start(index).toFixed(2)}-${range.end(index).toFixed(2)}s`).join(",")}`];
    });
    const pending = (data as typeof data & { pending?: number }).pending ?? "?";
    trace(`buffer append completed: parent=${data.parent}, sn=${data.frag.sn}, pending=${pending}`, ranges.join("; "));
  });
  // What every error means - retry, renew the token, move on, give up - is streamPolicy.ts's call;
  // this only carries it out. Without it a dead manifest (an expired token, a 403/404) was retried
  // forever behind an eternal spinner.
  const errors = new StreamErrorPolicy();
  // The startup watchdogs only describe a stream still on its way. Left running past a give-up,
  // they logged "still waiting for HLS manifest response" for a stream already failed with 403.
  const giveUp = () => {
    for (const timer of [manifestTimer, fragmentTimer, bufferedTimer]) if (timer !== null) window.clearTimeout(timer);
    hls?.destroy();
  };
  hls.on(HlsEngine.Events.MANIFEST_PARSED, (_event, data) => {
    errors.manifestParsed();
    // A master playlist with several renditions picks its own; auto quality keeps that pick at
    // or under the same height a source's separate quality links are held to.
    let appliedCap: string | null = null;
    applyHeightCap = () => {
      const heightCap = autoQualityCap(streamUrl);
      const levels = hls?.levels ?? [];
      if (!hls || isCancelled() || levels.length < 2) return;
      // The same limit over the same renditions: nothing to do, whatever else changed.
      const wanted = `${heightCap}/${levels.length}`;
      if (wanted === appliedCap || (heightCap === null && appliedCap === null)) return;
      appliedCap = wanted;
      if (heightCap === null) {
        setLevelLimit(hls, -1);
        trace("auto quality: no limit any more");
        return;
      }
      let cap = -1;
      levels.forEach((level, index) => { if (level.height > 0 && level.height <= heightCap) cap = index; });
      // Every rendition taller: the lowest of them, as with separate quality links.
      setLevelLimit(hls, Math.max(cap, 0));
      trace(`auto quality: renditions capped at ${levels[Math.max(cap, 0)].height}p (limit ${heightCap}p)`);
    };
    applyHeightCap();
    // HEVC/AV1 next to H.264 at the same height: keep the lighter codec (lib/efficientCodecs.ts).
    if (data.levels.some((level) => codecFamily(level.videoCodec) !== "avc")) {
      const parsedFor = hls;
      void preferredEfficientCodecs(data.levels).then((preferred) => {
        if (!parsedFor || hls !== parsedFor) return;
        const drop = redundantAvcLevels(parsedFor.levels, preferred);
        if (drop.length === 0 || drop.length >= parsedFor.levels.length) return;
        for (const index of drop) parsedFor.removeLevel(index);
        trace(`codecs: dropped ${drop.length} H.264 rendition(s) covered by ${[...preferred].join("/")}`);
        applyHeightCap();
      });
    }
    trace(`manifest parsed; levels=${data.levels.length}; selectedLevel=${hls?.currentLevel ?? "auto"}`);
    hlsInstanceRef.current = hls;
    // Several dubs in one stream: play the one this link is for, not the playlist's default.
    const audioTracks = hls?.audioTracks ?? [];
    if (hls && audioTracks.length > 1) {
      // The track picked for this title before, when this stream has it; else the link's own.
      const remembered = matchAudioTrack(audioTracks, preferredAudioTrackRef.current);
      const wanted = remembered >= 0 ? remembered : matchAudioTrack(audioTracks, link.audioTrack ?? link.translation);
      if (wanted >= 0 && wanted !== hls.audioTrack) {
        hls.audioTrack = wanted;
        trace(`audio track: ${audioTracks[wanted].name || audioTracks[wanted].lang} (for ${link.audioTrack ?? link.translation})`);
      }
      setHlsAudio({ labels: audioTracks.map(audioTrackLabel), selected: wanted >= 0 ? wanted : Math.max(0, hls.audioTrack) });
    }
  });
  hls.on(HlsEngine.Events.AUDIO_TRACK_SWITCHED, (_event, data) => {
    setHlsAudio((current) => (current ? { ...current, selected: data.id } : current));
  });
  // A successful buffer append is the real signal that recovery actually worked - resetting
  // only on MANIFEST_PARSED (which fires once, near the very start) would let one recovered
  // error early in playback silently use up the whole retry budget for a later, unrelated one.
  hls.on(HlsEngine.Events.ERROR, (_event, data) => {
    // Non-fatal is hls.js saying it has handled this itself. Recording it is worth doing,
    // reporting it as an error is not - a single dub switch produces a burst of them as the
    // segments in flight are cancelled, which buried the one line that mattered.
    const write = data.fatal ? log.error : log.debug;
    const stats = data.stats;
    const request = data.networkDetails as XMLHttpRequest | undefined;
    const requestDuration = stats?.loading?.start != null && stats.loading.end > stats.loading.start
      ? `${Math.round(stats.loading.end - stats.loading.start)}ms`
      : "incomplete";
    const failedUrl = data.response?.url ?? request?.responseURL ?? data.url ?? data.frag?.url ?? streamUrl;
    write("player:hls", `[${traceId} +${Math.round(performance.now() - traceStartedAt)}ms] hls.js ${data.fatal ? "fatal" : "non-fatal"} error:`, data.type, data.details, data.reason ?? "", data.response ? `http ${data.response.code}` : "", `url=${playbackUrlLabel(failedUrl)}`, `fragment=${data.frag?.sn ?? "?"}`, `level=${data.level ?? data.frag?.level ?? "?"}`, `context=${data.context?.type ?? "?"}`, `buffer=${data.buffer ?? data.bufferInfo?.len ?? "?"}`, `appendNoProgress=${data.appendsWithoutProgress ?? "?"}`, `requestStatus=${request?.status ?? "?"}`, request?.getResponseHeader?.("X-Hibiki-Error") ? `proxy=${request.getResponseHeader("X-Hibiki-Error")}` : "", `loaded=${stats?.loaded ?? "?"}`, `requestDuration=${requestDuration}`);
    const status = data.response?.code;
    const action = errors.decide({
      fatal: data.fatal,
      kind: data.type === HlsEngine.ErrorTypes.NETWORK_ERROR ? "network" : data.type === HlsEngine.ErrorTypes.MEDIA_ERROR ? "media" : "other",
      details: data.details,
      status: typeof status === "number" ? status : undefined,
      manifest: data.details === HlsEngine.ErrorDetails.MANIFEST_LOAD_ERROR || data.details === HlsEngine.ErrorDetails.MANIFEST_LOAD_TIMEOUT,
      manifestLoadError: data.details === HlsEngine.ErrorDetails.MANIFEST_LOAD_ERROR,
      emptyFragment: data.details === HlsEngine.ErrorDetails.FRAG_PARSING_ERROR && data.frag ? String(data.frag.sn) : undefined,
    }, firstFragmentLoaded && !audioUrl && refreshStreamRef.current !== undefined);
    const fail = (reason: string) => {
      if (isCancelled() || !hls) return;
      if (!reportPlaybackFailure(link, reason)) setPlaybackError(reason);
      giveUp();
    };
    switch (action.kind) {
      case "ignore":
        return;
      case "fail":
        if (action.answeredStatus !== undefined) log.info("player:hls", `stream answered http ${action.answeredStatus}, not retrying`);
        else log.warn("player:hls", `giving up on this stream: ${action.reason}`);
        fail(action.reason);
        return;
      case "recoverMedia":
        hls?.recoverMediaError();
        return;
      case "renew": {
        // Renewed beside the playback instead of tearing the stream down: the buffer keeps
        // playing while a fresh link is fetched, and the requests move over to it.
        trace(`stream answered http ${status} mid-play; renewing its link while the buffer plays`);
        const renewStartedAt = performance.now();
        void refreshStreamRef.current!(link).then(async (fresh) => {
          if (isCancelled() || !hls) return;
          if (!fresh || fresh.type !== "DIRECT_HLS" || fresh.audioUrl) {
            trace("no fresh link to continue on; switching the way a failure does");
            errors.renewalSettled();
            fail(action.reason);
            return;
          }
          const freshUrl = playbackUrl(fresh.url);
          // Desktop injects headers per origin, and a renewed link may come from another edge host.
          if (sessionId && /^https?:/i.test(freshUrl)) await hibiki.player.registerHeaderOrigin(sessionId, freshUrl).catch(() => undefined);
          if (isCancelled() || !hls) return;
          rebase.rebase(streamUrl, freshUrl);
          trace(`continuing on a renewed link after ${Math.round(performance.now() - renewStartedAt)}ms: ${playbackUrlLabel(freshUrl)}`);
          // hls.js stops loading after a fatal error; a non-fatal one it is still retrying itself.
          if (errors.renewalSettled()) hls.startLoad();
        }, (error: unknown) => {
          trace(`renewing the link failed: ${error instanceof Error ? error.message : String(error)}`);
          errors.renewalSettled();
          fail(action.reason);
        });
        return;
      }
      case "retry":
        // A short backoff keeps a dead edge host from being hammered while still recovering
        // quickly from a blip.
        if (networkRetryTimer !== null) window.clearTimeout(networkRetryTimer);
        networkRetryTimer = window.setTimeout(() => {
          networkRetryTimer = null;
          if (isCancelled() || !hls) return;
          log.info("player:hls", `retrying ${action.reloadManifest ? "manifest" : "stream"} load (${action.attempt}/${MAX_NETWORK_RETRIES})`);
          // startLoad() resumes fragment loading, but does not reliably recreate the loader after
          // the manifest itself failed.
          if (!action.reloadManifest) {
            hls.startLoad();
            return;
          }
          // Retrying the *same* URL is a coin flip when what failed is the CDN's load-balancing
          // redirect (Kodik's p14.solodcdn.com 302s to p13, with no CORS headers on the hop).
          // Ask the main process where the URL actually lands and load that instead.
          void hibiki.player.resolveStreamUrl(streamUrl, link.headers).then((finalUrl) => {
            if (isCancelled() || !hls) return;
            if (finalUrl !== streamUrl) trace(`retrying manifest at redirect target ${playbackUrlLabel(finalUrl)}`);
            hls.loadSource(finalUrl);
          });
        }, action.delayMs);
        return;
    }
  });
  if (target > 0) {
    stopStartGuard = guardHlsStart({
      engine: HlsEngine, hls, video, from: startAt, target,
      onTooLate: (from, why) => {
        if (isCancelled() || !hls) return;
        trace(`can't start at ${startAt.toFixed(1)}s (${why}); starting at ${from.toFixed(1)}s to reach ${target.toFixed(1)}s`);
        handle.stopTimers();
        handle.destroy();
        if (hlsInstanceRef.current === hls) hlsInstanceRef.current = null;
        void startHlsSource(ctx, { from, target });
      },
    });
  }
  hls.loadSource(streamUrl);
  hls.attachMedia(video);
  trace("loadSource() and attachMedia() called");
}
