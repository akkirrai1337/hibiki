// @vitest-environment jsdom
// Pins what the player does for each event of its <video> element, as it did inside VideoPlayer:
// the state it feeds, the log timeline, the source switch once a replacement stream can play, the
// error path, the end of an episode, and exactly when the listeners are re-attached.
import { act, cleanup, renderHook } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { PlayerLink } from "@shared/types";
import { useVideoEvents, type VideoEventsInput } from "./useVideoEvents";

vi.mock("@/lib/log", () => ({ log: { debug: vi.fn(), info: vi.fn(), warn: vi.fn(), error: vi.fn() } }));
const health = vi.hoisted(() => ({ stop: vi.fn(), start: vi.fn() }));
vi.mock("../playbackHealth", () => ({ startPlaybackHealthMonitor: (...args: unknown[]) => { health.start(...args); return health.stop; } }));
const sleep = vi.hoisted(() => ({ takesEpisodeEnd: vi.fn(() => false) }));
vi.mock("../sleepTimer", () => ({ sleepTimerTakesEpisodeEnd: () => sleep.takesEpisodeEnd(), useSleepTimerStore: { getState: () => ({ endsAt: null }) } }));
const net = vi.hoisted(() => ({ cellular: false, wifiOnly: false }));
vi.mock("@/lib/connectionQuality", () => ({ isCellular: () => net.cellular }));
vi.mock("@/stores/networkPrefsStore", () => ({ useNetworkPrefsStore: { getState: () => ({ wifiOnlyAutoplay: net.wifiOnly }) } }));
import { log } from "@/lib/log";

class FakeVideo extends EventTarget {
  currentTime = 0;
  duration = 1400;
  volume = 0.5;
  muted = false;
  paused = false;
  ended = false;
  seeking = false;
  playbackRate = 1;
  readyState = 4;
  networkState = 2;
  currentSrc = "";
  error: { code: number; message: string } | null = null;
  ranges: [number, number][] = [];
  get buffered() {
    const ranges = this.ranges;
    return { length: ranges.length, start: (i: number) => ranges[i][0], end: (i: number) => ranges[i][1] };
  }
  play = vi.fn(() => Promise.resolve());
  pause = vi.fn(() => { this.paused = true; });
  listenerCount = 0;
  override addEventListener(type: string, fn: EventListenerOrEventListenerObject, opts?: boolean | AddEventListenerOptions) {
    this.listenerCount += 1;
    super.addEventListener(type, fn, opts);
  }
  override removeEventListener(type: string, fn: EventListenerOrEventListenerObject, opts?: boolean | EventListenerOptions) {
    this.listenerCount -= 1;
    super.removeEventListener(type, fn, opts);
  }
  fire(type: string) { this.dispatchEvent(new Event(type)); }
}

const link = { url: "https://cdn.example/a.m3u8" } as unknown as PlayerLink;

function makeInput(video: FakeVideo, overrides: Partial<VideoEventsInput> = {}) {
  const trace = { id: "p1", write: vi.fn(), snapshot: undefined as (() => unknown) | undefined };
  const input: VideoEventsInput = {
    videoRef: { current: video as unknown as HTMLVideoElement },
    link,
    startPositionMs: undefined,
    playbackSpeed: 1,
    autoPlayNextEpisode: true,
    onProgress: vi.fn(),
    onPlayStateChange: vi.fn(),
    onNextEpisode: vi.fn(),
    reportPlaybackFailure: vi.fn(() => false),
    armPlaybackTimeout: vi.fn(),
    checkActiveSegment: vi.fn(),
    setStoredVolume: vi.fn(),
    setDuration: vi.fn(),
    setCurrentTime: vi.fn(),
    setBuffered: vi.fn(),
    setPlaying: vi.fn(),
    setBuffering: vi.fn(),
    setPlaybackError: vi.fn(),
    setSwitchingSource: vi.fn(),
    setVolume: vi.fn(),
    setMuted: vi.fn(),
    playbackStartedAtRef: { current: 0 },
    firstFrameLoggedRef: { current: false },
    playbackTraceRef: { current: trace },
    playbackTimeoutRef: { current: null },
    pendingSourceSwitchRef: { current: null },
    retryPositionMsRef: { current: null },
    frozenDisplayRef: { current: null },
    loadActivityRef: { current: null },
    elementOwnsSourceRef: { current: false },
    ...overrides,
  };
  return { input, trace };
}

