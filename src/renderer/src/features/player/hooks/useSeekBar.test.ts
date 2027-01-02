// @vitest-environment jsdom
// Pins seeking by pressing and dragging along the seek bar, and the hover position.
import { act, cleanup, renderHook } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { useSeekBar } from "./useSeekBar";

afterEach(() => cleanup());

function setup(duration = 100) {
  const video = document.createElement("video");
  const setCurrentTime = vi.fn();
  const hook = renderHook(() => useSeekBar({ videoRef: { current: video }, duration, setCurrentTime }));
  const bar = document.createElement("div");
  bar.getBoundingClientRect = () => ({ left: 100, width: 200, top: 0, height: 10, right: 300, bottom: 10, x: 100, y: 0, toJSON: () => ({}) });
  hook.result.current.seekBarRef.current = bar;
  return { video, setCurrentTime, ...hook };
}

const pointer = (clientX: number) => ({ clientX, button: 0, pointerId: 1, stopPropagation: () => undefined }) as unknown as React.PointerEvent;

describe("useSeekBar", () => {
  const startDrag = (pointerId: number) => ({ ...pointer(150), pointerId, button: 0, isPrimary: true });
  const dispatch = (type: string, pointerId: number, clientX: number) => {
    act(() => { window.dispatchEvent(Object.assign(new MouseEvent(type, { clientX }), { pointerId })); });
  };

  it("stops seeking when the system cancels a drag", () => {
    const { result, video } = setup();
    act(() => result.current.onSeekPointerDown(startDrag(1)));
    dispatch("pointercancel", 1, 150);
    dispatch("pointermove", 1, 290);
    expect({ time: video.currentTime, seeking: result.current.seeking }).toEqual({ time: 25, seeking: false });
  });

  it("ignores movement and release of a second finger outside the bar", () => {
    const { result, video } = setup();
    act(() => result.current.onSeekPointerDown(startDrag(1)));
    dispatch("pointermove", 2, 260);
    dispatch("pointerup", 2, 260);
    expect({ time: video.currentTime, seeking: result.current.seeking }).toEqual({ time: 25, seeking: true });
  });

  it("ignores a right click on the timeline", () => {
    const { result, video } = setup();
    act(() => result.current.onSeekPointerDown({ ...startDrag(1), button: 2, buttons: 2 }));
    expect({ time: video.currentTime, seeking: result.current.seeking }).toEqual({ time: 0, seeking: false });
  });

  it("jumps to where the bar is pressed, and follows the pointer until it is let go", () => {
    const { result, video, setCurrentTime } = setup();
    act(() => result.current.onSeekPointerDown(pointer(150)));
    expect(video.currentTime).toBe(25);
    expect(setCurrentTime).toHaveBeenLastCalledWith(25);
    expect(result.current.seeking).toBe(true);
    act(() => { window.dispatchEvent(Object.assign(new MouseEvent("pointermove", { clientX: 400 }), { pointerId: 1 })); });
    expect(video.currentTime).toBe(100);
    act(() => { window.dispatchEvent(Object.assign(new MouseEvent("pointerup"), { pointerId: 1 })); });
    expect(result.current.seeking).toBe(false);
    act(() => { window.dispatchEvent(new MouseEvent("pointermove", { clientX: 100 })); });
    expect(video.currentTime).toBe(100);
  });

  it("does not seek before the length is known", () => {
    const { result, video } = setup(0);
    act(() => result.current.onSeekPointerDown(pointer(150)));
    expect(video.currentTime).toBe(0);
  });

  it("tracks the hover position and drops it on leaving, unless a drag is on", () => {
    const { result } = setup();
    act(() => result.current.onSeekAreaMouseMove({ clientX: 200 } as React.MouseEvent));
    expect(result.current.hoverRatio).toBe(0.5);
    act(() => result.current.onSeekAreaMouseLeave());
    expect(result.current.hoverRatio).toBeNull();
    act(() => result.current.onSeekPointerDown(pointer(250)));
    act(() => result.current.onSeekAreaMouseLeave());
    expect(result.current.hoverRatio).toBe(0.75);
  });

  it("tells where a drag began and ended once the bar is let go", () => {
    const video = document.createElement("video");
    const videoRef = { current: video };
    const onSeekEnd = vi.fn();
    const { result } = renderHook(() => useSeekBar({ videoRef, duration: 100, setCurrentTime: vi.fn(), onSeekEnd }));
    const bar = document.createElement("div");
    bar.getBoundingClientRect = () => ({ left: 0, width: 100 }) as DOMRect;
    result.current.seekBarRef.current = bar;
    video.currentTime = 10;
    act(() => result.current.onSeekPointerDown(pointer(50)));
    act(() => { window.dispatchEvent(Object.assign(new MouseEvent("pointermove", { clientX: 80 }), { pointerId: 1 })); });
    expect(onSeekEnd).not.toHaveBeenCalled();
    act(() => { window.dispatchEvent(Object.assign(new MouseEvent("pointerup"), { pointerId: 1 })); });
    expect(onSeekEnd).toHaveBeenCalledExactlyOnceWith(10, 80);
  });
});
