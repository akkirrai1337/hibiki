// @vitest-environment jsdom
// Pins the keyboard behaviour of the player as it was inside VideoPlayer: which key calls what, the
// seek / volume steps and their limits, the space tap-vs-hold, Escape and fullscreen, Z/X timing,
// and which keys belong to a focused control or an open menu instead of the player.
import { cleanup, renderHook } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { FAST_FORWARD_SPEED, HOLD_TO_FAST_FORWARD_MS, SEEK_STEP_SECONDS, VOLUME_STEP } from "../constants";
import { SUBTITLE_DELAY_STEP_MS } from "@/lib/subtitleDelay";
import { useKeyboardShortcuts } from "./useKeyboardShortcuts";

function setup(opts: { video?: Partial<HTMLVideoElement> | null; selectedSubtitleId?: string | null; playbackSpeed?: number; menusOpen?: boolean } = {}) {
  const video = opts.video === null ? null : ({ currentTime: 20, duration: 100, volume: 0.5, muted: true, playbackRate: 1, ...opts.video } as HTMLVideoElement);
  const actions = {
    togglePlay: vi.fn(),
    toggleMute: vi.fn(),
    toggleFullscreenNow: vi.fn(),
    onBack: vi.fn(),
    wake: vi.fn(),
    flashSeek: vi.fn(),
    changeSubtitleDelay: vi.fn(),
    setFastForwardActive: vi.fn(),
    closeMenus: vi.fn(),
  };
  const hook = renderHook(() =>
    useKeyboardShortcuts({
      videoRef: { current: video },
      selectedSubtitleIdRef: { current: opts.selectedSubtitleId ?? null },
      playbackSpeed: opts.playbackSpeed ?? 1,
      menusOpen: opts.menusOpen ?? false,
      ...actions,
    }),
  );
  return { video, actions, ...hook };
}

function press(code: string, init: KeyboardEventInit = {}): KeyboardEvent {
  const event = new KeyboardEvent("keydown", { code, bubbles: true, cancelable: true, ...init });
  window.dispatchEvent(event);
  return event;
}
function release(code: string): KeyboardEvent {
  const event = new KeyboardEvent("keyup", { code, bubbles: true, cancelable: true });
  window.dispatchEvent(event);
  return event;
}
/** An element holding the focus. Call after setup(): the player notes how the focus got there. */
function focusedBy<T extends HTMLElement>(how: "mouse" | "keyboard", element: T): T {
  document.body.append(element);
  if (how === "keyboard") press("Tab");
  else element.dispatchEvent(new Event("pointerdown", { bubbles: true }));
  return element;
}
function range(): HTMLInputElement {
  const input = document.createElement("input");
  input.type = "range";
  return input;
}
/** Both listeners live on window; a key pressed on an element bubbles up to them. */
function pressOn(target: EventTarget, code: string): KeyboardEvent {
  const event = new KeyboardEvent("keydown", { code, bubbles: true, cancelable: true });
  target.dispatchEvent(event);
  target.dispatchEvent(new KeyboardEvent("keyup", { code, bubbles: true, cancelable: true }));
  return event;
}

beforeEach(() => { vi.useFakeTimers(); });
// No `globals` in this project, so testing-library does not unmount between tests by itself.
afterEach(() => { cleanup(); vi.useRealTimers(); });

describe("space", () => {
  it("a tap toggles play and nothing else", () => {
    const { video, actions } = setup();
    const down = press("Space");
    expect(down.defaultPrevented).toBe(true);
    expect(actions.wake).toHaveBeenCalledTimes(1);
    vi.advanceTimersByTime(HOLD_TO_FAST_FORWARD_MS - 1);
    const up = release("Space");
    expect(up.defaultPrevented).toBe(true);
    expect(actions.togglePlay).toHaveBeenCalledTimes(1);
    expect(actions.setFastForwardActive).not.toHaveBeenCalled();
    expect(video!.playbackRate).toBe(1);
    vi.advanceTimersByTime(1000);
    expect(video!.playbackRate).toBe(1);
  });

  it("a hold speeds up after the threshold and restores the speed on release, without toggling play", () => {
    const { video, actions } = setup({ playbackSpeed: 1.5 });
    press("Space");
    vi.advanceTimersByTime(HOLD_TO_FAST_FORWARD_MS);
    expect(video!.playbackRate).toBe(FAST_FORWARD_SPEED);
    expect(actions.setFastForwardActive).toHaveBeenLastCalledWith(true);
    release("Space");
    expect(video!.playbackRate).toBe(1.5);
    expect(actions.setFastForwardActive).toHaveBeenLastCalledWith(false);
    expect(actions.togglePlay).not.toHaveBeenCalled();
  });

  it("ignores the browser's auto-repeat of a held key", () => {
    const { actions } = setup();
    press("Space");
    press("Space", { repeat: true });
    press("Space", { repeat: true });
    expect(actions.wake).toHaveBeenCalledTimes(1);
  });

  it("a keyup with no keydown does not toggle playback", () => {
    const { actions } = setup();
    release("Space");
    expect(actions.togglePlay).not.toHaveBeenCalled();
  });
});