function setup(overrides: Partial<VideoEventsInput> = {}, video = new FakeVideo()) {
  const { input, trace } = makeInput(video, overrides);
  const hook = renderHook((props: VideoEventsInput) => useVideoEvents(props), { initialProps: input });
  const traced = () => trace.write.mock.calls.map(([message]) => message as string);
  return { video, input, trace, traced, ...hook };
}

beforeEach(() => {
  sleep.takesEpisodeEnd.mockReset().mockReturnValue(false);
  net.cellular = false;
  net.wifiOnly = false;
  health.start.mockClear();
  health.stop.mockClear();
  for (const fn of [log.info, log.warn, log.error]) vi.mocked(fn).mockClear();
});

it.each([false, true])("waits for the next episode unless the viewer seeks after the end (seek=%s)", (seek) => {
  const needNext = vi.fn();
  const next = vi.fn();
  const { video, input, rerender, result } = setup({ onNextEpisode: undefined, onNeedNextEpisode: needNext });
  video.ended = true;
  act(() => video.fire("ended"));
  expect(needNext).toHaveBeenCalledOnce();
  expect(result.current).toBe(true);
  if (seek) act(() => video.fire("seeking"));
  rerender({ ...input, onNextEpisode: next });
  expect(next).toHaveBeenCalledTimes(seek ? 0 : 1);
  expect(result.current).toBe(false);
});
afterEach(() => {
  // No `globals` in this project: testing-library does not unmount between tests by itself.
  cleanup();
  vi.restoreAllMocks();
  Reflect.deleteProperty(navigator, "mediaSession");
});

describe("loadedmetadata", () => {
  it("reports the length, applies the playback speed and logs the time it took", () => {
    const { video, input, trace } = setup({ playbackSpeed: 1.5, playbackStartedAtRef: { current: Date.now() - 250 } });
    video.fire("loadedmetadata");
    expect(input.setDuration).toHaveBeenCalledWith(1400);
    expect(video.playbackRate).toBe(1.5);
    const [message, state] = trace.write.mock.calls.find(([m]) => m === "video.loadedmetadata")!;
    expect(message).toBe("video.loadedmetadata");
    expect((state as { elapsedMs: number }).elapsedMs).toBeGreaterThanOrEqual(250);
  });

  it("resumes from the saved position, never past the last second", () => {
    const { video } = setup({ startPositionMs: 120_000 });
    video.fire("loadedmetadata");
    expect(video.currentTime).toBe(120);
    const late = setup({ startPositionMs: 1_399_500 });
    late.video.fire("loadedmetadata");
    expect(late.video.currentTime).toBe(1399);
  });

  it("does not seek for a fresh episode, or when the length is not known yet", () => {
    const a = setup({ startPositionMs: 0 });
    a.video.fire("loadedmetadata");
    expect(a.video.currentTime).toBe(0);
    const b = setup({ startPositionMs: 60_000 }, Object.assign(new FakeVideo(), { duration: NaN }));
    b.video.fire("loadedmetadata");
    expect(b.video.currentTime).toBe(0);
  });

  it("carries the old stream's position over a source switch, and stays paused if it was", () => {
    const { video } = setup({ pendingSourceSwitchRef: { current: { from: "https://old", position: 300, resume: false } } });
    video.fire("loadedmetadata");
    expect(video.currentTime).toBe(300);
    expect(video.pause).toHaveBeenCalled();
  });

  it("a switch that was playing is not paused", () => {
    const { video } = setup({ pendingSourceSwitchRef: { current: { from: "https://old", position: 300, resume: true } } });
    video.fire("loadedmetadata");
    expect(video.currentTime).toBe(300);
    expect(video.pause).not.toHaveBeenCalled();
  });

  it("a retry goes back to where the stream failed, once", () => {
    const retry = { current: 45_000 as number | null };
    const { video } = setup({ retryPositionMsRef: retry, startPositionMs: 10_000 });
    video.fire("loadedmetadata");
    expect(video.currentTime).toBe(45);
    expect(retry.current).toBeNull();
  });
});

