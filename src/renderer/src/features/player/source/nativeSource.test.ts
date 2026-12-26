// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { NativePlayerEvent } from "@shared/nativePlayer";
import type { PlayerLink } from "@shared/types";

const hoisted = vi.hoisted(() => {
  const listeners = new Set<(event: unknown) => void>();
  const native = {
    load: vi.fn(async (_options: Record<string, unknown>) => {}), stop: vi.fn(async () => {}), setPaused: vi.fn(async () => {}), seek: vi.fn(async () => {}),
    setSpeed: vi.fn(async () => {}), setVolume: vi.fn(async () => {}), setStableVolume: vi.fn(async () => {}), setBuffer: vi.fn(async () => {}),
    setAudioTrack: vi.fn(async () => {}), setView: vi.fn(async () => {}), renew: vi.fn(async () => {}), statistics: vi.fn(async () => ({})),
    onEvent: (callback: (event: unknown) => void) => { listeners.add(callback); return () => listeners.delete(callback); },
  };
  return { listeners, native, hibiki: { player: { native: native as typeof native | undefined } } };
});
vi.mock("@/lib/hibiki", () => ({ hibiki: hoisted.hibiki }));
vi.mock("@/lib/log", () => ({ log: { debug: vi.fn(), info: vi.fn(), warn: vi.fn(), error: vi.fn() } }));

const { lowersByItself, playsNatively, prepareNativeSource, resetNativeSource, startNativeSource } = await import("./nativeSource");
type Context = Parameters<typeof startNativeSource>[0];

const link = { url: "https://cdn.test/a/list.m3u8", type: "DIRECT_HLS", translation: "English" } as PlayerLink;
const { native, listeners } = hoisted;

function start(overrides: Partial<Context> = {}) {
  const video = document.createElement("video");
  let handle: { destroy(): void } | null = null;
  const ctx = {
    video, link, streamUrl: link.url, audioUrl: null, sessionId: "s", trace: vi.fn(), traceId: "p1", traceStartedAt: 0, setupStartedAt: 0,
    isCancelled: () => false, register: (given: { destroy(): void }) => { handle = given; }, reportPlaybackFailure: vi.fn(() => true), setPlaybackError: vi.fn(),
    elementOwnsSourceRef: { current: false }, loadActivity: { mark: vi.fn(), bytes: () => 0, hlsLoader: vi.fn() }, setHlsAudio: vi.fn(),
    hlsInstanceRef: { current: null }, pendingSourceSwitchRef: { current: null }, retryPositionMsRef: { current: null }, startPositionMsRef: { current: 60_000 },
    preferredAudioTrackRef: { current: null }, refreshStreamRef: { current: undefined }, hls: true, useWebPlayer: vi.fn(), ...overrides,
  } as unknown as Context;
  startNativeSource(ctx, prepareNativeSource(video, ctx));
  const load = native.load.mock.lastCall![0].load as number;
  // oxlint-disable-next-line unicorn/no-useless-spread -- a copy: a listener may add or remove others meanwhile
  const say = (event: Record<string, unknown>, of = load) => { for (const listener of [...listeners]) listener({ load: of, ...event } as unknown as NativePlayerEvent); };
  const play = () => { say({ type: "loaded", duration: 1400, audioTracks: [] }); say({ type: "restart", position: 60 }); };
  return { ctx, video, say, play, load, destroy: () => handle!.destroy() };
}

beforeEach(() => { resetNativeSource(); vi.clearAllMocks(); listeners.clear(); hoisted.hibiki.player.native = native; });
afterEach(() => { vi.useRealTimers(); });

describe("playsNatively", () => {
  it("takes HLS and files, never DASH, and nothing where there is no mpv", () => {
    expect(playsNatively(link, "off")).toBe(true);
    expect(playsNatively({ ...link, type: "DIRECT_MP4", url: "//cdn.test/a.mp4" }, "off")).toBe(true);
    expect(playsNatively({ ...link, type: "DIRECT_DASH" }, "off")).toBe(false);
    expect(playsNatively({ ...link, type: "DIRECT_MP4", url: "hibiki-download://local/a.mp4" }, "off")).toBe(true);
    hoisted.hibiki.player.native = undefined;
    expect(playsNatively(link, "off")).toBe(false);
  });
});

