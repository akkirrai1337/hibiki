// @vitest-environment jsdom
// Pins the phone's pinch: what two fingers do to the picture (fill, zoom, fit), the chip that says so,
// the saved fill choice, the bars crop, and what a new episode or a turning screen resets.
import { act, cleanup, renderHook } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { FILL_VIEW, FIT_VIEW, pinchView, viewTransform } from "@/lib/pinchZoom";
import { usePinchZoom, type PinchZoomInput } from "./usePinchZoom";

const mobile = vi.hoisted(() => ({ value: true }));
vi.mock("@/lib/mobile", () => ({ get isMobile() { return mobile.value; } }));
const letterbox = vi.hoisted(() => ({ readBars: vi.fn(), barsCropScale: vi.fn(() => 1.2) }));
vi.mock("@/lib/letterbox", () => letterbox);
// The real store persists to localStorage when it is created; this one is just the part the hook reads.
const prefs = vi.hoisted(() => {
  const setVideoFill = vi.fn((fill: boolean) => { state.videoFill = fill; });
  const state = { videoFill: false, setVideoFill };
  const store = Object.assign((select: (s: typeof state) => unknown) => select(state), {
    getState: () => state,
    setState: (patch: Partial<typeof state>) => Object.assign(state, patch),
  });
  return { store, setVideoFill };
});
vi.mock("@/stores/playerPrefsStore", () => ({ usePlayerPrefsStore: prefs.store }));
import { usePlayerPrefsStore } from "@/stores/playerPrefsStore";

const touches = (a: [number, number], b?: [number, number]) => ({ touches: [a, ...(b ? [b] : [])].map(([clientX, clientY]) => ({ clientX, clientY })) }) as never;

function setup(overrides: Partial<PinchZoomInput> = {}, videoProps: Record<string, unknown> = {}) {
  const video = { style: { transform: "" }, paused: false, videoWidth: 1920, videoHeight: 1080, ...videoProps } as unknown as HTMLVideoElement;
  const container = {
    clientWidth: 800, clientHeight: 400,
    getBoundingClientRect: () => ({ left: 0, top: 0, width: 800, height: 400 }),
  } as unknown as HTMLDivElement;
  const input: PinchZoomInput = { videoRef: { current: video }, containerRef: { current: container }, linkUrl: "https://a", endPointerHold: vi.fn(), ...overrides };
  const hook = renderHook((props: PinchZoomInput) => usePinchZoom(props), { initialProps: input });
  return { video, container, input, ...hook };
}
/** Two fingers 100px apart around the centre of the 800x400 player. */
const apart = (distance: number): ReturnType<typeof touches> => touches([400 - distance / 2, 200], [400 + distance / 2, 200]);

beforeEach(() => {
  vi.useFakeTimers();
  mobile.value = true;
  letterbox.readBars.mockReset();
  letterbox.barsCropScale.mockReset().mockReturnValue(1.2);
  usePlayerPrefsStore.setState({ videoFill: false });
  prefs.setVideoFill.mockClear();
});
afterEach(() => {
  // No `globals` in this project: testing-library does not unmount between tests by itself.
  cleanup();
  vi.useRealTimers();
});

