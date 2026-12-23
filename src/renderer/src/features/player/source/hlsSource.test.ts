// @vitest-environment jsdom
// Pins the hls.js path of the player: how the engine is configured, what the load timeline logs, the
// startup watchdogs, quality / audio-track / codec choices on the parsed manifest, and what each
// kind of error does (retry, renew the link mid-play, recover, give up).
import { setPictureUnseen } from "../renditionCap";
import { cleanup } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { PlayerLink } from "@shared/types";
import { startHlsSource } from "./hlsSource";
import type { HlsSourceContext, StreamHandle } from "./types";

const fake = vi.hoisted(() => {
  class FakeHls {
    static instances: FakeHls[] = [];
    static supported = true;
    static isSupported() { return FakeHls.supported; }
    static DefaultConfig = { loader: class DefaultLoader {} };
    static Events = {
      MANIFEST_LOADING: "manifestLoading", MEDIA_ATTACHED: "mediaAttached", BUFFER_CREATED: "bufferCreated",
      MANIFEST_LOADED: "manifestLoaded", LEVEL_LOADED: "levelLoaded", FRAG_LOADING: "fragLoading", FRAG_LOADED: "fragLoaded",
      FRAG_BUFFERED: "fragBuffered", BUFFER_APPENDED: "bufferAppended", MANIFEST_PARSED: "manifestParsed",
      AUDIO_TRACK_SWITCHED: "audioTrackSwitched", ERROR: "error",
    };
    static ErrorTypes = { NETWORK_ERROR: "networkError", MEDIA_ERROR: "mediaError" };
    static ErrorDetails = { MANIFEST_LOAD_ERROR: "manifestLoadError", MANIFEST_LOAD_TIMEOUT: "manifestLoadTimeOut", FRAG_PARSING_ERROR: "fragParsingError" };
    config: Record<string, unknown>;
    handlers = new Map<string, (event: string, data: unknown) => void>();
    levels: { height: number; videoCodec?: string }[] = [];
    audioTracks: { name: string; lang: string }[] = [];
    audioTrack = 0;
    autoLevelCapping = -1;
    currentLevel = -1;
    loadSource = vi.fn();
    attachMedia = vi.fn();
    destroy = vi.fn();
    startLoad = vi.fn();
    recoverMediaError = vi.fn();
    removeLevel = vi.fn();
    constructor(config: Record<string, unknown>) { this.config = config; FakeHls.instances.push(this); }
    listeners = new Map<string, ((event: string, data: unknown) => void)[]>();
    on(event: string, handler: (event: string, data: unknown) => void) {
      this.handlers.set(event, handler);
      this.listeners.set(event, [...(this.listeners.get(event) ?? []), handler]);
    }
    off(event: string, handler: (event: string, data: unknown) => void) {
      this.listeners.set(event, (this.listeners.get(event) ?? []).filter((other) => other !== handler));
    }
    emit(event: string, data: unknown = {}) { for (const handler of [...(this.listeners.get(event) ?? [])]) handler(event, data); }
  }
  return { FakeHls };
});
const { FakeHls } = fake;
vi.mock("hls.js", () => ({ default: fake.FakeHls }));

const hibikiMock = vi.hoisted(() => ({
  player: { registerHeaderOrigin: vi.fn(), resolveStreamUrl: vi.fn(), streamUrl: undefined as unknown },
}));
vi.mock("@/lib/hibiki", () => ({ hibiki: hibikiMock }));
vi.mock("@/lib/log", () => ({ log: { debug: vi.fn(), info: vi.fn(), warn: vi.fn(), error: vi.fn() } }));
const net = vi.hoisted(() => ({
  seconds: 40,
  cap: null as number | null,
  listener: null as null | (() => void),
  unsubscribe: vi.fn(),
  recordThroughput: vi.fn(),
}));
vi.mock("@/lib/connectionQuality", () => ({
  playerBufferSeconds: () => net.seconds,
  autoQualityCap: () => net.cap,
  recordThroughput: net.recordThroughput,
  subscribeConnection: (fn: () => void) => { net.listener = fn; return net.unsubscribe; },
}));
const cache = vi.hoisted(() => ({ onHit: null as null | ((context: { frag?: object; url: string }, bytes: number) => void), base: null as unknown }));
vi.mock("@/lib/videoCache", () => ({
  videoCache: {
    hlsLoader: (base: unknown, onHit: (context: { frag?: object; url: string }, bytes: number) => void) => {
      cache.base = base;
      cache.onHit = onHit;
      return { cacheOf: base };
    },
  },
}));
const traffic = vi.hoisted(() => ({ countVideoBytes: vi.fn(), countVideoCacheHit: vi.fn() }));
vi.mock("@/lib/trafficStats", () => traffic);
const codecs = vi.hoisted(() => ({ preferred: new Set(["hevc"]), drop: [] as number[] }));
vi.mock("@/lib/efficientCodecs", () => ({
  codecFamily: (codec?: string) => (codec?.startsWith("hev") ? "hevc" : "avc"),
  preferredEfficientCodecs: () => Promise.resolve(codecs.preferred),
  redundantAvcLevels: () => codecs.drop,
}));
const audioMaster = vi.hoisted(() => ({ synthetic: vi.fn((network: unknown) => ({ syntheticOf: network })), master: vi.fn(() => "#EXTM3U master") }));
vi.mock("@/lib/hlsSeparateAudio", () => ({ syntheticManifestLoader: audioMaster.synthetic, separateAudioMaster: audioMaster.master }));
import { log } from "@/lib/log";

