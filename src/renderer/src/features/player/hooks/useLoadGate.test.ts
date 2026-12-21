// @vitest-environment jsdom
import { cleanup, renderHook } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type { PlayerLink } from "@shared/types";
import { useLoadGate } from "./useLoadGate";

vi.mock("@/lib/log", () => ({ log: { info: vi.fn() } }));
beforeEach(() => vi.useFakeTimers());
afterEach(() => { cleanup(); vi.useRealTimers(); });

it("stops loading ten seconds into a pause, loads for a seek, and goes on with the episode", () => {
  const video = document.createElement("video");
  let paused = false;
  vi.spyOn(video, "paused", "get").mockImplementation(() => paused);
  const hls = { stopLoad: vi.fn(), startLoad: vi.fn() };
  renderHook(() => useLoadGate({
    videoRef: { current: video }, link: { url: "u" } as PlayerLink, hlsInstanceRef: { current: hls as never }, segmentsRef: { current: undefined },
    autoSkipSegments: false, autoSkipDelaySeconds: 5, dismissedSegmentKey: null,
  }));
  paused = true;
  video.dispatchEvent(new Event("pause"));
  vi.advanceTimersByTime(9_000);
  expect(hls.stopLoad).not.toHaveBeenCalled();
  vi.advanceTimersByTime(1_100);
  expect(hls.stopLoad).toHaveBeenCalledTimes(1);
  video.dispatchEvent(new Event("seeking"));
  expect(hls.startLoad).toHaveBeenCalledTimes(1);
  vi.advanceTimersByTime(10_100);
  expect(hls.stopLoad).toHaveBeenCalledTimes(2);
  paused = false;
  video.dispatchEvent(new Event("play"));
  expect(hls.startLoad).toHaveBeenCalledTimes(2);
});