describe("the starting picture", () => {
  it("is the whole picture, or the filled one when that was chosen", () => {
    expect(setup().video.style.transform).toBe("");
    usePlayerPrefsStore.setState({ videoFill: true });
    const { result } = setup();
    expect(result.current.videoFill).toBe(true);
  });

  it("a filled picture is scaled by the bars crop once it is known", () => {
    usePlayerPrefsStore.setState({ videoFill: true });
    letterbox.readBars.mockReturnValue({ x: 0.05, y: 0 });
    const { video } = setup();
    vi.advanceTimersByTime(2500);
    expect(video.style.transform).toBe("");
    vi.advanceTimersByTime(2500);
    expect(letterbox.barsCropScale).toHaveBeenCalledWith({ x: 0.05, y: 0 }, 1920, 1080, 800, 400);
    expect(video.style.transform).toBe(viewTransform(FILL_VIEW, 1.2));
  });

  it("bars are read from a playing picture only, and are trusted when two readings agree", () => {
    usePlayerPrefsStore.setState({ videoFill: true });
    letterbox.readBars.mockReturnValueOnce({ x: 0.05, y: 0 }).mockReturnValueOnce({ x: 0.2, y: 0 }).mockReturnValue({ x: 0.2, y: 0.001 });
    const { video } = setup();
    vi.advanceTimersByTime(2500 * 2);
    expect(letterbox.barsCropScale).not.toHaveBeenCalled();
    vi.advanceTimersByTime(2500);
    expect(letterbox.barsCropScale).toHaveBeenCalledTimes(1);
    vi.advanceTimersByTime(10_000);
    expect(letterbox.readBars).toHaveBeenCalledTimes(3);
    expect(video.style.transform).toBe(viewTransform(FILL_VIEW, 1.2));
  });

  it("a paused picture, or one with no readable bars, is not read", () => {
    usePlayerPrefsStore.setState({ videoFill: true });
    setup({}, { paused: true });
    vi.advanceTimersByTime(20_000);
    expect(letterbox.readBars).not.toHaveBeenCalled();
    letterbox.readBars.mockReturnValue(null);
    setup();
    vi.advanceTimersByTime(20_000);
    expect(letterbox.barsCropScale).not.toHaveBeenCalled();
  });

  it("is not read at all when the picture is not filled, or off the phone", () => {
    setup();
    mobile.value = false;
    usePlayerPrefsStore.setState({ videoFill: true });
    setup();
    vi.advanceTimersByTime(20_000);
    expect(letterbox.readBars).not.toHaveBeenCalled();
  });

  it("reading stops with the player", () => {
    usePlayerPrefsStore.setState({ videoFill: true });
    letterbox.readBars.mockReturnValue(null);
    const { unmount } = setup();
    unmount();
    vi.advanceTimersByTime(20_000);
    expect(letterbox.readBars).not.toHaveBeenCalled();
  });
});

