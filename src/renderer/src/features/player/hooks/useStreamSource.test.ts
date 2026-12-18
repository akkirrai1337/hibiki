// @vitest-environment jsdom
// Pins how the player starts a stream and lets go of it: header registration, which engine gets the
// link, what is cleaned up when the link changes, and that a stream torn down mid-setup never starts.
import { cleanup, renderHook } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { PlayerLink } from "@shared/types";
import { useStreamSource, type StreamSourceInput } from "./useStreamSource";
import type { HlsSourceContext, SourceContext, StreamHandle } from "../source/types";

const hibikiMock = vi.hoisted(() => ({
  player: {
    registerHeaders: vi.fn(),
    registerHeaderOrigin: vi.fn(),
    unregisterHeaders: vi.fn(),
    streamUrl: undefined as undefined | ((sessionId: string, url: string) => string),
  },
}));
vi.mock("@/lib/hibiki", () => ({ hibiki: hibikiMock }));
vi.mock("@/lib/log", () => ({ log: { debug: vi.fn(), info: vi.fn(), warn: vi.fn(), error: vi.fn() } }));
vi.mock("hls.js", () => ({ default: {} }));
vi.mock("dashjs", () => ({}));
const sources = vi.hoisted(() => ({
  hls: vi.fn<(ctx: HlsSourceContext) => Promise<void>>(),
  dash: vi.fn<(ctx: SourceContext) => Promise<void>>(),
}));
vi.mock("../source/hlsSource", () => ({ startHlsSource: sources.hls }));
vi.mock("../source/dashSource", () => ({ startDashSource: sources.dash }));
import { log } from "@/lib/log";

const player = hibikiMock.player;
const flush = () => new Promise<void>((resolve) => setTimeout(resolve, 0));

function link(overrides: Partial<PlayerLink> = {}): PlayerLink {
  return { url: "https://cdn.example/a.m3u8", type: "DIRECT_HLS", headers: { Referer: "https://site.example" }, ...overrides } as PlayerLink;
}

function makeInput(overrides: Partial<StreamSourceInput> = {}) {
  const video = {
    src: "",
    getAttribute: () => video.src || null,
    removeAttribute: () => { (video as { src: string }).src = ""; },
    load: vi.fn(),
  } as unknown as HTMLVideoElement;
  const input: StreamSourceInput = {
    videoRef: { current: video },
    link: link(),
    playbackRetryKey: 0,
    armPlaybackTimeout: vi.fn(),
    reportPlaybackFailure: vi.fn(() => false),
    setPlaybackError: vi.fn(),
    setBuffering: vi.fn(),
    setHlsAudio: vi.fn(),
    playbackTraceRef: { current: null },
    playbackStartedAtRef: { current: 0 },
    firstFrameLoggedRef: { current: true },
    playbackTimeoutRef: { current: null },
    elementOwnsSourceRef: { current: true },
    loadActivityRef: { current: null },
    hlsInstanceRef: { current: null },
    pendingSourceSwitchRef: { current: null },
    retryPositionMsRef: { current: null },
    startPositionMsRef: { current: undefined },
    preferredAudioTrackRef: { current: null },
    refreshStreamRef: { current: undefined },
    ...overrides,
  };
  return { input, video };
}

function setup(overrides: Partial<StreamSourceInput> = {}) {
  const made = makeInput(overrides);
  const hook = renderHook((props: StreamSourceInput) => useStreamSource(props), { initialProps: made.input });
  return { ...made, ...hook };
}

let sessionCounter = 0;
let handles: StreamHandle[];
beforeEach(() => {
  sessionCounter = 0;
  handles = [];
  player.streamUrl = undefined;
  player.registerHeaders.mockReset().mockImplementation(() => Promise.resolve(`s${++sessionCounter}`));
  player.registerHeaderOrigin.mockReset().mockResolvedValue(undefined);
  player.unregisterHeaders.mockReset().mockResolvedValue(undefined);
  sources.hls.mockReset().mockImplementation(async (ctx) => { const h = { stopTimers: vi.fn(), destroy: vi.fn() }; handles.push(h); ctx.register(h); });
  sources.dash.mockReset().mockImplementation(async (ctx) => { const h = { stopTimers: vi.fn(), destroy: vi.fn() }; handles.push(h); ctx.register(h); });
  for (const fn of [log.error, log.warn]) vi.mocked(fn).mockClear();
});
afterEach(() => {
  // No `globals` in this project: testing-library does not unmount between tests by itself.
  cleanup();
});

