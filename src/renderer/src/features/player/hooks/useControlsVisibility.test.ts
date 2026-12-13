// @vitest-environment jsdom
// Pins the controls-bar behaviour of the player as it was inside VideoPlayer: hides after a quiet
// spell while playing, never while paused, "wake" brings it back and restarts the countdown, and on
// the phone an open menu holds it up.
import { act, cleanup, renderHook } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { CONTROLS_HIDE_DELAY_MS } from "../constants";
import { useControlsVisibility } from "./useControlsVisibility";

const mobile = vi.hoisted(() => ({ value: false }));
vi.mock("@/lib/mobile", () => ({ get isMobile() { return mobile.value; } }));

type Props = { playing: boolean; settingsOpen?: boolean; episodeListOpen?: boolean };

function render(initial: Props) {
  return renderHook(
    ({ playing, settingsOpen = false, episodeListOpen = false }: Props) => useControlsVisibility({ playing, settingsOpen, episodeListOpen }),
    { initialProps: initial },
  );
}

beforeEach(() => {
  vi.useFakeTimers();
  mobile.value = false;
});
afterEach(() => {
  // No `globals` in this project: testing-library does not unmount between tests by itself.
  cleanup();
  vi.useRealTimers();
});

describe("auto-hide on the desktop", () => {
  it("starts visible", () => {
    const { result } = render({ playing: false });
    expect(result.current.controlsVisible).toBe(true);
  });

  it("hides after the delay while playing, not a moment before", () => {
    const { result } = render({ playing: true });
    act(() => { vi.advanceTimersByTime(CONTROLS_HIDE_DELAY_MS - 1); });
    expect(result.current.controlsVisible).toBe(true);
    act(() => { vi.advanceTimersByTime(1); });
    expect(result.current.controlsVisible).toBe(false);
  });

  it("never hides while paused", () => {
    const { result } = render({ playing: false });
    act(() => { vi.advanceTimersByTime(CONTROLS_HIDE_DELAY_MS * 10); });
    expect(result.current.controlsVisible).toBe(true);
  });

  it("pausing cancels a hide that was already counting down", () => {
    const { result, rerender } = render({ playing: true });
    act(() => { vi.advanceTimersByTime(CONTROLS_HIDE_DELAY_MS - 500); });
    rerender({ playing: false });
    act(() => { vi.advanceTimersByTime(CONTROLS_HIDE_DELAY_MS * 2); });
    expect(result.current.controlsVisible).toBe(true);
  });

  it("starting to play starts the countdown", () => {
    const { result, rerender } = render({ playing: false });
    rerender({ playing: true });
    act(() => { vi.advanceTimersByTime(CONTROLS_HIDE_DELAY_MS); });
    expect(result.current.controlsVisible).toBe(false);
  });

  it("wake shows the controls again and restarts the countdown", () => {
    const { result } = render({ playing: true });
    act(() => { vi.advanceTimersByTime(CONTROLS_HIDE_DELAY_MS); });
    expect(result.current.controlsVisible).toBe(false);
    act(() => result.current.wake());
    expect(result.current.controlsVisible).toBe(true);
    act(() => { vi.advanceTimersByTime(CONTROLS_HIDE_DELAY_MS - 1); });
    expect(result.current.controlsVisible).toBe(true);
    act(() => { vi.advanceTimersByTime(1); });
    expect(result.current.controlsVisible).toBe(false);
  });

  it("a wake just before the deadline pushes the hide out by a full delay", () => {
    const { result } = render({ playing: true });
    act(() => { vi.advanceTimersByTime(CONTROLS_HIDE_DELAY_MS - 100); });
    act(() => result.current.wake());
    act(() => { vi.advanceTimersByTime(200); });
    expect(result.current.controlsVisible).toBe(true);
    act(() => { vi.advanceTimersByTime(CONTROLS_HIDE_DELAY_MS); });
    expect(result.current.controlsVisible).toBe(false);
  });

  it("wake while paused shows the controls without scheduling a hide", () => {
    const { result } = render({ playing: false });
    act(() => result.current.setControlsVisible(false));
    act(() => result.current.wake());
    expect(result.current.controlsVisible).toBe(true);
    act(() => { vi.advanceTimersByTime(CONTROLS_HIDE_DELAY_MS * 5); });
    expect(result.current.controlsVisible).toBe(true);
  });

  it("an open menu does not hold the controls on the desktop (VideoPlayer stops the timer itself)", () => {
    const { result } = render({ playing: true, settingsOpen: true });
    act(() => { vi.advanceTimersByTime(CONTROLS_HIDE_DELAY_MS); });
    expect(result.current.controlsVisible).toBe(false);
  });

  it("controls shown from outside (a tap) do not start a countdown by themselves on the desktop", () => {
    const { result } = render({ playing: true });
    act(() => { vi.advanceTimersByTime(CONTROLS_HIDE_DELAY_MS); });
    expect(result.current.controlsVisible).toBe(false);
    act(() => result.current.setControlsVisible(true));
    act(() => { vi.advanceTimersByTime(CONTROLS_HIDE_DELAY_MS * 3); });
    expect(result.current.controlsVisible).toBe(true);
  });

  it("exposes the hide timer so the menus can stop the countdown", () => {
    const { result } = render({ playing: true });
    expect(result.current.hideTimerRef.current).not.toBeNull();
    act(() => {
      clearTimeout(result.current.hideTimerRef.current!);
      vi.advanceTimersByTime(CONTROLS_HIDE_DELAY_MS * 2);
    });
    expect(result.current.controlsVisible).toBe(true);
  });

  it("leaves no timer behind when the player goes away", () => {
    const { unmount } = render({ playing: true });
    unmount();
    expect(vi.getTimerCount()).toBe(0);
  });
});