const link = { url: "https://cdn.example/a.m3u8", type: "DIRECT_HLS", headers: { Referer: "r" }, translation: "Dub" } as unknown as PlayerLink;
const streamUrl = "https://cdn.example/a.m3u8";

function setup(overrides: Partial<HlsSourceContext> = {}) {
  let cancelled = false;
  let handle: StreamHandle | null = null;
  const video = { src: "", buffered: { length: 0, start: () => 0, end: () => 0 }, addEventListener: vi.fn(), removeEventListener: vi.fn() } as unknown as HTMLVideoElement;
  const loadActivity = { hlsLoader: vi.fn((base: unknown) => ({ activityOf: base })) };
  const rebase = { hlsLoader: vi.fn((loader: unknown) => ({ rebaseOf: loader })), rebase: vi.fn() };
  const trace = vi.fn();
  const ctx: HlsSourceContext = {
    video, link, streamUrl, sessionId: "sess", trace, traceId: "p1", traceStartedAt: performance.now(), setupStartedAt: performance.now(),
    isCancelled: () => cancelled,
    register: (h) => { handle = h; },
    reportPlaybackFailure: vi.fn(() => false),
    setPlaybackError: vi.fn(),
    elementOwnsSourceRef: { current: false },
    audioUrl: null,
    loadActivity: loadActivity as never,
    rebase: rebase as never,
    setHlsAudio: vi.fn(),
    hlsInstanceRef: { current: null },
    pendingSourceSwitchRef: { current: null },
    retryPositionMsRef: { current: null },
    startPositionMsRef: { current: undefined },
    preferredAudioTrackRef: { current: null },
    refreshStreamRef: { current: undefined },
    ...overrides,
  };
  return { ctx, trace, video, loadActivity, rebase, cancel: () => { cancelled = true; }, handle: () => handle! };
}

/** Runs the source to the point where hls.js has been told to load, and returns the engine. */
async function start(overrides: Partial<HlsSourceContext> = {}) {
  const s = setup(overrides);
  await startHlsSource(s.ctx);
  const hls = FakeHls.instances[FakeHls.instances.length - 1];
  return { ...s, hls };
}

const frag = (extra: Record<string, unknown> = {}) => ({
  frag: { sn: 1, type: "main", level: 0, url: "https://cdn.example/seg1.ts", stats: { loaded: 5000, loading: { start: 0, first: 10, end: 110 } }, ...extra },
  payload: { byteLength: 5000 },
});
const error = (extra: Record<string, unknown> = {}) => ({ fatal: true, type: "otherError", details: "internalException", ...extra });
const logged = (level: "info" | "warn" | "error" | "debug") => vi.mocked(log[level]).mock.calls.map((call) => call.map(String).join(" "));