describe("starting", () => {
  it("does nothing without a video element or a link", async () => {
    setup({ videoRef: { current: null } });
    setup({ link: undefined });
    await flush();
    expect(player.registerHeaders).not.toHaveBeenCalled();
  });

  it("resets the state of whatever played before and arms the startup timeout", () => {
    const loadActivityRef = { current: null as unknown };
    const { input } = setup({ elementOwnsSourceRef: { current: true }, loadActivityRef: loadActivityRef as never, firstFrameLoggedRef: { current: true } });
    expect(input.setPlaybackError).toHaveBeenCalledWith(null);
    expect(input.setBuffering).toHaveBeenCalledWith(true);
    expect(input.armPlaybackTimeout).toHaveBeenCalledWith("startup");
    expect(input.elementOwnsSourceRef.current).toBe(false);
    expect(input.firstFrameLoggedRef.current).toBe(false);
    expect(input.playbackStartedAtRef.current).toBeGreaterThan(0);
    expect(loadActivityRef.current).toBeTruthy();
  });

  it("opens a trace for the load and shares its id with the element's event log", () => {
    const { input } = setup();
    expect(input.playbackTraceRef.current?.id).toMatch(/^p[0-9a-z]+$/);
    input.playbackTraceRef.current!.write("video.waiting");
    input.playbackTraceRef.current!.write("selected something");
    const calls = vi.mocked(log.info).mock.calls;
    expect(calls.some(([scope, text]) => scope === "player:video" && String(text).includes("video.waiting"))).toBe(true);
    expect(calls.some(([scope, text]) => scope === "player:load" && /^\[p[0-9a-z]+ \+\d+ms\] selected DIRECT_HLS/.test(String(text)))).toBe(true);
  });

  it("each load gets its own trace id", () => {
    const a = setup();
    const b = setup();
    expect(a.input.playbackTraceRef.current!.id).not.toBe(b.input.playbackTraceRef.current!.id);
  });

  it("registers the link's headers for its address, `//host` made https", async () => {
    setup({ link: link({ url: "//cdn.example/a.m3u8" }) });
    await flush();
    expect(player.registerHeaders).toHaveBeenCalledWith("https://cdn.example/a.m3u8", { Referer: "https://site.example" });
  });

  it("registers every subtitle origin in the session, and its own headers in a session of their own", async () => {
    setup({
      link: link({
        subtitles: [
          { url: "https://subs.example/a.vtt", label: "en" },
          { url: "//subs.example/b.vtt", label: "ru", headers: { Referer: "x" } },
          { url: "https://subs.example/c.vtt", label: "de", headers: {} },
        ],
      } as Partial<PlayerLink>),
    });
    await flush();
    expect(player.registerHeaders).toHaveBeenCalledWith("https://subs.example/b.vtt", { Referer: "x" });
    expect(player.registerHeaderOrigin).toHaveBeenCalledWith("s1", "https://subs.example/a.vtt");
    expect(player.registerHeaderOrigin).toHaveBeenCalledWith("s1", "https://subs.example/c.vtt");
    expect(player.registerHeaderOrigin).toHaveBeenCalledTimes(2);
  });

  it("registers a separate audio playlist's origin, only for HLS and only when it is a web address", async () => {
    setup({ link: link({ audioUrl: "//audio.example/a.m3u8" } as Partial<PlayerLink>) });
    await flush();
    expect(player.registerHeaderOrigin).toHaveBeenCalledWith("s1", "https://audio.example/a.m3u8");
    player.registerHeaderOrigin.mockClear();
    setup({ link: link({ audioUrl: "hibiki-download://a" } as Partial<PlayerLink>) });
    await flush();
    expect(player.registerHeaderOrigin).not.toHaveBeenCalled();
    setup({ link: link({ type: "DIRECT_MP4", audioUrl: "https://audio.example/a.m3u8" } as Partial<PlayerLink>) });
    await flush();
    expect(player.registerHeaderOrigin).not.toHaveBeenCalled();
  });
});