describe("two fingers", () => {
  it("fingers a little apart fill the screen, and the choice is kept", () => {
    const { result, video } = setup();
    act(() => { result.current.onPinchStart(apart(100)); });
    act(() => { result.current.onPinchMove(apart(120)); });
    expect(usePlayerPrefsStore.getState().videoFill).toBe(true);
    expect(video.style.transform).toBe(viewTransform(FILL_VIEW, 1));
    expect(result.current.zoomNotice).toMatchObject({ kind: "fill" });
  });

  it("well apart zoom in under the fingers", () => {
    const { result, video } = setup();
    act(() => { result.current.onPinchStart(apart(100)); });
    act(() => { result.current.onPinchMove(apart(300)); });
    const expected = pinchView(FIT_VIEW, 3, { x: 0, y: 0 }, { x: 0, y: 0 }, 800, 400, 1);
    expect(video.style.transform).toBe(viewTransform(expected, 1));
    expect(result.current.zoomNotice).toMatchObject({ kind: "zoom" });
    expect(result.current.zoomNotice!.scale).toBeCloseTo(expected.scale);
  });

  it("the picture follows the fingers' middle, measured from the player's centre", () => {
    const { result, video } = setup();
    act(() => { result.current.onPinchStart(touches([450, 250], [550, 250])); });
    act(() => { result.current.onPinchMove(touches([400, 250], [600, 250])); });
    const expected = pinchView(FIT_VIEW, 2, { x: 100, y: 50 }, { x: 100, y: 50 }, 800, 400, 1);
    expect(video.style.transform).toBe(viewTransform(expected, 1));
  });

  it("the bars crop is part of the pinch", () => {
    usePlayerPrefsStore.setState({ videoFill: true });
    letterbox.readBars.mockReturnValue({ x: 0.05, y: 0 });
    const { result, video } = setup();
    vi.advanceTimersByTime(5000);
    act(() => { result.current.onPinchStart(apart(100)); });
    act(() => { result.current.onPinchMove(apart(200)); });
    const expected = pinchView(FILL_VIEW, 2, { x: 0, y: 0 }, { x: 0, y: 0 }, 800, 400, 1.2);
    expect(video.style.transform).toBe(viewTransform(expected, 1.2));
  });

  it("the bars crop widens how far the zoomed picture may be moved", () => {
    usePlayerPrefsStore.setState({ videoFill: true });
    letterbox.readBars.mockReturnValue({ x: 0.05, y: 0 });
    const { result, video } = setup();
    vi.advanceTimersByTime(5000);
    act(() => { result.current.onPinchStart(touches([450, 200], [550, 200])); });
    act(() => { result.current.onPinchMove(touches([900, 200], [1100, 200])); });
    const expected = pinchView(FILL_VIEW, 2, { x: 100, y: 0 }, { x: 600, y: 0 }, 800, 400, 1.2);
    const plain = pinchView(FILL_VIEW, 2, { x: 100, y: 0 }, { x: 600, y: 0 }, 800, 400, 1);
    expect(expected.x).not.toBe(plain.x);
    expect(video.style.transform).toBe(viewTransform(pinchView(FILL_VIEW, 2, { x: 100, y: 0 }, { x: 600, y: 0 }, 800, 400, 1.2), 1.2));
  });

  it("the fill choice is saved when it changes, not on every move", () => {
    const { result } = setup();
    act(() => { result.current.onPinchStart(apart(100)); });
    act(() => { result.current.onPinchMove(apart(120)); });
    act(() => { result.current.onPinchMove(apart(125)); });
    act(() => { result.current.onPinchMove(apart(300)); });
    expect(prefs.setVideoFill).toHaveBeenCalledTimes(1);
    expect(prefs.setVideoFill).toHaveBeenCalledWith(true);
  });

  it("together go back to the whole picture", () => {
    usePlayerPrefsStore.setState({ videoFill: true });
    const { result, video } = setup();
    act(() => { result.current.onPinchStart(apart(100)); });
    act(() => { result.current.onPinchMove(apart(60)); });
    expect(usePlayerPrefsStore.getState().videoFill).toBe(false);
    expect(video.style.transform).toBe("");
    expect(result.current.zoomNotice).toMatchObject({ kind: "fit" });
  });

  it("the first finger's press no longer goes on to a hold", () => {
    const { result, input } = setup();
    act(() => { result.current.onPinchStart(apart(100)); });
    expect(input.endPointerHold).toHaveBeenCalledTimes(1);
  });

  it("one finger starts nothing, and moves nothing", () => {
    const { result, input, video } = setup();
    act(() => { result.current.onPinchStart(touches([100, 100])); });
    act(() => { result.current.onPinchMove(touches([200, 100])); });
    expect(input.endPointerHold).not.toHaveBeenCalled();
    expect(video.style.transform).toBe("");
    expect(usePlayerPrefsStore.getState().videoFill).toBe(false);
  });

  it("a move without a start, with a third finger, or from fingers on the same spot does nothing", () => {
    const a = setup();
    act(() => { a.result.current.onPinchMove(apart(300)); });
    expect(a.video.style.transform).toBe("");
    const b = setup();
    act(() => { b.result.current.onPinchStart(apart(100)); });
    act(() => { b.result.current.onPinchMove({ touches: [{ clientX: 100, clientY: 200 }, { clientX: 700, clientY: 200 }, { clientX: 400, clientY: 100 }] } as never); });
    expect(b.video.style.transform).toBe("");
    const c = setup();
    act(() => { c.result.current.onPinchStart(touches([400, 200], [400, 200])); });
    act(() => { c.result.current.onPinchMove(apart(300)); });
    expect(c.video.style.transform).toBe("");
  });

  it("ending with one finger left finishes the pinch; with two still down it does not", () => {
    const { result, video } = setup();
    act(() => { result.current.onPinchStart(apart(100)); });
    act(() => { result.current.onPinchEnd(apart(100)); });
    act(() => { result.current.onPinchMove(apart(300)); });
    expect(video.style.transform).not.toBe("");
    act(() => { result.current.onPinchEnd(touches([400, 200])); });
    const before = video.style.transform;
    act(() => { result.current.onPinchMove(apart(100)); });
    expect(video.style.transform).toBe(before);
  });
});