beforeEach(() => {
  vi.useFakeTimers();
  FakeHls.instances = [];
  FakeHls.supported = true;
  net.seconds = 40;
  net.cap = null;
  net.listener = null;
  net.unsubscribe.mockClear();
  net.recordThroughput.mockClear();
  cache.onHit = null;
  hibikiMock.player.streamUrl = undefined;
  hibikiMock.player.registerHeaderOrigin.mockReset().mockResolvedValue(undefined);
  hibikiMock.player.resolveStreamUrl.mockReset().mockImplementation((url: string) => Promise.resolve(url));
  traffic.countVideoBytes.mockClear();
  traffic.countVideoCacheHit.mockClear();
  codecs.drop = [];
  audioMaster.synthetic.mockClear();
  audioMaster.master.mockClear();
  for (const level of ["info", "warn", "error", "debug"] as const) vi.mocked(log[level]).mockClear();
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

describe("starting the engine", () => {
  it("creates hls.js, loads the stream and attaches the element", async () => {
    const { hls, video, ctx } = await start();
    expect(FakeHls.instances).toHaveLength(1);
    expect(hls.loadSource).toHaveBeenCalledWith(streamUrl);
    expect(hls.attachMedia).toHaveBeenCalledWith(video);
    expect(ctx.elementOwnsSourceRef.current).toBe(false);
  });

  it("where hls.js is unsupported the element plays the stream itself", async () => {
    FakeHls.supported = false;
    const { ctx, video, trace } = setup();
    await startHlsSource(ctx);
    expect(FakeHls.instances).toHaveLength(0);
    expect(video.src).toBe(streamUrl);
    expect(ctx.elementOwnsSourceRef.current).toBe(true);
    expect(trace).not.toHaveBeenCalledWith(expect.stringContaining("creating hls.js"));
  });

  it("a stream abandoned while the engine was loading is never started", async () => {
    const { ctx, cancel } = setup();
    cancel();
    await startHlsSource(ctx);
    expect(FakeHls.instances).toHaveLength(0);
    expect(ctx.elementOwnsSourceRef.current).toBe(false);
  });

  it("the engine is configured for memory and bandwidth", async () => {
    const { hls } = await start();
    expect(hls.config).toMatchObject({
      startPosition: -1, startFragPrefetch: true, backBufferLength: 30, maxBufferLength: 40, maxMaxBufferLength: 60,
      maxBufferSize: 60_000_000, capLevelToPlayerSize: true,
    });
  });

  it("read-ahead follows the Buffer setting (shorter on mobile data)", async () => {
    net.seconds = 15;
    const { hls } = await start();
    expect(hls.config).toMatchObject({ maxBufferLength: 15, maxMaxBufferLength: 23 });
  });
});

describe("where it starts playing", () => {
  it("at the saved position", async () => {
    const { hls, trace } = await start({ startPositionMsRef: { current: 40_000 } });
    expect(hls.config.startPosition).toBe(40);
    expect(trace).toHaveBeenCalledWith("starting hls.js at 40.0s");
  });

  it("at the old stream's position after a switch, which wins over the saved one", async () => {
    const { hls } = await start({
      startPositionMsRef: { current: 40_000 },
      pendingSourceSwitchRef: { current: { fromUrl: "https://other", position: 300, resume: true } },
    });
    expect(hls.config.startPosition).toBe(300);
  });

  it("starts a segment earlier, with a new engine, when the position's segment has no keyframe", async () => {
    vi.useFakeTimers();
    try {
      const { hls } = await start({ startPositionMsRef: { current: 25_000 } });
      hls.emit("error", { fatal: false, type: "mediaError", details: "fragParsingError", frag: { type: "main", sn: 4, start: 24 } });
      await vi.runOnlyPendingTimersAsync();
      expect(hls.destroy).toHaveBeenCalled();
      expect(FakeHls.instances).toHaveLength(2);
      expect(FakeHls.instances[1].config.startPosition).toBe(23.5);
      expect(FakeHls.instances[1].loadSource).toHaveBeenCalled();
    } finally {
      vi.useRealTimers();
    }
  });

  it("at the failure point after a retry", async () => {
    const { hls } = await start({ startPositionMsRef: { current: 40_000 }, retryPositionMsRef: { current: 91_500 } });
    expect(hls.config.startPosition).toBe(91.5);
  });

  it("from the beginning otherwise, without saying so", async () => {
    const { hls, trace } = await start({ startPositionMsRef: { current: 0 } });
    expect(hls.config.startPosition).toBe(-1);
    expect(trace).not.toHaveBeenCalledWith(expect.stringContaining("starting hls.js at"));
  });
});

describe("the loader chain", () => {
  it("is the engine's own loader on desktop without separate audio, wrapped for activity, cache and token renewal", async () => {
    const { hls, loadActivity, rebase } = await start();
    expect(loadActivity.hlsLoader).toHaveBeenCalledWith(FakeHls.DefaultConfig.loader);
    expect(cache.base).toEqual({ activityOf: FakeHls.DefaultConfig.loader });
    expect(rebase.hlsLoader).toHaveBeenCalledWith({ cacheOf: { activityOf: FakeHls.DefaultConfig.loader } });
    expect(hls.config.loader).toEqual({ rebaseOf: { cacheOf: { activityOf: FakeHls.DefaultConfig.loader } } });
  });

  it("with a stream proxy the engine's loader is wrapped to go through it", async () => {
    hibikiMock.player.streamUrl = (session: string, url: string) => `proxy://${session}/${url}`;
    const { loadActivity } = await start();
    const used = loadActivity.hlsLoader.mock.calls[0][0] as { name: string };
    expect(used).not.toBe(FakeHls.DefaultConfig.loader);
    expect(Object.getPrototypeOf(used)).toBe(FakeHls.DefaultConfig.loader);
  });

  it("a separate audio playlist is paired with the video by a master playlist made here", async () => {
    await start({ audioUrl: "https://cdn.example/audio.m3u8" });
    expect(audioMaster.master).toHaveBeenCalledWith(streamUrl, "https://cdn.example/audio.m3u8");
    expect(audioMaster.synthetic).toHaveBeenCalledWith(FakeHls.DefaultConfig.loader, streamUrl, "#EXTM3U master");
  });
});

describe("connection changes", () => {
  it("move the read-ahead and log it", async () => {
    const { hls, trace } = await start();
    net.seconds = 15;
    net.listener!();
    expect(hls.config).toMatchObject({ maxBufferLength: 15, maxMaxBufferLength: 23 });
    expect(trace).toHaveBeenCalledWith("buffer ahead: 15s (network changed)");
  });

  it("that change nothing are not logged", async () => {
    const { trace } = await start();
    trace.mockClear();
    net.listener!();
    expect(trace).not.toHaveBeenCalled();
  });
});

describe("startup watchdogs", () => {
  it("warn once each when the manifest, the first fragment and its buffering are late", async () => {
    await start();
    vi.advanceTimersByTime(4_999);
    expect(logged("warn")).toEqual([]);
    vi.advanceTimersByTime(1);
    expect(logged("warn").join("\n")).toContain("still waiting for HLS manifest response");
    vi.advanceTimersByTime(7_000);
    expect(logged("warn").join("\n")).toContain("manifest not followed by first HLS fragment response");
    vi.advanceTimersByTime(6_000);
    expect(logged("warn").join("\n")).toContain("first HLS fragment has not reached buffer");
    expect(logged("warn")).toHaveLength(3);
    expect(logged("warn")[0]).toMatch(/player:hls \[p1 \+\d+ms\]/);
  });

  it("stay quiet for the stages that happened in time", async () => {
    const { hls } = await start();
    hls.emit("manifestLoaded", { stats: { loading: { start: 0, end: 80 } }, levels: [{}], url: streamUrl });
    hls.emit("fragLoaded", frag());
    hls.emit("fragBuffered", { frag: { sn: 1 } });
    vi.advanceTimersByTime(30_000);
    expect(logged("warn")).toEqual([]);
  });

  it("are stopped by the teardown", async () => {
    const { handle } = await start();
    handle().stopTimers();
    vi.advanceTimersByTime(30_000);
    expect(logged("warn")).toEqual([]);
  });

  it("say nothing for a stream that was abandoned", async () => {
    const { cancel } = await start();
    cancel();
    vi.advanceTimersByTime(30_000);
    expect(logged("warn")).toEqual([]);
  });
});

describe("the load timeline", () => {
  it("is written to the trace", async () => {
    const { hls, trace } = await start();
    trace.mockClear();
    hls.emit("manifestLoading", { url: "https://cdn.example/a.m3u8?token=1" });
    hls.emit("mediaAttached");
    hls.emit("bufferCreated", { tracks: { video: { container: "video/mp4", codec: "avc1" } } });
    hls.emit("manifestLoaded", { stats: { loading: { start: 100, end: 350 } }, levels: [{}, {}], url: streamUrl });
    hls.emit("levelLoaded", { level: 1, details: { fragments: [1, 2, 3], live: false, url: streamUrl } });
    const text = trace.mock.calls.map(([m]) => m as string);
    expect(text.some((m) => m.startsWith("manifest request started"))).toBe(true);
    expect(text).toContain("hls.js media source attached to video element");
    expect(text).toContain("media source buffers created");
    expect(text.some((m) => m.startsWith("manifest response received in 250ms; levels=2"))).toBe(true);
    expect(text.some((m) => m.startsWith("level playlist loaded: level=1, fragments=3, live=false"))).toBe(true);
  });

  it("names only the first fragment requests", async () => {
    const { hls, trace } = await start();
    trace.mockClear();
    hls.emit("fragLoading", { frag: { sn: "initSegment", type: "main", level: 0, url: "u" } });
    hls.emit("fragLoading", { frag: { sn: 2, type: "main", level: 0, url: "u" } });
    hls.emit("fragLoading", { frag: { sn: 3, type: "main", level: 0, url: "u" } });
    expect(trace).toHaveBeenCalledTimes(2);
  });

  it("describes the first fragment once, and only the first five appends", async () => {
    const { hls, trace } = await start();
    trace.mockClear();
    hls.emit("fragLoaded", frag());
    hls.emit("fragLoaded", frag({ sn: 2 }));
    expect(trace.mock.calls.filter(([m]) => String(m).startsWith("first fragment response"))).toHaveLength(1);
    expect(trace.mock.calls[0][0]).toContain("response in 110ms; bytes=5000; sn=1");
    trace.mockClear();
    hls.emit("fragBuffered", { frag: { sn: 1 } });
    hls.emit("fragBuffered", { frag: { sn: 2 } });
    expect(trace.mock.calls.filter(([m]) => String(m).startsWith("first fragment buffered"))).toHaveLength(1);
    trace.mockClear();
    const range = { length: 1, start: () => 0, end: () => 6 };
    for (let i = 0; i < 8; i++) hls.emit("bufferAppended", { timeRanges: { video: range }, parent: "main", frag: { sn: i } });
    expect(trace).toHaveBeenCalledTimes(5);
    expect(trace.mock.calls[0][0]).toContain("buffer append completed: parent=main, sn=0");
    expect(trace.mock.calls[0][1]).toBe("video:0.00-6.00s");
  });
});

describe("traffic and speed measurement", () => {
  it("every network segment counts as traffic and as a speed sample", async () => {
    const { hls } = await start();
    hls.emit("fragLoaded", frag());
    expect(net.recordThroughput).toHaveBeenCalledWith(5000, 100, expect.stringMatching(/^https?:/));
    expect(traffic.countVideoBytes).toHaveBeenCalledWith(5000, "https://cdn.example/seg1.ts");
  });

  it("a segment served from the disk cache is neither", async () => {
    const { hls } = await start();
    const data = frag();
    cache.onHit!({ frag: data.frag, url: data.frag.url }, 5000);
    hls.emit("fragLoaded", data);
    expect(traffic.countVideoCacheHit).toHaveBeenCalledWith(5000, "https://cdn.example/seg1.ts");
    expect(net.recordThroughput).not.toHaveBeenCalled();
    expect(traffic.countVideoBytes).not.toHaveBeenCalled();
  });

  it("a cache hit that is not a segment (a playlist) is counted but marks no segment", async () => {
    const { hls } = await start();
    cache.onHit!({ url: "https://cdn.example/a.m3u8" }, 900);
    expect(traffic.countVideoCacheHit).toHaveBeenCalledWith(900, "https://cdn.example/a.m3u8");
    hls.emit("fragLoaded", frag());
    expect(traffic.countVideoBytes).toHaveBeenCalled();
  });

  it("no timing means no speed sample", async () => {
    const { hls } = await start();
    hls.emit("fragLoaded", frag());
    net.recordThroughput.mockClear();
    traffic.countVideoBytes.mockClear();
    const data = frag({ sn: 2 });
    (data.frag.stats as { loading?: unknown }).loading = undefined;
    hls.emit("fragLoaded", data);
    expect(net.recordThroughput).not.toHaveBeenCalled();
    expect(traffic.countVideoBytes).toHaveBeenCalled();
  });
});

describe("the parsed manifest", () => {
  const parsed = (levels: { height: number; videoCodec?: string }[]) => ({ levels });

  it("hands the engine to the player", async () => {
    const { hls, ctx } = await start();
    hls.levels = [{ height: 1080 }];
    hls.emit("manifestParsed", parsed(hls.levels));
    expect(ctx.hlsInstanceRef.current).toBe(hls);
  });

  it("auto quality caps the rendition at the limit", async () => {
    net.cap = 720;
    const { hls, trace } = await start();
    hls.levels = [{ height: 360 }, { height: 720 }, { height: 1080 }];
    hls.emit("manifestParsed", parsed(hls.levels));
    expect(hls.autoLevelCapping).toBe(1);
    expect(trace).toHaveBeenCalledWith("auto quality: renditions capped at 720p (limit 720p)");
  });

  it("follows the limit while the episode plays, a hidden window aside", async () => {
    const { hls } = await start();
    hls.levels = [{ height: 360 }, { height: 720 }, { height: 1080 }];
    hls.emit("manifestParsed", parsed(hls.levels));
    expect(hls.autoLevelCapping).toBe(-1);
    net.cap = 720;
    net.listener!();
    expect(hls.autoLevelCapping).toBe(1);
    setPictureUnseen(hls, "hidden", true);
    net.cap = 360;
    net.listener!();
    net.cap = null;
    net.listener!();
    expect(hls.autoLevelCapping).toBe(0);
    setPictureUnseen(hls, "hidden", false);
    expect(hls.autoLevelCapping).toBe(-1);
  });

  it("a rendition of unknown height is never the cap", async () => {
    net.cap = 720;
    const { hls } = await start();
    hls.levels = [{ height: 0 }, { height: 1080 }];
    hls.emit("manifestParsed", parsed(hls.levels));
    expect(hls.autoLevelCapping).toBe(0);
    hls.levels = [{ height: 360 }, { height: 0 }, { height: 1080 }];
    hls.emit("manifestParsed", parsed(hls.levels));
    expect(hls.autoLevelCapping).toBe(0);
  });

  it("when every rendition is taller than the limit, the lowest one", async () => {
    net.cap = 480;
    const { hls } = await start();
    hls.levels = [{ height: 720 }, { height: 1080 }];
    hls.emit("manifestParsed", parsed(hls.levels));
    expect(hls.autoLevelCapping).toBe(0);
  });

  it("no limit, or a single rendition, leaves the choice to the engine", async () => {
    const a = await start();
    a.hls.levels = [{ height: 360 }, { height: 1080 }];
    a.hls.emit("manifestParsed", parsed(a.hls.levels));
    expect(a.hls.autoLevelCapping).toBe(-1);
    net.cap = 480;
    const b = await start();
    b.hls.levels = [{ height: 1080 }];
    b.hls.emit("manifestParsed", parsed(b.hls.levels));
    expect(b.hls.autoLevelCapping).toBe(-1);
  });

  it("drops the H.264 renditions that a lighter codec covers, and re-applies the cap", async () => {
    net.cap = 720;
    const { hls, trace } = await start();
    hls.levels = [{ height: 720, videoCodec: "avc1" }, { height: 720, videoCodec: "hev1" }, { height: 1080, videoCodec: "hev1" }];
    codecs.drop = [0];
    hls.emit("manifestParsed", parsed(hls.levels));
    await vi.advanceTimersByTimeAsync(0);
    expect(hls.removeLevel).toHaveBeenCalledWith(0);
    expect(trace).toHaveBeenCalledWith("codecs: dropped 1 H.264 rendition(s) covered by hevc");
  });

  it("never drops them all, and leaves a stream of only H.264 alone", async () => {
    const { hls } = await start();
    hls.levels = [{ height: 720, videoCodec: "hev1" }, { height: 1080, videoCodec: "hev1" }];
    codecs.drop = [0, 1];
    hls.emit("manifestParsed", parsed(hls.levels));
    await vi.advanceTimersByTimeAsync(0);
    expect(hls.removeLevel).not.toHaveBeenCalled();

    const plain = await start();
    plain.hls.levels = [{ height: 720, videoCodec: "avc1" }];
    codecs.drop = [0];
    plain.hls.emit("manifestParsed", parsed(plain.hls.levels));
    await vi.advanceTimersByTimeAsync(0);
    expect(plain.hls.removeLevel).not.toHaveBeenCalled();
  });

  describe("several dubs in one stream", () => {
    const tracks = [{ name: "Original", lang: "ja" }, { name: "Russian", lang: "ru" }];

    it("plays the one this link is for", async () => {
      const { hls, ctx, trace } = await start({ link: { ...link, audioTrack: "Russian" } as PlayerLink });
      hls.audioTracks = tracks;
      hls.emit("manifestParsed", parsed([]));
      expect(hls.audioTrack).toBe(1);
      expect(trace).toHaveBeenCalledWith(expect.stringContaining("audio track: Russian"));
      expect(ctx.setHlsAudio).toHaveBeenCalledWith({ labels: expect.any(Array), selected: 1 });
      expect((vi.mocked(ctx.setHlsAudio).mock.calls[0][0] as { labels: string[] }).labels).toHaveLength(2);
    });

    it("prefers the track remembered for this title", async () => {
      const { hls } = await start({ link: { ...link, audioTrack: "Russian" } as PlayerLink, preferredAudioTrackRef: { current: "Original" } });
      hls.audioTracks = tracks;
      hls.audioTrack = 1;
      hls.emit("manifestParsed", parsed([]));
      expect(hls.audioTrack).toBe(0);
    });

    it("leaves the engine's default when nothing matches, still telling the player the list", async () => {
      const { hls, ctx } = await start({ link: { ...link, audioTrack: "Klingon", translation: "Klingon" } as PlayerLink });
      hls.audioTracks = tracks;
      hls.audioTrack = 1;
      hls.emit("manifestParsed", parsed([]));
      expect(hls.audioTrack).toBe(1);
      expect(ctx.setHlsAudio).toHaveBeenCalledWith({ labels: expect.any(Array), selected: 1 });
    });

    it("a track that is already playing is not set again", async () => {
      const { hls, trace } = await start({ link: { ...link, audioTrack: "Russian" } as PlayerLink });
      hls.audioTracks = tracks;
      hls.audioTrack = 1;
      trace.mockClear();
      hls.emit("manifestParsed", parsed([]));
      expect(trace).not.toHaveBeenCalledWith(expect.stringContaining("audio track:"));
    });

    it("one track is nothing to choose between", async () => {
      const { hls, ctx } = await start();
      hls.audioTracks = [tracks[0]];
      hls.emit("manifestParsed", parsed([]));
      expect(ctx.setHlsAudio).not.toHaveBeenCalled();
    });

    it("a switch of track is mirrored to the player", async () => {
      const { hls, ctx } = await start();
      hls.emit("audioTrackSwitched", { id: 1 });
      const update = vi.mocked(ctx.setHlsAudio).mock.calls[0][0] as (current: { labels: string[]; selected: number } | null) => unknown;
      expect(update({ labels: ["a", "b"], selected: 0 })).toEqual({ labels: ["a", "b"], selected: 1 });
      expect(update(null)).toBeNull();
    });
  });
});

describe("errors", () => {
  it("fatal ones are logged as errors, handled ones quietly", async () => {
    const { hls } = await start();
    hls.emit("error", error({ fatal: true }));
    hls.emit("error", error({ fatal: false }));
    expect(logged("error").join("\n")).toContain("hls.js fatal error:");
    expect(logged("debug").join("\n")).toContain("hls.js non-fatal error:");
    expect(logged("error").join("\n")).toContain("player:hls [p1 +");
  });

  it("a non-fatal one changes nothing", async () => {
    const { hls, ctx } = await start();
    hls.emit("error", error({ fatal: false }));
    expect(hls.destroy).not.toHaveBeenCalled();
    expect(ctx.setPlaybackError).not.toHaveBeenCalled();
  });

  describe("a dead stream", () => {
    it("is given up on: the fallback logic first, the error shown when there is none, the engine destroyed", async () => {
      const { hls, ctx } = await start();
      hls.emit("error", error({ details: "internalException" }));
      expect(ctx.reportPlaybackFailure).toHaveBeenCalledWith(link, "internalException");
      expect(ctx.setPlaybackError).toHaveBeenCalledWith("internalException");
      expect(hls.destroy).toHaveBeenCalledTimes(1);
      expect(logged("warn").join("\n")).toContain("giving up on this stream: internalException");
    });

    it("another link taking over means no error on screen", async () => {
      const { hls, ctx } = await start({ reportPlaybackFailure: vi.fn(() => true) });
      hls.emit("error", error());
      expect(ctx.setPlaybackError).not.toHaveBeenCalled();
      expect(hls.destroy).toHaveBeenCalled();
    });

    it("stops the startup watchdogs, so a failed stream does not also log that it is waiting", async () => {
      const { hls } = await start();
      hls.emit("error", error());
      vi.advanceTimersByTime(30_000);
      expect(logged("warn").join("\n")).not.toContain("still waiting");
    });

    it("a refusal with an HTTP answer is not retried", async () => {
      const { hls, ctx } = await start();
      hls.emit("error", error({ type: "networkError", details: "manifestLoadError", response: { code: 404 }, context: { type: "manifest" } }));
      expect(logged("info").join("\n")).toContain("stream answered http 404, not retrying");
      expect(ctx.setPlaybackError).toHaveBeenCalledWith("manifestLoadError");
      vi.advanceTimersByTime(30_000);
      expect(hls.startLoad).not.toHaveBeenCalled();
    });

    it("an abandoned stream's late error does nothing", async () => {
      const { hls, ctx, cancel } = await start();
      cancel();
      hls.emit("error", error());
      expect(ctx.setPlaybackError).not.toHaveBeenCalled();
      expect(hls.destroy).not.toHaveBeenCalled();
    });

    it("a segment that parses to no media, again and again, is a dead stream", async () => {
      const { hls, ctx } = await start();
      for (let i = 0; i < 3; i++) hls.emit("error", error({ fatal: false, details: "fragParsingError", frag: { sn: 7, level: 0 } }));
      expect(ctx.setPlaybackError).not.toHaveBeenCalled();
      hls.emit("error", error({ fatal: false, details: "fragParsingError", frag: { sn: 7, level: 0 } }));
      expect(ctx.setPlaybackError).toHaveBeenCalledWith("fragment 7 has no media");
    });
  });

  describe("a media error", () => {
    it("is recovered by the engine, a few times", async () => {
      const { hls, ctx } = await start();
      for (let i = 0; i < 3; i++) hls.emit("error", error({ type: "mediaError", details: "bufferAppendError" }));
      expect(hls.recoverMediaError).toHaveBeenCalledTimes(3);
      hls.emit("error", error({ type: "mediaError", details: "bufferAppendError" }));
      expect(hls.recoverMediaError).toHaveBeenCalledTimes(3);
      expect(ctx.setPlaybackError).toHaveBeenCalledWith("bufferAppendError");
    });

    it("a segment that reaches the buffer gives the budget back", async () => {
      const { hls, ctx } = await start();
      for (let round = 0; round < 3; round++) {
        for (let i = 0; i < 3; i++) hls.emit("error", error({ type: "mediaError", details: "bufferAppendError" }));
        hls.emit("fragBuffered", { frag: { sn: round } });
      }
      expect(hls.recoverMediaError).toHaveBeenCalledTimes(9);
      expect(ctx.setPlaybackError).not.toHaveBeenCalled();
    });
  });

  describe("a network error that may pass", () => {
    const flaky = (extra: Record<string, unknown> = {}) => error({ type: "networkError", details: "fragLoadError", response: { code: 503 }, ...extra });

    it("resumes loading after a backoff that doubles", async () => {
      const { hls } = await start();
      hls.emit("error", flaky());
      vi.advanceTimersByTime(499);
      expect(hls.startLoad).not.toHaveBeenCalled();
      vi.advanceTimersByTime(1);
      expect(hls.startLoad).toHaveBeenCalledTimes(1);
      expect(logged("info").join("\n")).toContain("retrying stream load (1/3)");
      hls.emit("error", flaky());
      vi.advanceTimersByTime(999);
      expect(hls.startLoad).toHaveBeenCalledTimes(1);
      vi.advanceTimersByTime(1);
      expect(hls.startLoad).toHaveBeenCalledTimes(2);
    });

    it("a second error during the backoff restarts the wait instead of piling up", async () => {
      const { hls } = await start();
      hls.emit("error", flaky());
      vi.advanceTimersByTime(300);
      hls.emit("error", flaky());
      vi.advanceTimersByTime(5_000);
      expect(hls.startLoad).toHaveBeenCalledTimes(1);
    });

    it("gives up after the third retry", async () => {
      const { hls, ctx } = await start();
      for (let i = 0; i < 3; i++) hls.emit("error", flaky());
      expect(ctx.setPlaybackError).not.toHaveBeenCalled();
      hls.emit("error", flaky());
      expect(ctx.setPlaybackError).toHaveBeenCalledWith("fragLoadError");
    });

    it("a parsed manifest counts as the network answering again", async () => {
      const { hls, ctx } = await start();
      for (let i = 0; i < 3; i++) hls.emit("error", flaky());
      hls.emit("manifestParsed", { levels: [] });
      hls.emit("error", flaky());
      expect(ctx.setPlaybackError).not.toHaveBeenCalled();
    });

    it("a stream abandoned during the backoff is not resumed", async () => {
      const { hls, cancel } = await start();
      hls.emit("error", flaky());
      cancel();
      vi.advanceTimersByTime(5_000);
      expect(hls.startLoad).not.toHaveBeenCalled();
    });

    it("the teardown cancels the pending retry", async () => {
      const { hls, handle } = await start();
      hls.emit("error", flaky());
      handle().stopTimers();
      vi.advanceTimersByTime(5_000);
      expect(hls.startLoad).not.toHaveBeenCalled();
    });

    it("a failed manifest is loaded again from where the redirect lands", async () => {
      hibikiMock.player.resolveStreamUrl.mockResolvedValue("https://p13.cdn.example/a.m3u8");
      const { hls, trace } = await start();
      hls.emit("error", error({ type: "networkError", details: "manifestLoadTimeOut" }));
      vi.advanceTimersByTime(500);
      await vi.advanceTimersByTimeAsync(0);
      expect(logged("info").join("\n")).toContain("retrying manifest load (1/3)");
      expect(hibikiMock.player.resolveStreamUrl).toHaveBeenCalledWith(streamUrl, link.headers);
      expect(hls.loadSource).toHaveBeenLastCalledWith("https://p13.cdn.example/a.m3u8");
      expect(trace).toHaveBeenCalledWith(expect.stringContaining("retrying manifest at redirect target"));
      expect(hls.startLoad).not.toHaveBeenCalled();
    });

    it("a redirect that lands where it started is not announced", async () => {
      const { hls, trace } = await start();
      hls.emit("error", error({ type: "networkError", details: "manifestLoadTimeOut" }));
      vi.advanceTimersByTime(500);
      await vi.advanceTimersByTimeAsync(0);
      expect(hls.loadSource).toHaveBeenLastCalledWith(streamUrl);
      expect(trace).not.toHaveBeenCalledWith(expect.stringContaining("redirect target"));
    });

    it("an abandoned stream does not load the manifest it was waiting for", async () => {
      let resolve!: (url: string) => void;
      hibikiMock.player.resolveStreamUrl.mockImplementation(() => new Promise<string>((r) => { resolve = r; }));
      const { hls, cancel } = await start();
      hls.emit("error", error({ type: "networkError", details: "manifestLoadTimeOut" }));
      vi.advanceTimersByTime(500);
      cancel();
      resolve("https://elsewhere/a.m3u8");
      await vi.advanceTimersByTimeAsync(0);
      expect(hls.loadSource).toHaveBeenCalledTimes(1);
    });
  });

  describe("a token that ran out mid-play", () => {
    const refused = (extra: Record<string, unknown> = {}) => error({ type: "networkError", details: "fragLoadError", response: { code: 403 }, fatal: false, ...extra });
    const fresh = { url: "https://cdn2.example/b.m3u8", type: "DIRECT_HLS" } as PlayerLink;

    async function playing(refresh: (l: PlayerLink) => Promise<PlayerLink | null>, extra: Partial<HlsSourceContext> = {}) {
      const refreshStream = vi.fn(refresh);
      const s = await start({ refreshStreamRef: { current: refreshStream }, ...extra });
      s.hls.emit("fragLoaded", frag());
      return { ...s, refreshStream };
    }

    it("is renewed beside the playing buffer and the requests move over", async () => {
      const { hls, rebase, refreshStream, trace } = await playing(() => Promise.resolve(fresh));
      hls.emit("error", refused());
      expect(refreshStream).toHaveBeenCalledWith(link);
      await vi.advanceTimersByTimeAsync(0);
      expect(hibikiMock.player.registerHeaderOrigin).toHaveBeenCalledWith("sess", "https://cdn2.example/b.m3u8");
      expect(rebase.rebase).toHaveBeenCalledWith(streamUrl, "https://cdn2.example/b.m3u8");
      expect(trace).toHaveBeenCalledWith(expect.stringContaining("continuing on a renewed link"));
      expect(hls.startLoad).not.toHaveBeenCalled();
      expect(hls.destroy).not.toHaveBeenCalled();
    });

    it("loading is restarted when the engine gave up while the renewal was on its way", async () => {
      const { hls } = await playing(() => Promise.resolve(fresh));
      hls.emit("error", refused({ fatal: true }));
      await vi.advanceTimersByTimeAsync(0);
      expect(hls.startLoad).toHaveBeenCalledTimes(1);
    });

    it("no link to renew with means the stream is given up on", async () => {
      const { hls, ctx, trace } = await playing(() => Promise.resolve(null));
      hls.emit("error", refused());
      await vi.advanceTimersByTimeAsync(0);
      expect(trace).toHaveBeenCalledWith("no fresh link to continue on; switching the way a failure does");
      expect(ctx.reportPlaybackFailure).toHaveBeenCalledWith(link, "fragLoadError");
      expect(hls.destroy).toHaveBeenCalled();
    });

    it("a renewed link of another kind, or with separate audio, cannot continue this stream", async () => {
      const a = await playing(() => Promise.resolve({ ...fresh, type: "DIRECT_MP4" } as PlayerLink));
      a.hls.emit("error", refused());
      await vi.advanceTimersByTimeAsync(0);
      expect(a.hls.destroy).toHaveBeenCalled();
      const b = await playing(() => Promise.resolve({ ...fresh, audioUrl: "https://a" } as PlayerLink));
      b.hls.emit("error", refused());
      await vi.advanceTimersByTimeAsync(0);
      expect(b.hls.destroy).toHaveBeenCalled();
    });

    it("a renewal that fails is a failure", async () => {
      const { hls, ctx, trace } = await playing(() => Promise.reject(new Error("offline")));
      hls.emit("error", refused());
      await vi.advanceTimersByTimeAsync(0);
      expect(trace).toHaveBeenCalledWith("renewing the link failed: offline");
      expect(ctx.setPlaybackError).toHaveBeenCalledWith("fragLoadError");
    });

    it("is not attempted before anything has played, without a way to renew, or with separate audio", async () => {
      const early = vi.fn(() => Promise.resolve(fresh));
      const a = await start({ refreshStreamRef: { current: early } });
      a.hls.emit("error", refused());
      expect(early).not.toHaveBeenCalled();

      const b = await start();
      b.hls.emit("fragLoaded", frag());
      b.hls.emit("error", refused());
      expect(b.ctx.setPlaybackError).not.toHaveBeenCalled();

      const withAudio = vi.fn(() => Promise.resolve(fresh));
      const c = await start({ refreshStreamRef: { current: withAudio }, audioUrl: "https://cdn.example/audio.m3u8" });
      c.hls.emit("fragLoaded", frag());
      c.hls.emit("error", refused());
      expect(withAudio).not.toHaveBeenCalled();
    });

    it("a stream abandoned before the new link arrives is left alone", async () => {
      let resolve!: (link: PlayerLink) => void;
      const { hls, rebase, cancel } = await playing(() => new Promise<PlayerLink>((r) => { resolve = r; }));
      hls.emit("error", refused());
      cancel();
      resolve(fresh);
      await vi.advanceTimersByTimeAsync(0);
      expect(rebase.rebase).not.toHaveBeenCalled();
    });

    it("a segment that loads after a renewal makes the next expiry renewable again", async () => {
      const { hls, refreshStream } = await playing(() => Promise.resolve(fresh));
      hls.emit("error", refused());
      await vi.advanceTimersByTimeAsync(0);
      hls.emit("fragLoaded", frag({ sn: 2 }));
      hls.emit("error", refused());
      expect(refreshStream).toHaveBeenCalledTimes(2);
    });

    it("a renewed link that is refused at once is not renewed again", async () => {
      const { hls, refreshStream } = await playing(() => Promise.resolve(fresh));
      hls.emit("error", refused());
      await vi.advanceTimersByTimeAsync(0);
      hls.emit("error", refused());
      expect(refreshStream).toHaveBeenCalledTimes(1);
    });
  });
});

describe("tearing down", () => {
  it("destroys the engine and says which stream it let go of", async () => {
    const { handle, hls, trace } = await start();
    handle().destroy();
    expect(hls.destroy).toHaveBeenCalledTimes(1);
    expect(trace).toHaveBeenCalledWith(expect.stringContaining("detaching hls:"));
  });

  it("stops watching the connection", async () => {
    const { handle } = await start();
    handle().stopTimers();
    expect(net.unsubscribe).toHaveBeenCalledTimes(1);
  });

  it("is harmless for a stream where hls.js never started", async () => {
    FakeHls.supported = false;
    const { ctx, handle, trace } = setup();
    await startHlsSource(ctx);
    expect(() => { handle().stopTimers(); handle().destroy(); }).not.toThrow();
    expect(trace).not.toHaveBeenCalledWith(expect.stringContaining("detaching hls"));
  });
});