describe("startNativeSource", () => {
  it("starts at the saved place and lets go of it all", () => {
    const { video, load, destroy } = start();
    expect(native.load.mock.lastCall![0]).toMatchObject({ url: link.url, start: 60, paused: false, hls: true, session: "s" });
    destroy();
    expect(native.stop).toHaveBeenCalledWith({ load });
    expect(listeners.size).toBe(0);
    expect(video.paused).toBe(true);
  });

  it("goes over to the web view's player when mpv can't open the stream", () => {
    const { ctx, say } = start();
    say({ type: "error", reason: "no" });
    expect(ctx.useWebPlayer).toHaveBeenCalledOnce();
    expect(ctx.reportPlaybackFailure).not.toHaveBeenCalled();
    expect(playsNatively(link, "off")).toBe(false);
    expect(playsNatively({ ...link, url: "https://cdn.test/other.m3u8" }, "off")).toBe(true);
  });

  it("gives mpv up for good where there is none", () => {
    const { say } = start();
    say({ type: "error", reason: "no library", engine: true });
    expect(playsNatively({ ...link, url: "https://cdn.test/other.m3u8" }, "off")).toBe(false);
  });

  it("renews an expired link mid-play, once at a time", async () => {
    const fresh = { ...link, url: "https://cdn.test/b/list.m3u8" };
    const refresh = vi.fn(async () => fresh);
    const { ctx, say, play, load } = start({ refreshStreamRef: { current: refresh } } as Partial<Context>);
    play();
    say({ type: "refused", status: 403, reason: "HTTP 403", playlist: false });
    say({ type: "refused", status: 403, reason: "HTTP 403", playlist: false });
    await vi.waitFor(() => expect(native.renew).toHaveBeenCalledWith({ load, from: link.url, to: fresh.url }));
    expect(refresh).toHaveBeenCalledOnce();
    expect(ctx.reportPlaybackFailure).not.toHaveBeenCalled();
  });

  it("passes a dead stream on to the fallback", () => {
    const { ctx, say } = start();
    say({ type: "refused", status: 404, reason: "HTTP 404", playlist: true });
    expect(ctx.reportPlaybackFailure).toHaveBeenCalledWith(link, "HTTP 404");
    expect(native.stop).toHaveBeenCalled();
  });

  it("does not take a broken-off stream for a watched one", () => {
    const { ctx, video, say, play } = start();
    const ended = vi.fn();
    video.addEventListener("ended", ended);
    play();
    say({ type: "ended", position: 300 });
    expect(ended).not.toHaveBeenCalled();
    expect(ctx.reportPlaybackFailure).toHaveBeenCalledWith(link, "stream ended early");
  });

  it("plays the dub the link is for, and another from the menu", () => {
    const { ctx, say } = start();
    say({ type: "loaded", duration: 1400, audioTracks: [{ id: 1, lang: "ja", selected: true }, { id: 2, lang: "en", selected: false }] });
    expect(native.setAudioTrack).toHaveBeenCalledWith({ id: 2 });
    const state = vi.mocked(ctx.setHlsAudio).mock.calls[0][0] as { selected: number; pick(index: number): void };
    expect(state.selected).toBe(1);
    state.pick(0);
    expect(native.setAudioTrack).toHaveBeenLastCalledWith({ id: 1 });
  });

  it("goes on in a lighter rendition, from the same place, when the picture keeps stopping", () => {
    vi.useFakeTimers();
    const { ctx, video, say, play, load } = start();
    say({ type: "renditions", heights: [1080, 480, 720], height: 1080 });
    play();
    expect(lowersByItself(link.url)).toBe(true);
    vi.advanceTimersByTime(5_000);
    say({ type: "time", position: 75, buffered: 75 });
    say({ type: "buffering", value: true });
    vi.advanceTimersByTime(11_000);
    expect(native.load).toHaveBeenCalledTimes(2);
    expect(native.load.mock.lastCall![0]).toMatchObject({ load: load + 1, maxHeight: 720, start: video.currentTime });
    expect(video.currentTime).toBeCloseTo(75, 0);
    say({ type: "error", reason: "old", engine: true });
    expect(ctx.useWebPlayer).not.toHaveBeenCalled();
  });

  it("stays with the only rendition there is", () => {
    vi.useFakeTimers();
    const { say, play } = start();
    say({ type: "renditions", heights: [720], height: 720 });
    play();
    vi.advanceTimersByTime(5_000);
    say({ type: "buffering", value: true });
    vi.advanceTimersByTime(11_000);
    expect(lowersByItself(link.url)).toBe(false);
    expect(native.load).toHaveBeenCalledOnce();
  });

  it("hears nothing of another load", () => {
    const { ctx, say } = start();
    say({ type: "error", reason: "old" }, 0);
    expect(ctx.useWebPlayer).not.toHaveBeenCalled();
  });
});
