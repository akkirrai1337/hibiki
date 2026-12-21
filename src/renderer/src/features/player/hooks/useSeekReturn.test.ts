// @vitest-environment jsdom
import { act, cleanup, renderHook } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { useSeekReturn } from "./useSeekReturn";

beforeEach(() => vi.useFakeTimers());
afterEach(() => { cleanup(); vi.useRealTimers(); });

function setup() {
  const videoRef = { current: document.createElement("video") };
  const setCurrentTime = vi.fn();
  const { result } = renderHook(() => useSeekReturn({ videoRef, setCurrentTime }));
  return { result, video: videoRef.current, setCurrentTime, seek: (from: number, to: number) => act(() => result.current.onSeekEnd(from, to)) };
}

it("leads back to where a jump began, through a second try as well", () => {
  const { result, video, setCurrentTime, seek } = setup();
  seek(760, 1000);
  seek(1000, 500);
  expect(result.current.returnTo).toBe(760);
  act(() => result.current.goBack());
  expect(video.currentTime).toBe(760);
  expect(setCurrentTime).toHaveBeenCalledWith(760);
  expect(result.current.returnTo).toBeNull();
});

it("is not offered for a short jump or once back there, and goes away by itself", () => {
  const { result, seek } = setup();
  seek(100, 120);
  expect(result.current.returnTo).toBeNull();
  seek(100, 300);
  seek(300, 105);
  expect(result.current.returnTo).toBeNull();
  seek(0, 300);
  expect(result.current.returnTo).toBe(0);
  act(() => { vi.advanceTimersByTime(8_000); });
  expect(result.current.returnTo).toBeNull();
});
