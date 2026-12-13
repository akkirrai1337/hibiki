// @vitest-environment jsdom
// Pins the opening/ending logic of the player as it was inside VideoPlayer: where the segments come
// from (the link's own, or AniSkip's), which one the playhead is in, the skip button's countdown,
// auto-skip, and skipping / dismissing by hand.
import { act, cleanup, renderHook, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { PlayerLink, VideoSegment } from "@shared/types";
import { useSkipSegments } from "./useSkipSegments";

vi.mock("@/lib/log", () => ({
  log: { debug: vi.fn(), info: vi.fn(), warn: vi.fn(), error: vi.fn() },
}));
import { log } from "@/lib/log";

const OPENING: VideoSegment = { type: "OPENING", startMs: 10_000, endMs: 90_000 };
const ENDING: VideoSegment = { type: "ENDING", startMs: 1_300_000, endMs: 1_390_000 };

const linkOf = (url: string, segments?: VideoSegment[]) => ({ url, segments }) as unknown as PlayerLink;

function fakeVideo(duration = 1400) {
  const listeners = new Map<string, Set<() => void>>();
  return {
    currentTime: 0,
    duration,
    addEventListener: vi.fn((type: string, fn: () => void) => { (listeners.get(type) ?? listeners.set(type, new Set()).get(type)!).add(fn); }),
    removeEventListener: vi.fn((type: string, fn: () => void) => { listeners.get(type)?.delete(fn); }),
    fire: (type: string) => listeners.get(type)?.forEach((fn) => fn()),
  };
}

interface Opts {
  link?: PlayerLink;
  video?: ReturnType<typeof fakeVideo>;
  fetchSkipTimes?: (durationMs: number) => Promise<VideoSegment[]>;
  playing?: boolean;
  buffering?: boolean;
  autoSkipSegments?: boolean;
  skipCountdownSeconds?: number;
}

function render(initial: Opts) {
  const video = initial.video ?? fakeVideo();
  const hook = renderHook(
    (o: Opts) => useSkipSegments({
      link: o.link,
      videoRef: { current: video as unknown as HTMLVideoElement },
      fetchSkipTimes: o.fetchSkipTimes,
      playing: o.playing ?? true,
      buffering: o.buffering ?? false,
      autoSkipSegments: o.autoSkipSegments ?? false,
      skipCountdownSeconds: o.skipCountdownSeconds ?? 5,
    }),
    { initialProps: initial },
  );
  return { ...hook, video };
}

beforeEach(() => {
  vi.mocked(log.info).mockClear();
});
afterEach(() => {
  // No `globals` in this project: testing-library does not unmount between tests by itself.
  cleanup();
  vi.useRealTimers();
});

describe("where the segments come from", () => {
  it("uses the link's own opening/ending and never asks AniSkip", () => {
    const fetchSkipTimes = vi.fn(async () => [ENDING]);
    const { result } = render({ link: linkOf("u1", [OPENING]), fetchSkipTimes });
    expect(result.current.segmentsRef.current).toEqual([OPENING]);
    expect(fetchSkipTimes).not.toHaveBeenCalled();
  });

  it("asks AniSkip with the episode length for a link that marks none, and uses the answer", async () => {
    const fetchSkipTimes = vi.fn(async () => [OPENING]);
    const { result } = render({ link: linkOf("u1"), fetchSkipTimes, video: fakeVideo(1400) });
    expect(fetchSkipTimes).toHaveBeenCalledWith(1_400_000);
    await waitFor(() => expect(result.current.segmentsRef.current).toEqual([OPENING]));
    expect(log.info).toHaveBeenCalledWith("player:skip", expect.stringContaining("skip times from AniSkip: OPENING 10-90s"));
  });

  it("a link with only an UNKNOWN segment still asks (it carries no opening or ending)", async () => {
    const fetchSkipTimes = vi.fn(async () => [OPENING]);
    render({ link: linkOf("u1", [{ type: "UNKNOWN", startMs: 0, endMs: 1 }]), fetchSkipTimes });
    expect(fetchSkipTimes).toHaveBeenCalledTimes(1);
  });

  it("waits for the length when it is not known yet, and asks only once", async () => {
    const fetchSkipTimes = vi.fn(async () => [OPENING]);
    const video = fakeVideo(NaN);
    render({ link: linkOf("u1"), fetchSkipTimes, video });
    expect(fetchSkipTimes).not.toHaveBeenCalled();
    video.duration = 1400;
    act(() => video.fire("durationchange"));
    act(() => video.fire("loadedmetadata"));
    act(() => video.fire("durationchange"));
    expect(fetchSkipTimes).toHaveBeenCalledTimes(1);
    expect(fetchSkipTimes).toHaveBeenCalledWith(1_400_000);
  });

  it("does not ask for a zero length", () => {
    const fetchSkipTimes = vi.fn(async () => [OPENING]);
    render({ link: linkOf("u1"), fetchSkipTimes, video: fakeVideo(0) });
    expect(fetchSkipTimes).not.toHaveBeenCalled();
  });

  it("keeps the link's segments when AniSkip knows nothing or fails", async () => {
    const empty = vi.fn(async () => []);
    const a = render({ link: linkOf("u1"), fetchSkipTimes: empty });
    await waitFor(() => expect(empty).toHaveBeenCalled());
    expect(a.result.current.segmentsRef.current).toBeUndefined();
    expect(log.info).not.toHaveBeenCalled();
    const failing = vi.fn(async () => { throw new Error("offline"); });
    const b = render({ link: linkOf("u2"), fetchSkipTimes: failing });
    await waitFor(() => expect(failing).toHaveBeenCalled());
    expect(b.result.current.segmentsRef.current).toBeUndefined();
  });

  it("does nothing without a way to ask", () => {
    const video = fakeVideo();
    render({ link: linkOf("u1"), video });
    expect(video.addEventListener).not.toHaveBeenCalled();
  });

  it("an answer for the previous episode is thrown away, and never applied to the next one", async () => {
    let resolveFirst!: (s: VideoSegment[]) => void;
    const fetchSkipTimes = vi.fn()
      .mockImplementationOnce(() => new Promise<VideoSegment[]>((resolve) => { resolveFirst = resolve; }))
      .mockImplementation(async () => []);
    const { result, rerender } = render({ link: linkOf("u1"), fetchSkipTimes });
    rerender({ link: linkOf("u2"), fetchSkipTimes });
    await waitFor(() => expect(fetchSkipTimes).toHaveBeenCalledTimes(2));
    await act(async () => { resolveFirst([OPENING]); });
    expect(result.current.segmentsRef.current).toBeUndefined();
  });

  it("an answer stays tied to its own stream url", async () => {
    const fetchSkipTimes = vi.fn(async () => [OPENING]);
    const { result, rerender } = render({ link: linkOf("u1"), fetchSkipTimes });
    await waitFor(() => expect(result.current.segmentsRef.current).toEqual([OPENING]));
    rerender({ link: linkOf("u2", undefined), fetchSkipTimes: undefined });
    expect(result.current.segmentsRef.current).toBeUndefined();
  });

  it("takes its listeners off the video once the player is gone", () => {
    const video = fakeVideo(NaN);
    const { unmount } = render({ link: linkOf("u1"), fetchSkipTimes: vi.fn(async () => []), video });
    const added = video.addEventListener.mock.calls.map(([type, fn]) => [type, fn] as const);
    expect(added.map(([type]) => type).sort()).toEqual(["durationchange", "loadedmetadata"]);
    unmount();
    for (const [type, fn] of added) expect(video.removeEventListener).toHaveBeenCalledWith(type, fn);
  });
});

describe("which segment the playhead is in", () => {
  const withSegments = (o: Opts = {}) => render({ link: linkOf("u1", [OPENING, ENDING]), ...o });

  it("finds an opening or ending, and nothing outside them", () => {
    const { result } = withSegments();
    expect(result.current.activeSegment).toBeNull();
    act(() => result.current.checkActiveSegment(50_000));
    expect(result.current.activeSegment).toEqual(OPENING);
    act(() => result.current.checkActiveSegment(200_000));
    expect(result.current.activeSegment).toBeNull();
    act(() => result.current.checkActiveSegment(1_350_000));
    expect(result.current.activeSegment).toEqual(ENDING);
  });

  it("includes the start and excludes the end", () => {
    const { result } = withSegments();
    act(() => result.current.checkActiveSegment(OPENING.startMs - 1));
    expect(result.current.activeSegment).toBeNull();
    act(() => result.current.checkActiveSegment(OPENING.startMs));
    expect(result.current.activeSegment).toEqual(OPENING);
    act(() => result.current.checkActiveSegment(OPENING.endMs - 1));
    expect(result.current.activeSegment).toEqual(OPENING);
    act(() => result.current.checkActiveSegment(OPENING.endMs));
    expect(result.current.activeSegment).toBeNull();
  });

  it("ignores segments that are neither opening nor ending", () => {
    const { result } = render({ link: linkOf("u1", [{ type: "UNKNOWN", startMs: 0, endMs: 100_000 }]) });
    act(() => result.current.checkActiveSegment(50_000));
    expect(result.current.activeSegment).toBeNull();
  });

  it("a segment starting at zero is found too", () => {
    const { result } = render({ link: linkOf("u1", [{ type: "OPENING", startMs: 0, endMs: 60_000 }]) });
    act(() => result.current.checkActiveSegment(0));
    expect(result.current.activeSegment?.type).toBe("OPENING");
  });

  it("starts the countdown from the top when a segment is entered, and does not reset it while inside", () => {
    vi.useFakeTimers();
    const { result } = withSegments({ skipCountdownSeconds: 5 });
    act(() => result.current.checkActiveSegment(50_000));
    expect(result.current.skipCountdown).toBe(5);
    act(() => { vi.advanceTimersByTime(2000); });
    expect(result.current.skipCountdown).toBe(3);
    act(() => result.current.checkActiveSegment(51_000));
    expect(result.current.skipCountdown).toBe(3);
  });

  it("goes back to the start for the next segment", () => {
    vi.useFakeTimers();
    const { result } = withSegments({ skipCountdownSeconds: 5 });
    act(() => result.current.checkActiveSegment(50_000));
    act(() => { vi.advanceTimersByTime(3000); });
    act(() => result.current.checkActiveSegment(200_000));
    act(() => result.current.checkActiveSegment(1_350_000));
    expect(result.current.skipCountdown).toBe(5);
  });

  it("forgets the active and dismissed segment when the episode changes", () => {
    const { result, rerender } = withSegments();
    act(() => result.current.checkActiveSegment(50_000));
    act(() => result.current.dismissSegmentPrompt());
    expect(result.current.activeSegment).not.toBeNull();
    expect(result.current.dismissedSegmentKey).toBe("OPENING-10000");
    rerender({ link: linkOf("u2", [OPENING, ENDING]) });
    expect(result.current.activeSegment).toBeNull();
    expect(result.current.dismissedSegmentKey).toBeNull();
  });

  it("keeps them when only the link object is rebuilt for the same episode", () => {
    const { result, rerender } = withSegments();
    act(() => result.current.checkActiveSegment(50_000));
    rerender({ link: linkOf("u1", [OPENING, ENDING]) });
    expect(result.current.activeSegment).toEqual(OPENING);
  });
});

describe("the countdown", () => {
  beforeEach(() => { vi.useFakeTimers(); });
  const start = (o: Opts = {}) => {
    const r = render({ link: linkOf("u1", [OPENING]), skipCountdownSeconds: 3, ...o });
    act(() => r.result.current.checkActiveSegment(50_000));
    return r;
  };

  it("counts down a second at a time while playing", () => {
    const { result } = start();
    act(() => { vi.advanceTimersByTime(1000); });
    expect(result.current.skipCountdown).toBe(2);
    act(() => { vi.advanceTimersByTime(1000); });
    expect(result.current.skipCountdown).toBe(1);
  });

  it("at zero without auto-skip the button just goes away, the video is left alone", () => {
    const { result, video } = start({ autoSkipSegments: false });
    act(() => { vi.advanceTimersByTime(3000); });
    expect(result.current.skipCountdown).toBe(0);
    expect(result.current.dismissedSegmentKey).toBe("OPENING-10000");
    expect(video.currentTime).toBe(0);
  });

  it("at zero with auto-skip it jumps to the end of the segment", () => {
    const { result, video } = start({ autoSkipSegments: true });
    act(() => { vi.advanceTimersByTime(3000); });
    expect(video.currentTime).toBe(OPENING.endMs / 1000);
    expect(result.current.dismissedSegmentKey).toBe("OPENING-10000");
  });

  it("holds while paused and carries on from where it was", () => {
    const { result, rerender } = start();
    act(() => { vi.advanceTimersByTime(1000); });
    rerender({ link: linkOf("u1", [OPENING]), skipCountdownSeconds: 3, playing: false });
    act(() => { vi.advanceTimersByTime(10_000); });
    expect(result.current.skipCountdown).toBe(2);
    rerender({ link: linkOf("u1", [OPENING]), skipCountdownSeconds: 3, playing: true });
    act(() => { vi.advanceTimersByTime(1000); });
    expect(result.current.skipCountdown).toBe(1);
  });

  it("holds while the stream is buffering", () => {
    const { result, rerender } = start();
    rerender({ link: linkOf("u1", [OPENING]), skipCountdownSeconds: 3, buffering: true });
    act(() => { vi.advanceTimersByTime(10_000); });
    expect(result.current.skipCountdown).toBe(3);
  });

  it("does not count (or auto-skip) for a segment that was dismissed", () => {
    const { result, video } = start({ autoSkipSegments: true });
    act(() => result.current.dismissSegmentPrompt());
    act(() => { vi.advanceTimersByTime(10_000); });
    expect(video.currentTime).toBe(0);
    expect(result.current.skipCountdown).toBe(3);
  });

  it("leaves no timer behind when the player goes away", () => {
    const { unmount } = start();
    unmount();
    expect(vi.getTimerCount()).toBe(0);
  });
});

describe("skipping by hand", () => {
  const inOpening = () => {
    const r = render({ link: linkOf("u1", [OPENING]) });
    act(() => r.result.current.checkActiveSegment(50_000));
    return r;
  };

  it("skip jumps to the end of the segment and dismisses its button", () => {
    const { result, video } = inOpening();
    act(() => result.current.skipSegmentNow());
    expect(video.currentTime).toBe(OPENING.endMs / 1000);
    expect(result.current.dismissedSegmentKey).toBe("OPENING-10000");
  });

  it("dismiss only hides the button, the video stays where it is", () => {
    const { result, video } = inOpening();
    act(() => result.current.dismissSegmentPrompt());
    expect(video.currentTime).toBe(0);
    expect(result.current.dismissedSegmentKey).toBe("OPENING-10000");
  });

  it("both do nothing outside a segment", () => {
    const { result, video } = render({ link: linkOf("u1", [OPENING]) });
    act(() => result.current.skipSegmentNow());
    act(() => result.current.dismissSegmentPrompt());
    expect(video.currentTime).toBe(0);
    expect(result.current.dismissedSegmentKey).toBeNull();
  });
});