describe("on the phone", () => {
  beforeEach(() => { mobile.value = true; });

  it("an open settings menu keeps the controls up past the delay", () => {
    const { result, rerender } = render({ playing: true });
    rerender({ playing: true, settingsOpen: true });
    act(() => { vi.advanceTimersByTime(CONTROLS_HIDE_DELAY_MS * 3); });
    expect(result.current.controlsVisible).toBe(true);
  });

  it("an open episode list does too", () => {
    const { result } = render({ playing: true, episodeListOpen: true });
    act(() => { vi.advanceTimersByTime(CONTROLS_HIDE_DELAY_MS * 3); });
    expect(result.current.controlsVisible).toBe(true);
  });

  it("opening a menu brings back controls that had hidden", () => {
    const { result, rerender } = render({ playing: true });
    act(() => { vi.advanceTimersByTime(CONTROLS_HIDE_DELAY_MS); });
    expect(result.current.controlsVisible).toBe(false);
    rerender({ playing: true, settingsOpen: true });
    expect(result.current.controlsVisible).toBe(true);
  });

  it("closing the menu starts the countdown the mouse would have started", () => {
    const { result, rerender } = render({ playing: true, settingsOpen: true });
    rerender({ playing: true, settingsOpen: false });
    act(() => { vi.advanceTimersByTime(CONTROLS_HIDE_DELAY_MS - 1); });
    expect(result.current.controlsVisible).toBe(true);
    act(() => { vi.advanceTimersByTime(1); });
    expect(result.current.controlsVisible).toBe(false);
  });

  it("a tap that shows hidden controls starts their countdown again", () => {
    const { result } = render({ playing: true });
    act(() => { vi.advanceTimersByTime(CONTROLS_HIDE_DELAY_MS); });
    act(() => result.current.setControlsVisible(true));
    act(() => { vi.advanceTimersByTime(CONTROLS_HIDE_DELAY_MS); });
    expect(result.current.controlsVisible).toBe(false);
  });
});