describe("handing the stream to an engine", () => {
  it("HLS goes to the hls source, with everything it needs", async () => {
    const { input, video } = setup();
    await flush();
    expect(sources.hls).toHaveBeenCalledTimes(1);
    expect(sources.dash).not.toHaveBeenCalled();
    const ctx = sources.hls.mock.calls[0][0];
    expect(ctx).toMatchObject({ video, link: input.link, streamUrl: "https://cdn.example/a.m3u8", sessionId: "s1", audioUrl: null });
    expect(ctx.traceId).toBe(input.playbackTraceRef.current!.id);
    expect(ctx.loadActivity).toBe(input.loadActivityRef.current);
    expect(ctx.hlsInstanceRef).toBe(input.hlsInstanceRef);
    expect(ctx.setHlsAudio).toBe(input.setHlsAudio);
    expect(ctx.elementOwnsSourceRef).toBe(input.elementOwnsSourceRef);
    expect(ctx.isCancelled()).toBe(false);
  });

  it("a separate audio playlist is passed along only for HLS", async () => {
    setup({ link: link({ audioUrl: "//audio.example/a.m3u8" } as Partial<PlayerLink>) });
    await flush();
    expect(sources.hls.mock.calls[0][0].audioUrl).toBe("https://audio.example/a.m3u8");
  });

  it("DASH goes to the dash source", async () => {
    setup({ link: link({ type: "DIRECT_DASH", url: "https://cdn.example/a.mpd" }) });
    await flush();
    expect(sources.dash).toHaveBeenCalledTimes(1);
    expect(sources.hls).not.toHaveBeenCalled();
    expect(sources.dash.mock.calls[0][0]).toMatchObject({ streamUrl: "https://cdn.example/a.mpd", sessionId: "s1" });
  });

  it("anything else is played by the element itself", async () => {
    const { input, video } = setup({ link: link({ type: "DIRECT_MP4", url: "https://cdn.example/a.mp4" }) });
    await flush();
    expect(sources.hls).not.toHaveBeenCalled();
    expect(sources.dash).not.toHaveBeenCalled();
    expect(video.src).toBe("https://cdn.example/a.mp4");
    expect(input.elementOwnsSourceRef.current).toBe(true);
  });

  it("with a stream proxy the element's address goes through it", async () => {
    player.streamUrl = (session, url) => `proxy://${session}/${encodeURIComponent(url)}`;
    const { video } = setup({ link: link({ type: "DIRECT_MP4", url: "https://cdn.example/a.mp4" }) });
    await flush();
    expect(video.src).toBe(`proxy://s1/${encodeURIComponent("https://cdn.example/a.mp4")}`);
  });

  it("a source that fails to start is shown as a setup failure", async () => {
    sources.hls.mockRejectedValueOnce(new Error("engine blew up"));
    const { input } = setup();
    await flush();
    expect(input.setPlaybackError).toHaveBeenLastCalledWith("engine blew up");
    expect(log.error).toHaveBeenCalledWith("player:load", expect.stringContaining("playback setup failed"), expect.any(Error));
  });

  it("a rejection that is not an Error gets a generic message", async () => {
    player.registerHeaders.mockRejectedValueOnce("nope");
    const { input } = setup();
    await flush();
    expect(input.setPlaybackError).toHaveBeenLastCalledWith("playback setup failed");
  });
});

describe("a stream torn down while it is still being set up", () => {
  it("its header session is released and no engine starts", async () => {
    let resolve!: (id: string) => void;
    player.registerHeaders.mockImplementationOnce(() => new Promise<string>((r) => { resolve = r; }));
    const { unmount } = setup();
    unmount();
    resolve("late");
    await flush();
    expect(player.unregisterHeaders).toHaveBeenCalledWith("late");
    expect(sources.hls).not.toHaveBeenCalled();
  });

  it("stops after the subtitle step and releases what was registered", async () => {
    let finish!: () => void;
    player.registerHeaderOrigin.mockImplementationOnce(() => new Promise<void>((r) => { finish = r; }));
    const { unmount } = setup({ link: link({ subtitles: [{ url: "https://subs.example/a.vtt", label: "en" }] } as Partial<PlayerLink>) });
    await flush();
    unmount();
    finish();
    await flush();
    expect(sources.hls).not.toHaveBeenCalled();
    expect(player.unregisterHeaders).toHaveBeenCalledWith("s1");
  });

  it("an error from the abandoned setup is not shown for the stream that replaced it", async () => {
    let reject!: (e: Error) => void;
    player.registerHeaders.mockImplementationOnce(() => new Promise<string>((_, r) => { reject = r; }));
    const { input, unmount } = setup();
    unmount();
    vi.mocked(input.setPlaybackError).mockClear();
    reject(new Error("late failure"));
    await flush();
    expect(input.setPlaybackError).not.toHaveBeenCalled();
    expect(log.error).not.toHaveBeenCalled();
  });

  it("an engine that learns of the teardown through isCancelled", async () => {
    const { unmount } = setup();
    await flush();
    const ctx = sources.hls.mock.calls[0][0];
    unmount();
    expect(ctx.isCancelled()).toBe(true);
  });
});

