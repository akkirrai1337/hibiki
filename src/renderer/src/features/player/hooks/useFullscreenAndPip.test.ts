// @vitest-environment jsdom
// Pins how the player follows fullscreen and the native picture-in-picture window.
import { act, cleanup, renderHook } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { useFullscreenAndPip } from "./useFullscreenAndPip";

function setFullscreenElement(element: Element | null) {
  Object.defineProperty(document, "fullscreenElement", { configurable: true, get: () => element });
}

afterEach(() => {
  // No `globals` in this project: testing-library does not unmount between tests by itself.
  cleanup();
  vi.restoreAllMocks();
  Reflect.deleteProperty(document, "fullscreenElement");
});

describe("useFullscreenAndPip: fullscreen", () => {
  it("starts out of fullscreen", () => {
    const { result } = renderHook(() => useFullscreenAndPip({ videoRef: { current: null } }));
    expect(result.current.isFullscreen).toBe(false);
  });

  it("starts in fullscreen when the document already is (a new episode remounts the player)", () => {
    setFullscreenElement(document.body);
    const { result } = renderHook(() => useFullscreenAndPip({ videoRef: { current: null } }));
    expect(result.current.isFullscreen).toBe(true);
  });

  it("follows fullscreenchange both ways", () => {
    const { result } = renderHook(() => useFullscreenAndPip({ videoRef: { current: null } }));
    setFullscreenElement(document.body);
    act(() => { document.dispatchEvent(new Event("fullscreenchange")); });
    expect(result.current.isFullscreen).toBe(true);
    setFullscreenElement(null);
    act(() => { document.dispatchEvent(new Event("fullscreenchange")); });
    expect(result.current.isFullscreen).toBe(false);
  });

  it("takes its listener off the document once the player is gone", () => {
    const add = vi.spyOn(document, "addEventListener");
    const remove = vi.spyOn(document, "removeEventListener");
    const { unmount } = renderHook(() => useFullscreenAndPip({ videoRef: { current: null } }));
    const added = add.mock.calls.find(([type]) => type === "fullscreenchange")![1];
    unmount();
    expect(remove).toHaveBeenCalledWith("fullscreenchange", added);
  });
});

describe("useFullscreenAndPip: picture in picture", () => {
  it("follows the video entering and leaving the PiP window", () => {
    const video = document.createElement("video");
    const { result } = renderHook(() => useFullscreenAndPip({ videoRef: { current: video } }));
    expect(result.current.isPip).toBe(false);
    act(() => { video.dispatchEvent(new Event("enterpictureinpicture")); });
    expect(result.current.isPip).toBe(true);
    act(() => { video.dispatchEvent(new Event("leavepictureinpicture")); });
    expect(result.current.isPip).toBe(false);
  });

  it("does nothing, and does not throw, with no video yet", () => {
    const { result } = renderHook(() => useFullscreenAndPip({ videoRef: { current: null } }));
    expect(result.current.isPip).toBe(false);
  });

  it("takes its listeners off the video once the player is gone", () => {
    const video = document.createElement("video");
    const add = vi.spyOn(video, "addEventListener");
    const remove = vi.spyOn(video, "removeEventListener");
    const { unmount } = renderHook(() => useFullscreenAndPip({ videoRef: { current: video } }));
    const enter = add.mock.calls.find(([type]) => type === "enterpictureinpicture")![1];
    const leave = add.mock.calls.find(([type]) => type === "leavepictureinpicture")![1];
    unmount();
    expect(remove).toHaveBeenCalledWith("enterpictureinpicture", enter);
    expect(remove).toHaveBeenCalledWith("leavepictureinpicture", leave);
  });
});