describe("the chip", () => {
  it("is shown for 1.2 seconds", () => {
    const { result } = setup();
    act(() => { result.current.onPinchStart(apart(100)); });
    act(() => { result.current.onPinchMove(apart(120)); });
    expect(result.current.zoomNotice).not.toBeNull();
    act(() => { vi.advanceTimersByTime(1199); });
    expect(result.current.zoomNotice).not.toBeNull();
    act(() => { vi.advanceTimersByTime(1); });
    expect(result.current.zoomNotice).toBeNull();
  });

  it("while zooming updates a tenth at a time, keeping its id", () => {
    const { result } = setup();
    act(() => { result.current.onPinchStart(apart(100)); });
    act(() => { result.current.onPinchMove(apart(200)); });
    const first = result.current.zoomNotice!;
    expect(first.kind).toBe("zoom");
    vi.setSystemTime(Date.now() + 50);
    act(() => { result.current.onPinchMove(apart(201)); });
    expect(result.current.zoomNotice).toBe(first);
    act(() => { result.current.onPinchMove(apart(260)); });
    expect(result.current.zoomNotice!.scale).toBeGreaterThan(first.scale);
    expect(result.current.zoomNotice!.id).toBe(first.id);
  });

  it("a further change restarts the time it is shown for", () => {
    const { result } = setup();
    act(() => { result.current.onPinchStart(apart(100)); });
    act(() => { result.current.onPinchMove(apart(200)); });
    act(() => { vi.advanceTimersByTime(1000); });
    act(() => { result.current.onPinchMove(apart(300)); });
    act(() => { vi.advanceTimersByTime(1000); });
    expect(result.current.zoomNotice).not.toBeNull();
    act(() => { vi.advanceTimersByTime(200); });
    expect(result.current.zoomNotice).toBeNull();
  });

  it("a change of kind is a new chip", () => {
    const { result } = setup();
    act(() => { result.current.onPinchStart(apart(100)); });
    act(() => { result.current.onPinchMove(apart(200)); });
    const zoom = result.current.zoomNotice!;
    vi.setSystemTime(Date.now() + 50);
    act(() => { result.current.onPinchMove(apart(120)); });
    expect(result.current.zoomNotice!.kind).toBe("fill");
    expect(result.current.zoomNotice!.id).not.toBe(zoom.id);
  });
});

describe("when the picture's own state changes", () => {
  it("a new episode forgets the bars it had read", () => {
    usePlayerPrefsStore.setState({ videoFill: true });
    letterbox.readBars.mockReturnValue({ x: 0.05, y: 0 });
    const { video, input, rerender } = setup();
    vi.advanceTimersByTime(5000);
    expect(video.style.transform).toBe(viewTransform(FILL_VIEW, 1.2));
    letterbox.readBars.mockReturnValue(null);
    rerender({ ...input, linkUrl: "https://b" });
    expect(video.style.transform).toBe("");
  });

  it("choosing fill starts reading the bars, and choosing fit stops", () => {
    letterbox.readBars.mockReturnValue(null);
    const { input, rerender } = setup();
    vi.advanceTimersByTime(10_000);
    expect(letterbox.readBars).not.toHaveBeenCalled();
    usePlayerPrefsStore.setState({ videoFill: true });
    rerender({ ...input });
    vi.advanceTimersByTime(2500);
    expect(letterbox.readBars).toHaveBeenCalledTimes(1);
    usePlayerPrefsStore.setState({ videoFill: false });
    rerender({ ...input });
    vi.advanceTimersByTime(10_000);
    expect(letterbox.readBars).toHaveBeenCalledTimes(1);
  });
});

describe("a new episode, a turning screen", () => {
  it("a new episode goes back to the plain picture, no zoom left over", () => {
    const { result, video, input, rerender } = setup();
    act(() => { result.current.onPinchStart(apart(100)); });
    act(() => { result.current.onPinchMove(apart(300)); });
    expect(video.style.transform).not.toBe("");
    usePlayerPrefsStore.setState({ videoFill: true });
    rerender({ ...input, linkUrl: "https://b" });
    expect(video.style.transform).toBe(viewTransform(FILL_VIEW, 1));
  });

  it("turning the screen drops a zoom, but leaves a plain fill alone", () => {
    const { result, video } = setup();
    act(() => { result.current.onPinchStart(apart(100)); });
    act(() => { result.current.onPinchMove(apart(300)); });
    expect(video.style.transform).toContain("translate");
    act(() => { window.dispatchEvent(new Event("resize")); });
    expect(video.style.transform).toBe(viewTransform(FILL_VIEW, 1));
    video.style.transform = "marker";
    act(() => { window.dispatchEvent(new Event("resize")); });
    expect(video.style.transform).toBe("marker");
  });

  it("the resize listener goes with the player", () => {
    const { unmount, video, result } = setup();
    act(() => { result.current.onPinchStart(apart(100)); });
    act(() => { result.current.onPinchMove(apart(300)); });
    unmount();
    video.style.transform = "marker";
    window.dispatchEvent(new Event("resize"));
    expect(video.style.transform).toBe("marker");
  });
});