describe("arrows", () => {
  it("left seeks back by the step, never below zero, and shows the flash", () => {
    const { video, actions } = setup();
    const event = press("ArrowLeft");
    expect(event.defaultPrevented).toBe(true);
    expect(video!.currentTime).toBe(20 - SEEK_STEP_SECONDS);
    expect(actions.flashSeek).toHaveBeenCalledWith("back", SEEK_STEP_SECONDS);
    expect(actions.wake).toHaveBeenCalledTimes(1);
    video!.currentTime = 3;
    press("ArrowLeft");
    expect(video!.currentTime).toBe(0);
  });

  it("right seeks forward by the step, never past the end", () => {
    const { video, actions } = setup();
    press("ArrowRight");
    expect(video!.currentTime).toBe(20 + SEEK_STEP_SECONDS);
    expect(actions.flashSeek).toHaveBeenCalledWith("forward", SEEK_STEP_SECONDS);
    video!.currentTime = 98;
    press("ArrowRight");
    expect(video!.currentTime).toBe(100);
  });

  it("right with an unknown duration just adds the step", () => {
    const { video } = setup({ video: { duration: NaN } });
    press("ArrowRight");
    expect(video!.currentTime).toBe(25);
  });

  it("up raises the volume, unmutes, and stops at 1", () => {
    const { video, actions } = setup();
    press("ArrowUp");
    expect(video!.volume).toBeCloseTo(0.5 + VOLUME_STEP);
    expect(video!.muted).toBe(false);
    expect(actions.wake).toHaveBeenCalledTimes(1);
    video!.volume = 0.98;
    press("ArrowUp");
    expect(video!.volume).toBe(1);
  });

  it("down lowers the volume (without touching mute) and stops at 0", () => {
    const { video } = setup();
    press("ArrowDown");
    expect(video!.volume).toBeCloseTo(0.5 - VOLUME_STEP);
    expect(video!.muted).toBe(true);
    video!.volume = 0.02;
    press("ArrowDown");
    expect(video!.volume).toBe(0);
  });

  it("do nothing, and let the key through, with no video yet", () => {
    const { actions } = setup({ video: null });
    for (const code of ["ArrowLeft", "ArrowRight", "ArrowUp", "ArrowDown"]) {
      expect(press(code).defaultPrevented).toBe(false);
    }
    expect(actions.flashSeek).not.toHaveBeenCalled();
    expect(actions.wake).not.toHaveBeenCalled();
  });
});

describe("F, M, Escape", () => {
  it("F toggles fullscreen and wakes the controls", () => {
    const { actions } = setup();
    expect(press("KeyF").defaultPrevented).toBe(true);
    expect(actions.toggleFullscreenNow).toHaveBeenCalledTimes(1);
    expect(actions.wake).toHaveBeenCalledTimes(1);
  });

  it("M toggles mute and wakes the controls", () => {
    const { actions } = setup();
    expect(press("KeyM").defaultPrevented).toBe(true);
    expect(actions.toggleMute).toHaveBeenCalledTimes(1);
    expect(actions.wake).toHaveBeenCalledTimes(1);
  });

  it("Escape leaves the player", () => {
    const { actions } = setup();
    expect(press("Escape").defaultPrevented).toBe(true);
    expect(actions.onBack).toHaveBeenCalledTimes(1);
  });

  it("Escape only leaves fullscreen when in fullscreen - it does not also navigate back", () => {
    const { actions } = setup();
    Object.defineProperty(document, "fullscreenElement", { configurable: true, get: () => document.body });
    try {
      expect(press("Escape").defaultPrevented).toBe(false);
      expect(actions.onBack).not.toHaveBeenCalled();
    } finally {
      Reflect.deleteProperty(document, "fullscreenElement");
    }
  });
});