describe("timeupdate", () => {
  it("feeds the clock, the progress callback (in ms) and the segment check", () => {
    const { video, input } = setup();
    video.currentTime = 12.5;
    video.fire("timeupdate");
    expect(input.setCurrentTime).toHaveBeenCalledWith(12.5);
    expect(input.onProgress).toHaveBeenCalledWith(12_500, 1_400_000, true);
    expect(input.checkActiveSegment).toHaveBeenCalledWith(12_500);
  });

  it("does not report progress while the length is unknown", () => {
    const { video, input } = setup({}, Object.assign(new FakeVideo(), { duration: NaN }));
    video.fire("timeupdate");
    expect(input.onProgress).not.toHaveBeenCalled();
    expect(input.setCurrentTime).toHaveBeenCalled();
  });

  it("logs a timeupdate line at most every five seconds", () => {
    let now = 10_000;
    vi.spyOn(performance, "now").mockImplementation(() => now);
    const { video, traced } = setup();
    video.fire("timeupdate");
    now += 4_000;
    video.fire("timeupdate");
    now += 1_001;
    video.fire("timeupdate");
    expect(traced().filter((m) => m === "video.timeupdate")).toHaveLength(2);
  });
});

describe("play, pause, waiting, canplay, playing", () => {
  it("play and pause flip the state, tell the parent and the OS media session", () => {
    Object.defineProperty(navigator, "mediaSession", { configurable: true, value: { playbackState: "none" } });
    const { video, input, traced } = setup({ playbackStartedAtRef: { current: Date.now() } });
    video.fire("play");
    expect(input.setPlaying).toHaveBeenLastCalledWith(true);
    expect(input.onPlayStateChange).toHaveBeenLastCalledWith(true);
    expect(navigator.mediaSession.playbackState).toBe("playing");
    video.fire("pause");
    expect(input.setPlaying).toHaveBeenLastCalledWith(false);
    expect(input.onPlayStateChange).toHaveBeenLastCalledWith(false);
    expect(navigator.mediaSession.playbackState).toBe("paused");
    expect(traced()).toEqual(expect.arrayContaining(["video.play (playback requested)", "video.pause"]));
  });

  it("waiting shows the spinner and arms the buffering timeout", () => {
    const { video, input, traced } = setup();
    video.fire("waiting");
    expect(input.setBuffering).toHaveBeenLastCalledWith(true);
    expect(input.armPlaybackTimeout).toHaveBeenCalledWith("buffering");
    expect(traced()).toContain("video.waiting");
  });

  it("canplay clears the timeout, the error and the spinner", () => {
    const timeout = vi.spyOn(globalThis, "clearTimeout");
    const timeoutRef = { current: 42 as number | null };
    const { video, input } = setup({ playbackTimeoutRef: timeoutRef });
    video.fire("canplay");
    expect(timeout).toHaveBeenCalledWith(42);
    expect(timeoutRef.current).toBeNull();
    expect(input.setPlaybackError).toHaveBeenLastCalledWith(null);
    expect(input.setBuffering).toHaveBeenLastCalledWith(false);
  });

  it("the first playing is logged with its time, later ones with how long they waited", () => {
    let now = 5_000;
    vi.spyOn(performance, "now").mockImplementation(() => now);
    const { video, input, trace } = setup({ playbackStartedAtRef: { current: Date.now() - 800 } });
    video.fire("waiting");
    now += 1_234;
    video.fire("playing");
    expect(input.firstFrameLoggedRef.current).toBe(true);
    const first = trace.write.mock.calls.find(([m]) => m === "video.first playing")!;
    expect((first[1] as { waitedMs: number }).waitedMs).toBe(1234);
    expect(input.setBuffering).toHaveBeenLastCalledWith(false);
    video.fire("playing");
    const later = trace.write.mock.calls.filter(([m]) => m === "video.playing");
    expect(later).toHaveLength(1);
    expect((later[0][1] as { waitedMs: number | null }).waitedMs).toBeNull();
  });

  it("waiting counts from the first waiting event, not the latest one", () => {
    let now = 1_000;
    vi.spyOn(performance, "now").mockImplementation(() => now);
    const { video, trace } = setup({ playbackStartedAtRef: { current: Date.now() - 800 } });
    video.fire("waiting");
    now += 500;
    video.fire("waiting");
    now += 500;
    video.fire("playing");
    const first = trace.write.mock.calls.find(([m]) => m === "video.first playing")!;
    expect((first[1] as { waitedMs: number }).waitedMs).toBe(1000);
  });

  it("playing never counts as the first frame before the load has started", () => {
    const { video, input, traced } = setup();
    video.fire("playing");
    expect(input.firstFrameLoggedRef.current).toBe(false);
    expect(traced()).toContain("video.playing");
  });
});

