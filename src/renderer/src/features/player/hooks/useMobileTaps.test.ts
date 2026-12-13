// @vitest-environment jsdom
// Pins the phone's taps: a lone tap toggles the controls after the double-tap window, double taps on
// the sides seek 10s (accumulating, landing once), and anything else ends a streak.
import { cleanup, renderHook } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { useMobileTaps, type MobileTapsInput } from "./useMobileTaps";

function setup(overrides: Partial<MobileTapsInput> = {}, videoOverrides: Record<string, unknown> = {}) {
  const video = { currentTime: 100, duration: 1000, ...videoOverrides } as unknown as HTMLVideoElement;
  const container = { getBoundingClientRect: () => ({ left: 100, width: 1000 }) } as unknown as HTMLDivElement;
  const input: MobileTapsInput = {
    videoRef: { current: video }, containerRef: { current: container }, flashSeek: vi.fn(), setControlsVisible: vi.fn(), ...overrides,
  };
  const hook = renderHook((props: MobileTapsInput) => useMobileTaps(props), { initialProps: input });
  /** A tap at a fraction of the container's width. */
  const tap = (ratio: number) => hook.result.current.onMobileTap({ clientX: 100 + ratio * 1000 } as never);
  return { video, container, input, tap, ...hook };
}
const LEFT = 0.2;
const RIGHT = 0.8;
const MIDDLE = 0.5;

beforeEach(() => { vi.useFakeTimers(); vi.setSystemTime(1_000_000); });
afterEach(() => {
  // No `globals` in this project: testing-library does not unmount between tests by itself.
  cleanup();
  vi.useRealTimers();
});

describe("one tap", () => {
  it("toggles the controls, but only after the double-tap window", () => {
    const { input, tap } = setup();
    tap(MIDDLE);
    vi.advanceTimersByTime(279);
    expect(input.setControlsVisible).not.toHaveBeenCalled();
    vi.advanceTimersByTime(1);
    expect(input.setControlsVisible).toHaveBeenCalledTimes(1);
    const toggle = vi.mocked(input.setControlsVisible).mock.calls[0][0] as (visible: boolean) => boolean;
    expect(toggle(true)).toBe(false);
    expect(toggle(false)).toBe(true);
  });

  it("on a side too", () => {
    const { input, tap } = setup();
    tap(LEFT);
    vi.advanceTimersByTime(280);
    expect(input.setControlsVisible).toHaveBeenCalledTimes(1);
  });

  it("the middle 20% is a side of nothing: two taps there are two toggles", () => {
    const { input, tap, video } = setup();
    tap(MIDDLE);
    vi.advanceTimersByTime(100);
    tap(MIDDLE);
    vi.advanceTimersByTime(1000);
    expect(input.setControlsVisible).toHaveBeenCalledTimes(1);
    expect(input.flashSeek).not.toHaveBeenCalled();
    expect(video.currentTime).toBe(100);
  });

  it("the sides begin at 40% and 60%", () => {
    const { input, tap } = setup();
    tap(0.399);
    vi.advanceTimersByTime(100);
    tap(0.399);
    expect(input.flashSeek).toHaveBeenCalledWith("back", 10);
    const other = setup();
    other.tap(0.4);
    vi.advanceTimersByTime(100);
    other.tap(0.4);
    expect(other.input.flashSeek).not.toHaveBeenCalled();
    const right = setup();
    right.tap(0.601);
    vi.advanceTimersByTime(100);
    right.tap(0.601);
    expect(right.input.flashSeek).toHaveBeenCalledWith("forward", 10);
  });
});

describe("a double tap", () => {
  it("seeks back 10s once, after the streak ends, and never flashes the controls", () => {
    const { input, tap, video } = setup();
    tap(LEFT);
    vi.advanceTimersByTime(100);
    tap(LEFT);
    expect(input.flashSeek).toHaveBeenCalledWith("back", 10);
    expect(video.currentTime).toBe(100);
    vi.advanceTimersByTime(699);
    expect(video.currentTime).toBe(100);
    vi.advanceTimersByTime(1);
    expect(video.currentTime).toBe(90);
    vi.advanceTimersByTime(5000);
    expect(input.setControlsVisible).not.toHaveBeenCalled();
  });

  it("forward on the right", () => {
    const { tap, video } = setup();
    tap(RIGHT);
    vi.advanceTimersByTime(100);
    tap(RIGHT);
    vi.advanceTimersByTime(700);
    expect(video.currentTime).toBe(110);
  });

  it("further taps on that side add up, the video jumps once by the total", () => {
    const { input, tap, video } = setup();
    tap(RIGHT);
    vi.advanceTimersByTime(100);
    tap(RIGHT);
    vi.advanceTimersByTime(300);
    tap(RIGHT);
    vi.advanceTimersByTime(300);
    tap(RIGHT);
    expect(input.flashSeek).toHaveBeenCalledTimes(3);
    expect(video.currentTime).toBe(100);
    vi.advanceTimersByTime(700);
    expect(video.currentTime).toBe(130);
  });

  it("the window to add more is 700ms after the last seek, not after the first tap", () => {
    const { input, tap } = setup();
    tap(RIGHT);
    vi.advanceTimersByTime(100);
    tap(RIGHT);
    vi.advanceTimersByTime(699);
    tap(RIGHT);
    expect(input.flashSeek).toHaveBeenCalledTimes(2);
  });

  it("the second tap must come within 280ms of the first", () => {
    const { input, tap } = setup();
    tap(RIGHT);
    vi.advanceTimersByTime(280);
    tap(RIGHT);
    expect(input.flashSeek).not.toHaveBeenCalled();
  });

  it("a tap on the other side ends the streak: it lands now, and starts a lone tap", () => {
    const { input, tap, video } = setup();
    tap(RIGHT);
    vi.advanceTimersByTime(100);
    tap(RIGHT);
    tap(LEFT);
    expect(video.currentTime).toBe(110);
    expect(input.flashSeek).toHaveBeenCalledTimes(1);
    vi.advanceTimersByTime(280);
    expect(input.setControlsVisible).toHaveBeenCalledTimes(1);
  });

  it("a tap in the middle after a streak lands it too", () => {
    const { tap, video } = setup();
    tap(LEFT);
    vi.advanceTimersByTime(100);
    tap(LEFT);
    tap(MIDDLE);
    expect(video.currentTime).toBe(90);
  });

  it("a pending lone tap that turns into a double tap never toggles the controls", () => {
    const { input, tap } = setup();
    tap(LEFT);
    vi.advanceTimersByTime(250);
    tap(LEFT);
    vi.advanceTimersByTime(2000);
    expect(input.setControlsVisible).not.toHaveBeenCalled();
  });
});

