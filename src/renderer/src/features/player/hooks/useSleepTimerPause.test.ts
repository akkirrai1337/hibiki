// @vitest-environment jsdom
// Pins the sleep timer pausing playback when its minutes run out.
import { act, cleanup, renderHook } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { useSleepTimerStore } from "../sleepTimer";
import { useSleepTimerPause } from "./useSleepTimerPause";

vi.mock("@/lib/log", () => ({ log: { debug: vi.fn(), info: vi.fn(), warn: vi.fn(), error: vi.fn() } }));

function setup() {
  const video = document.createElement("video");
  const pause = vi.spyOn(video, "pause").mockImplementation(() => undefined);
  renderHook(() => useSleepTimerPause({ videoRef: { current: video } }));
  return { pause };
}

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(1_000_000);
  useSleepTimerStore.getState().clear();
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

describe("useSleepTimerPause", () => {
  it("pauses when the minutes run out and turns the timer off", () => {
    const { pause } = setup();
    act(() => useSleepTimerStore.getState().set(15));
    act(() => { vi.advanceTimersByTime(15 * 60_000 - 1); });
    expect(pause).not.toHaveBeenCalled();
    act(() => { vi.advanceTimersByTime(1); });
    expect(pause).toHaveBeenCalledTimes(1);
    expect(useSleepTimerStore.getState().endsAt).toBeNull();
  });

  it("never pauses an episode that starts after the timer already ran out", () => {
    useSleepTimerStore.setState({ choice: 15, endsAt: Date.now() - 1 });
    const { pause } = setup();
    act(() => { vi.advanceTimersByTime(60_000); });
    expect(pause).not.toHaveBeenCalled();
    expect(useSleepTimerStore.getState().choice).toBe("off");
  });

  it("does nothing once the timer is switched off", () => {
    const { pause } = setup();
    act(() => useSleepTimerStore.getState().set(15));
    act(() => useSleepTimerStore.getState().clear());
    act(() => { vi.advanceTimersByTime(16 * 60_000); });
    expect(pause).not.toHaveBeenCalled();
  });
});
