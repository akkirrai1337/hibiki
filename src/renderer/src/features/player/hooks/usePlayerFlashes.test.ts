// @vitest-environment jsdom
// Pins the play/pause flash and the seek overlay that adds up quick presses in one direction.
import { act, cleanup, renderHook } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { FLASH_DURATION_MS, SEEK_ACCUMULATION_WINDOW_MS } from "../constants";
import { usePlayerFlashes } from "./usePlayerFlashes";

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(1_000_000);
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

describe("usePlayerFlashes", () => {
  it("shows the centre icon with a fresh id each time, and drops it after the flash", () => {
    const { result } = renderHook(() => usePlayerFlashes());
    act(() => result.current.flashCenterIcon("pause"));
    const first = result.current.centerFlash!;
    expect(first.icon).toBe("pause");
    act(() => result.current.flashCenterIcon("pause"));
    expect(result.current.centerFlash!.id).not.toBe(first.id);
    act(() => { vi.advanceTimersByTime(FLASH_DURATION_MS); });
    expect(result.current.centerFlash).toBeNull();
  });

  it("adds presses in the same direction within the window into one streak", () => {
    const { result } = renderHook(() => usePlayerFlashes());
    act(() => result.current.flashSeek("forward", 5));
    const streakId = result.current.seekFlash!.streakId;
    vi.setSystemTime(Date.now() + SEEK_ACCUMULATION_WINDOW_MS);
    act(() => result.current.flashSeek("forward", 5));
    expect(result.current.seekFlash).toMatchObject({ direction: "forward", totalSeconds: 10, pulse: 1, streakId });
  });

  it("starts a new streak on the other direction or after the window", () => {
    const { result } = renderHook(() => usePlayerFlashes());
    act(() => result.current.flashSeek("forward", 5));
    const streakId = result.current.seekFlash!.streakId;
    act(() => result.current.flashSeek("back", 5));
    expect(result.current.seekFlash).toMatchObject({ direction: "back", totalSeconds: 5, pulse: 0 });
    expect(result.current.seekFlash!.streakId).not.toBe(streakId);
    vi.setSystemTime(Date.now() + SEEK_ACCUMULATION_WINDOW_MS + 1);
    act(() => result.current.flashSeek("back", 5));
    expect(result.current.seekFlash!.totalSeconds).toBe(5);
  });

  it("clears the seek overlay after the flash, and the next press starts afresh", () => {
    const { result } = renderHook(() => usePlayerFlashes());
    act(() => result.current.flashSeek("forward", 5));
    act(() => { vi.advanceTimersByTime(FLASH_DURATION_MS); });
    expect(result.current.seekFlash).toBeNull();
    act(() => result.current.flashSeek("forward", 5));
    expect(result.current.seekFlash!.totalSeconds).toBe(5);
  });
});