describe("a replacement stream becoming playable (source switch)", () => {
  const pending = (resume: boolean, from: string | null = "https://old") => ({ current: { from, position: 10, resume } as { from: string | null; position: number; resume: boolean } | null });

  it("one that was playing is started again, and the state follows the element", async () => {
    const pendingRef = pending(true);
    const frozen = { current: { time: 1, duration: 2 } as { time: number; duration: number } | null };
    const { video, input } = setup({ pendingSourceSwitchRef: pendingRef, frozenDisplayRef: frozen });
    video.fire("canplay");
    expect(video.play).toHaveBeenCalled();
    await vi.waitFor(() => expect(input.setPlaying).toHaveBeenCalledWith(true));
    expect(pendingRef.current).toBeNull();
    expect(frozen.current).toBeNull();
    expect(input.setSwitchingSource).toHaveBeenCalledWith(false);
  });

  it("a play() that is refused is logged and the state still follows the element", async () => {
    const { video, input } = setup({ pendingSourceSwitchRef: pending(true) });
    video.paused = true;
    video.play.mockImplementationOnce(() => Promise.reject(new DOMException("blocked", "NotAllowedError")));
    video.fire("canplay");
    await vi.waitFor(() => expect(input.setPlaying).toHaveBeenCalledWith(false));
    expect(log.warn).toHaveBeenCalledWith("player:video", expect.stringContaining("video.play() rejected from source switch: NotAllowedError"));
  });

  it("one that was paused stays paused", () => {
    const pendingRef = pending(false);
    const { video, input } = setup({ pendingSourceSwitchRef: pendingRef });
    video.fire("canplay");
    expect(video.pause).toHaveBeenCalled();
    expect(video.play).not.toHaveBeenCalled();
    expect(input.setPlaying).toHaveBeenLastCalledWith(false);
    expect(pendingRef.current).toBeNull();
  });

  it("a switch whose stream is the one already playing is left pending", () => {
    const pendingRef = pending(true, link.url);
    const { video, input } = setup({ pendingSourceSwitchRef: pendingRef });
    video.fire("canplay");
    expect(pendingRef.current).not.toBeNull();
    expect(input.setSwitchingSource).not.toHaveBeenCalled();
    expect(video.play).not.toHaveBeenCalled();
  });

  it("is also finished by the first playing frame", () => {
    const pendingRef = pending(false);
    const { video } = setup({ pendingSourceSwitchRef: pendingRef });
    video.fire("playing");
    expect(pendingRef.current).toBeNull();
  });
});

describe("progress (download)", () => {
  it("marks the download as alive and reports how far it is buffered", () => {
    const mark = vi.fn();
    const { video, input } = setup({ loadActivityRef: { current: { mark } as never } });
    video.ranges = [[0, 3], [10, 42.5]];
    video.fire("progress");
    expect(mark).toHaveBeenCalledTimes(1);
    expect(input.setBuffered).toHaveBeenCalledWith(42.5);
  });

  it("logs the buffer only when it grew by two seconds", () => {
    const { video, traced } = setup();
    video.ranges = [[0, 3]];
    video.fire("progress");
    video.ranges = [[0, 4]];
    video.fire("progress");
    video.ranges = [[0, 5.5]];
    video.fire("progress");
    expect(traced().filter((m) => m === "video.progress")).toHaveLength(2);
  });

  it("with nothing buffered there is nothing to report", () => {
    const { video, input } = setup();
    video.fire("progress");
    expect(input.setBuffered).not.toHaveBeenCalled();
  });
});

describe("volumechange", () => {
  it("mirrors the element into the state and into the saved preference", () => {
    const { video, input } = setup();
    video.volume = 0.3;
    video.muted = true;
    video.fire("volumechange");
    expect(input.setVolume).toHaveBeenCalledWith(0.3);
    expect(input.setMuted).toHaveBeenCalledWith(true);
    expect(input.setStoredVolume).toHaveBeenCalledWith(0.3, true);
  });
});