describe("the seek that lands", () => {
  it("is timed from the last tap of the streak, not the first", () => {
    const { tap, video } = setup();
    tap(RIGHT);
    vi.advanceTimersByTime(100);
    tap(RIGHT);
    vi.advanceTimersByTime(300);
    tap(RIGHT);
    vi.advanceTimersByTime(499);
    expect(video.currentTime).toBe(100);
    vi.advanceTimersByTime(201);
    expect(video.currentTime).toBe(120);
  });

  it("starts from nothing for the next streak", () => {
    const { tap, video } = setup();
    tap(RIGHT);
    vi.advanceTimersByTime(100);
    tap(RIGHT);
    vi.advanceTimersByTime(700);
    expect(video.currentTime).toBe(110);
    vi.advanceTimersByTime(5000);
    tap(RIGHT);
    vi.advanceTimersByTime(100);
    tap(RIGHT);
    vi.advanceTimersByTime(700);
    expect(video.currentTime).toBe(120);
  });

  it("never touches the position when nothing was added up (a seek would reload the stream)", () => {
    const writes: number[] = [];
    let position = 100;
    const { tap, video } = setup();
    Object.defineProperty(video, "currentTime", { get: () => position, set: (value: number) => { writes.push(value); position = value; } });
    tap(MIDDLE);
    vi.advanceTimersByTime(1000);
    tap(LEFT);
    vi.advanceTimersByTime(1000);
    tap(RIGHT);
    vi.advanceTimersByTime(1000);
    expect(writes).toEqual([]);
  });
});

describe("where the video lands", () => {
  it("never before the start", () => {
    const { tap, video } = setup({}, { currentTime: 4 });
    tap(LEFT);
    vi.advanceTimersByTime(100);
    tap(LEFT);
    vi.advanceTimersByTime(700);
    expect(video.currentTime).toBe(0);
  });

  it("never past the end", () => {
    const { tap, video } = setup({}, { currentTime: 995, duration: 1000 });
    tap(RIGHT);
    vi.advanceTimersByTime(100);
    tap(RIGHT);
    vi.advanceTimersByTime(700);
    expect(video.currentTime).toBe(1000);
  });

  it("a stream of unknown length is not clamped at the end", () => {
    const { tap, video } = setup({}, { currentTime: 995, duration: NaN });
    tap(RIGHT);
    vi.advanceTimersByTime(100);
    tap(RIGHT);
    vi.advanceTimersByTime(700);
    expect(video.currentTime).toBe(1005);
  });
});

describe("edges", () => {
  it("nothing without a container", () => {
    const { input, tap } = setup({ containerRef: { current: null } });
    tap(LEFT);
    vi.advanceTimersByTime(1000);
    expect(input.setControlsVisible).not.toHaveBeenCalled();
  });

  it("a streak with the video gone lands nowhere, without failing", () => {
    const { tap, input } = setup({ videoRef: { current: null } });
    tap(LEFT);
    vi.advanceTimersByTime(100);
    tap(LEFT);
    expect(() => vi.advanceTimersByTime(700)).not.toThrow();
    expect(input.flashSeek).toHaveBeenCalledTimes(1);
  });

  it("the player going away drops a waiting tap and a waiting seek", () => {
    const first = setup();
    first.tap(MIDDLE);
    first.unmount();
    vi.advanceTimersByTime(1000);
    expect(first.input.setControlsVisible).not.toHaveBeenCalled();

    const second = setup();
    second.tap(LEFT);
    vi.advanceTimersByTime(100);
    second.tap(LEFT);
    second.unmount();
    vi.advanceTimersByTime(1000);
    expect(second.video.currentTime).toBe(100);
  });
});