describe("teardown", () => {
  it("stops the engine's timers, then destroys it, and releases every header session", async () => {
    const order: string[] = [];
    sources.hls.mockImplementationOnce(async (ctx) => {
      ctx.register({ stopTimers: () => order.push("timers"), destroy: () => order.push("destroy") });
    });
    const { unmount } = setup({
      link: link({ subtitles: [{ url: "https://subs.example/b.vtt", label: "ru", headers: { Referer: "x" } }] } as Partial<PlayerLink>),
    });
    await flush();
    unmount();
    expect(order).toEqual(["timers", "destroy"]);
    expect(player.unregisterHeaders).toHaveBeenCalledWith("s1");
    expect(player.unregisterHeaders).toHaveBeenCalledWith("s2");
  });

  it("clears the load timeout and the trace, unless a newer load took the trace over", async () => {
    vi.useFakeTimers();
    try {
      const clear = vi.spyOn(globalThis, "clearTimeout");
      const timeoutRef = { current: 7 as number | null };
      const first = setup({ playbackTimeoutRef: timeoutRef });
      first.unmount();
      expect(clear).toHaveBeenCalledWith(7);
      expect(timeoutRef.current).toBeNull();
      expect(first.input.playbackTraceRef.current).toBeNull();

      const traceRef = { current: null as { id: string; write: () => void } | null };
      const second = setup({ playbackTraceRef: traceRef as never });
      traceRef.current = { id: "newer", write: vi.fn() };
      second.unmount();
      expect(traceRef.current?.id).toBe("newer");
    } finally {
      vi.useRealTimers();
    }
  });

  it("a teardown before any engine registered is harmless", () => {
    const { unmount } = setup();
    expect(() => unmount()).not.toThrow();
  });

  it("says in the log which stage it was torn down in", () => {
    const first = setup({ firstFrameLoggedRef: { current: false } });
    first.input.firstFrameLoggedRef.current = true;
    first.unmount();
    expect(vi.mocked(log.info).mock.calls.some(([scope, text]) => scope === "player:load" && String(text).includes("teardown; stage=playing"))).toBe(true);
  });
});

describe("when it restarts", () => {
  it("for another link, the retry button, and a new timeout arming function", async () => {
    const { input, rerender } = setup();
    await flush();
    expect(sources.hls).toHaveBeenCalledTimes(1);

    rerender({ ...input, link: link({ url: "https://cdn.example/b.m3u8" }) });
    await flush();
    expect(sources.hls).toHaveBeenCalledTimes(2);
    expect(handles[0].destroy).toHaveBeenCalledTimes(1);

    rerender({ ...input, link: input.link!, playbackRetryKey: 1 });
    await flush();
    expect(sources.hls).toHaveBeenCalledTimes(3);

    rerender({ ...input, link: input.link!, playbackRetryKey: 1, armPlaybackTimeout: vi.fn() });
    await flush();
    expect(sources.hls).toHaveBeenCalledTimes(4);
  });

  it("not for anything else (state setters, error reporting)", async () => {
    const { input, rerender } = setup();
    await flush();
    rerender({ ...input, setBuffering: vi.fn(), setPlaybackError: vi.fn(), reportPlaybackFailure: vi.fn(() => true), setHlsAudio: vi.fn() });
    await flush();
    expect(sources.hls).toHaveBeenCalledTimes(1);
    expect(handles[0].destroy).not.toHaveBeenCalled();
  });

  it("a new load of the same stream is a new session", async () => {
    const { input, rerender } = setup();
    await flush();
    rerender({ ...input, playbackRetryKey: 1 });
    await flush();
    expect(player.registerHeaders).toHaveBeenCalledTimes(2);
    expect(sources.hls.mock.calls[1][0].sessionId).toBe("s2");
    expect(player.unregisterHeaders).toHaveBeenCalledWith("s1");
  });
});

describe("letting go of a file the element plays itself", () => {
  const mp4 = (name: string) => link({ type: "DIRECT_MP4", url: `https://cdn.example/${name}.mp4` });

  it("empties the element when the player goes away, so its connection closes", async () => {
    const { video, unmount } = setup({ link: mp4("a") });
    await flush();
    expect(video.src).toBe("https://cdn.example/a.mp4");
    unmount();
    expect(video.src).toBe("");
    expect(video.load).toHaveBeenCalledTimes(1);
  });

  it("not on a switch of stream, which replaces the source itself", async () => {
    const { input, video, rerender } = setup({ link: mp4("a") });
    await flush();
    rerender({ ...input, link: mp4("b") });
    expect(video.src).toBe("https://cdn.example/a.mp4");
    await flush();
    expect(video.src).toBe("https://cdn.example/b.mp4");
    expect(video.load).not.toHaveBeenCalled();
  });

  it("not when an engine has already detached itself", async () => {
    const { video, unmount } = setup();
    await flush();
    unmount();
    expect(video.load).not.toHaveBeenCalled();
  });
});