describe("errors of the element", () => {
  it("are only acted on when the element itself owns the stream (not hls.js / dash.js)", () => {
    const { video, input, traced } = setup({ elementOwnsSourceRef: { current: false } });
    video.error = { code: 4, message: "boom" };
    video.fire("error");
    expect(traced()).toContain("video.error");
    expect(input.reportPlaybackFailure).not.toHaveBeenCalled();
    expect(input.setPlaybackError).not.toHaveBeenCalled();
    expect(log.error).not.toHaveBeenCalled();
  });

  it("an owned stream's error is logged and handed to the fallback logic", () => {
    const reportPlaybackFailure = vi.fn(() => true);
    const { video, input } = setup({ elementOwnsSourceRef: { current: true }, reportPlaybackFailure });
    video.error = { code: 4, message: "format not supported" };
    video.fire("error");
    expect(log.error).toHaveBeenCalledWith("player:video", "<video> element error:", "code 4", "format not supported");
    expect(reportPlaybackFailure).toHaveBeenCalledWith(link, "format not supported");
    expect(input.setPlaybackError).not.toHaveBeenCalled();
  });

  it("when nothing can take over, the error is shown", () => {
    const { video, input } = setup({ elementOwnsSourceRef: { current: true } });
    video.error = null;
    video.fire("error");
    expect(input.setPlaybackError).toHaveBeenCalledWith("playback failed");
    expect(log.error).toHaveBeenCalledWith("player:video", "<video> element error:", "code undefined", "");
  });

  it("without a link there is nothing to report against", () => {
    const { video, input } = setup({ link: undefined, elementOwnsSourceRef: { current: true } });
    video.fire("error");
    expect(input.reportPlaybackFailure).not.toHaveBeenCalled();
    expect(input.setPlaybackError).not.toHaveBeenCalled();
  });
});

describe("the end of an episode", () => {
  it("goes on to the next one when autoplay is on", () => {
    const { video, input } = setup();
    video.fire("ended");
    expect(input.onNextEpisode).toHaveBeenCalledTimes(1);
  });

  it("stays when autoplay is off", () => {
    const { video, input } = setup({ autoPlayNextEpisode: false });
    video.fire("ended");
    expect(input.onNextEpisode).not.toHaveBeenCalled();
  });

  it("stops where a sleep timer set to the end of the episode says so", () => {
    sleep.takesEpisodeEnd.mockReturnValue(true);
    const { video, input } = setup();
    video.fire("ended");
    expect(input.onNextEpisode).not.toHaveBeenCalled();
    expect(log.info).toHaveBeenCalledWith("player:video", "episode ended; sleep timer stops here");
  });

  it("on mobile data with autoplay-only-on-Wi-Fi it stops, on Wi-Fi it goes on", () => {
    net.wifiOnly = true;
    net.cellular = true;
    const a = setup();
    a.video.fire("ended");
    expect(a.input.onNextEpisode).not.toHaveBeenCalled();
    net.cellular = false;
    const b = setup();
    b.video.fire("ended");
    expect(b.input.onNextEpisode).toHaveBeenCalledTimes(1);
  });

  it("mobile data does not matter without the Wi-Fi-only setting", () => {
    net.cellular = true;
    const { video, input } = setup();
    video.fire("ended");
    expect(input.onNextEpisode).toHaveBeenCalledTimes(1);
  });

  it("logs that it is moving on", () => {
    const { video } = setup();
    video.fire("ended");
    expect(log.info).toHaveBeenCalledWith("player:video", "episode ended; playing the next one");
  });
});