describe("focus and open menus", () => {
  it("space on a button reached with the keyboard belongs to the button, not the player", () => {
    const { actions } = setup();
    const button = focusedBy("keyboard", document.createElement("button"));
    try {
      pressOn(button, "Space");
      expect(actions.togglePlay).not.toHaveBeenCalled();
      expect(actions.wake).not.toHaveBeenCalled();
    } finally {
      button.remove();
    }
  });

  it("space after a mouse click on a button is still the player's", () => {
    const { actions } = setup();
    const button = focusedBy("mouse", document.createElement("button"));
    pressOn(button, "Space");
    button.remove();
    expect(actions.togglePlay).toHaveBeenCalledTimes(1);
  });

  it("every key still works after the volume was dragged with the mouse", () => {
    const { actions } = setup();
    const slider = focusedBy("mouse", range());
    for (const code of ["Space", "KeyF", "KeyM", "ArrowLeft"]) pressOn(slider, code);
    slider.remove();
    expect(actions.togglePlay).toHaveBeenCalledTimes(1);
    expect(actions.toggleFullscreenNow).toHaveBeenCalledTimes(1);
    expect(actions.toggleMute).toHaveBeenCalledTimes(1);
    expect(actions.flashSeek).toHaveBeenCalledTimes(1);
  });

  it("a slider reached with the keyboard keeps its arrows, and only them", () => {
    const { actions } = setup();
    const slider = focusedBy("keyboard", range());
    pressOn(slider, "ArrowLeft");
    pressOn(slider, "KeyM");
    slider.remove();
    expect(actions.flashSeek).not.toHaveBeenCalled();
    expect(actions.toggleMute).toHaveBeenCalledTimes(1);
  });

  it("Alt+arrows are the app's back and forward, not a seek", () => {
    const { actions } = setup();
    window.dispatchEvent(new KeyboardEvent("keydown", { code: "ArrowLeft", altKey: true }));
    expect(actions.flashSeek).not.toHaveBeenCalled();
  });

  it("the release ends a hold even when a menu opened during it", () => {
    let menusOpen = false;
    const setFastForwardActive = vi.fn();
    const togglePlay = vi.fn();
    const video = { playbackRate: 1 } as HTMLVideoElement;
    const videoRef = { current: video };
    const selectedSubtitleIdRef = { current: null };
    const other = vi.fn();
    const hook = renderHook(() => useKeyboardShortcuts({
      videoRef, selectedSubtitleIdRef, playbackSpeed: 1, togglePlay, setFastForwardActive, menusOpen,
      toggleMute: other, toggleFullscreenNow: other, onBack: other, wake: other, flashSeek: other, changeSubtitleDelay: other, closeMenus: other,
    }));
    press("Space");
    vi.advanceTimersByTime(HOLD_TO_FAST_FORWARD_MS + 1);
    expect(video.playbackRate).toBe(FAST_FORWARD_SPEED);
    menusOpen = true;
    hook.rerender();
    release("Space");
    expect(video.playbackRate).toBe(1);
    expect(setFastForwardActive).toHaveBeenLastCalledWith(false);
    expect(togglePlay).not.toHaveBeenCalled();
  });

  it("keeps the player's keys while a menu is open", () => {
    const { actions } = setup({ menusOpen: true });
    press("Space");
    release("Space");
    press("ArrowLeft");
    expect(actions.togglePlay).not.toHaveBeenCalled();
    expect(actions.flashSeek).not.toHaveBeenCalled();
  });

  it("Escape closes an open menu first, without leaving the player", () => {
    const { actions } = setup({ menusOpen: true });
    expect(press("Escape").defaultPrevented).toBe(true);
    expect(actions.closeMenus).toHaveBeenCalledTimes(1);
    expect(actions.onBack).not.toHaveBeenCalled();
  });
});

describe("Z and X subtitle timing", () => {
  it("do nothing while no subtitle is selected", () => {
    const { actions } = setup();
    expect(press("KeyZ").defaultPrevented).toBe(false);
    press("KeyX");
    expect(actions.changeSubtitleDelay).not.toHaveBeenCalled();
  });

  it("Z shows the lines sooner, X later, by one step", () => {
    const { actions } = setup({ selectedSubtitleId: "sub" });
    expect(press("KeyZ").defaultPrevented).toBe(true);
    expect(actions.changeSubtitleDelay).toHaveBeenLastCalledWith(-SUBTITLE_DELAY_STEP_MS);
    press("KeyX");
    expect(actions.changeSubtitleDelay).toHaveBeenLastCalledWith(SUBTITLE_DELAY_STEP_MS);
  });

  it("leave Ctrl/Cmd/Alt combinations to the browser", () => {
    const { actions } = setup({ selectedSubtitleId: "sub" });
    press("KeyZ", { ctrlKey: true });
    press("KeyX", { metaKey: true });
    press("KeyZ", { altKey: true });
    expect(actions.changeSubtitleDelay).not.toHaveBeenCalled();
  });
});

describe("lifecycle", () => {
  it("stops listening once the player is gone", () => {
    const { actions, unmount } = setup();
    unmount();
    press("KeyF");
    press("KeyM");
    release("Space");
    expect(actions.toggleFullscreenNow).not.toHaveBeenCalled();
    expect(actions.toggleMute).not.toHaveBeenCalled();
    expect(actions.togglePlay).not.toHaveBeenCalled();
  });

  it("a hold still pending when the player goes away never fires", () => {
    const { video, actions, unmount } = setup();
    press("Space");
    unmount();
    vi.advanceTimersByTime(HOLD_TO_FAST_FORWARD_MS * 2);
    expect(video!.playbackRate).toBe(1);
    expect(actions.setFastForwardActive).not.toHaveBeenCalled();
  });

  it("ignores keys it does not own", () => {
    const { actions } = setup();
    expect(press("KeyQ").defaultPrevented).toBe(false);
    expect(press("Enter").defaultPrevented).toBe(false);
    expect(actions.wake).not.toHaveBeenCalled();
  });
});
