// @vitest-environment jsdom
// Pins hold-to-2x on the video: when a press becomes a hold, what ends it, and the swallowed click.
import { act, cleanup, renderHook } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { usePointerHold, type PointerHoldInput } from "./usePointerHold";

function setup(overrides: Partial<PointerHoldInput> = {}) {
  const video = { playbackRate: 1 } as HTMLVideoElement;
  const container = {} as HTMLDivElement;
  const input: PointerHoldInput = {
    videoRef: { current: video }, containerRef: { current: container }, playbackSpeed: 1, setFastForwardActive: vi.fn(), ...overrides,
  };
  const hook = renderHook((props: PointerHoldInput) => usePointerHold(props), { initialProps: input });
  const down = (target: unknown = video, button = 0) => hook.result.current.onVideoPointerDown({ button, target } as never);
  return { video, container, input, down, ...hook };
}

beforeEach(() => vi.useFakeTimers());
afterEach(() => {
  // No `globals` in this project: testing-library does not unmount between tests by itself.
  cleanup();
  vi.useRealTimers();
});

describe("a press that becomes a hold", () => {
  it("goes to 2x after 350ms and shows the chip", () => {
    const { video, input, down } = setup();
    down();
    vi.advanceTimersByTime(349);
    expect(video.playbackRate).toBe(1);
    expect(input.setFastForwardActive).not.toHaveBeenCalled();
    vi.advanceTimersByTime(1);
    expect(video.playbackRate).toBe(2);
    expect(input.setFastForwardActive).toHaveBeenCalledWith(true);
  });

  it("also starts from the container itself", () => {
    const { video, container, down } = setup();
    down(container);
    vi.advanceTimersByTime(350);
    expect(video.playbackRate).toBe(2);
  });

  it("releasing returns to the chosen speed, hides the chip and marks the click that follows", () => {
    const { video, input, down, result } = setup({ playbackSpeed: 1.25 });
    down();
    vi.advanceTimersByTime(350);
    act(() => result.current.onVideoPointerUp());
    expect(video.playbackRate).toBe(1.25);
    expect(input.setFastForwardActive).toHaveBeenLastCalledWith(false);
    expect(result.current.pointerHoldWasActiveRef.current).toBe(true);
  });

  it("leaving or cancelling the press ends it the same way", () => {
    const { video, input, down, result } = setup();
    down();
    vi.advanceTimersByTime(350);
    result.current.endPointerHold();
    expect(video.playbackRate).toBe(1);
    expect(input.setFastForwardActive).toHaveBeenLastCalledWith(false);
    expect(result.current.pointerHoldWasActiveRef.current).toBe(false);
  });
});

describe("a plain click", () => {
  it("released before the threshold never becomes a hold, and its click is not swallowed", () => {
    const { video, input, down, result } = setup();
    down();
    vi.advanceTimersByTime(200);
    result.current.onVideoPointerUp();
    vi.advanceTimersByTime(1000);
    expect(video.playbackRate).toBe(1);
    expect(input.setFastForwardActive).not.toHaveBeenCalled();
    expect(result.current.pointerHoldWasActiveRef.current).toBe(false);
  });

  it("a second press restarts the wait", () => {
    const { video, down } = setup();
    down();
    vi.advanceTimersByTime(300);
    down();
    vi.advanceTimersByTime(300);
    expect(video.playbackRate).toBe(1);
    vi.advanceTimersByTime(50);
    expect(video.playbackRate).toBe(2);
  });

  it("the right button, or a press that began on a control, is not a hold", () => {
    const { video, down } = setup();
    down(video, 2);
    down({} as unknown);
    vi.advanceTimersByTime(1000);
    expect(video.playbackRate).toBe(1);
  });

  it("ending with nothing in progress changes nothing", () => {
    const { video, input, result } = setup({ playbackSpeed: 1.5 });
    result.current.endPointerHold();
    expect(video.playbackRate).toBe(1);
    expect(input.setFastForwardActive).not.toHaveBeenCalled();
  });

  it("a hold that has ended is not ended again", () => {
    const { input, down, result } = setup();
    down();
    vi.advanceTimersByTime(350);
    result.current.endPointerHold();
    result.current.endPointerHold();
    result.current.onVideoPointerUp();
    expect(input.setFastForwardActive).toHaveBeenCalledTimes(2);
  });

  it("a press ended before the hold fires cancels the timer", () => {
    const { video, down, result } = setup();
    down();
    result.current.endPointerHold();
    vi.advanceTimersByTime(1000);
    expect(video.playbackRate).toBe(1);
  });
});

describe("the speed it returns to", () => {
  it("follows the playback speed of the moment", () => {
    const { video, input, down, rerender, result } = setup({ playbackSpeed: 1 });
    rerender({ ...input, playbackSpeed: 1.75 });
    down();
    vi.advanceTimersByTime(350);
    result.current.endPointerHold();
    expect(video.playbackRate).toBe(1.75);
  });
});