describe("the diagnostic timeline", () => {
  it("logs the passive events of the element with its state", () => {
    const { video, trace } = setup();
    for (const type of ["loadstart", "loadeddata", "canplaythrough", "stalled", "suspend", "emptied", "seeking", "seeked", "abort"]) video.fire(type);
    const names = trace.write.mock.calls.map(([m]) => m);
    for (const type of ["loadstart", "loadeddata", "canplaythrough", "stalled", "suspend", "emptied", "seeking", "seeked", "abort"]) expect(names).toContain(`video.${type}`);
  });

  it("describes the element: ready and network state, position, buffered ranges", () => {
    const { video, trace } = setup();
    video.readyState = 3;
    video.networkState = 2;
    video.currentTime = 7.126;
    video.ranges = [[0, 12.345]];
    video.fire("stalled");
    const state = trace.write.mock.calls.find(([m]) => m === "video.stalled")![1] as Record<string, unknown>;
    expect(state).toMatchObject({ readyState: "3(HAVE_FUTURE_DATA)", networkState: "2(NETWORK_LOADING)", currentTime: 7.13, duration: 1400, paused: false, buffered: ["0.00-12.35"], error: null });
  });

  it("is silent when nobody is tracing the load", () => {
    const { video, input } = setup({ playbackTraceRef: { current: null } });
    expect(() => video.fire("stalled")).not.toThrow();
    expect(input.playbackTraceRef.current).toBeNull();
  });

  it("hands the trace a snapshot of the element for as long as the listeners live, then takes it back", () => {
    const { trace, unmount } = setup();
    expect(trace.snapshot).toBeTypeOf("function");
    expect((trace.snapshot!() as { paused: boolean }).paused).toBe(false);
    unmount();
    expect(trace.snapshot).toBeUndefined();
  });
});

describe("the health monitor", () => {
  it("runs on the element and writes to player:health with the trace id", () => {
    const { video } = setup();
    expect(health.start).toHaveBeenCalledTimes(1);
    expect(health.start.mock.calls[0][0]).toBe(video);
    const write = health.start.mock.calls[0][1] as (level: "info" | "warn", message: string) => void;
    write("warn", "main thread blocked ~400ms at 1:02");
    expect(log.warn).toHaveBeenCalledWith("player:health", "[p1] main thread blocked ~400ms at 1:02");
  });

  it("writes without the id when no load is traced, and stops with the player", () => {
    const { unmount } = setup({ playbackTraceRef: { current: null } });
    const write = health.start.mock.calls[0][1] as (level: "info" | "warn", message: string) => void;
    write("info", "playing at 0:30");
    expect(log.info).toHaveBeenCalledWith("player:health", "playing at 0:30");
    unmount();
    expect(health.stop).toHaveBeenCalledTimes(1);
  });
});

describe("listeners", () => {
  it("does nothing without a video element", () => {
    const { input } = setup({ videoRef: { current: null } });
    expect(health.start).not.toHaveBeenCalled();
    expect(input.setPlaying).not.toHaveBeenCalled();
  });

  it("are all taken off when the player goes away", () => {
    const { video, input, unmount } = setup();
    expect(video.listenerCount).toBeGreaterThan(10);
    unmount();
    expect(video.listenerCount).toBe(0);
    video.fire("play");
    video.fire("timeupdate");
    expect(input.setPlaying).not.toHaveBeenCalled();
    expect(input.setCurrentTime).not.toHaveBeenCalled();
  });

  it("are re-attached when the stream or a value they close over changes", () => {
    const { video, input, rerender } = setup();
    const attached = video.listenerCount;
    rerender({ ...input, playbackSpeed: 2 });
    expect(video.listenerCount).toBe(attached);
    video.fire("loadedmetadata");
    expect(video.playbackRate).toBe(2);
    expect(health.start).toHaveBeenCalledTimes(2);
    expect(health.stop).toHaveBeenCalledTimes(1);
    rerender({ ...input, playbackSpeed: 2, link: { url: "https://cdn.example/b.m3u8" } as unknown as PlayerLink });
    expect(health.start).toHaveBeenCalledTimes(3);
    rerender({ ...input, playbackSpeed: 2, link: { url: "https://cdn.example/b.m3u8" } as unknown as PlayerLink, onProgress: vi.fn() });
    expect(health.start).toHaveBeenCalledTimes(4);
  });

  it("are kept when only something they do not list changes (the state setters, the segment check)", () => {
    const { input, rerender } = setup();
    rerender({ ...input, setBuffered: vi.fn(), setDuration: vi.fn(), checkActiveSegment: vi.fn() });
    expect(health.start).toHaveBeenCalledTimes(1);
    expect(health.stop).not.toHaveBeenCalled();
  });
});
