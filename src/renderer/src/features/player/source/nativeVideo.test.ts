// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { NativePlayer, NativePlayerEvent } from "@shared/nativePlayer";
import { FILL_VIEW } from "@/lib/pinchZoom";
import { nativeVideoOf, SEE_THROUGH, showView, takeOverVideo, wholeBars, type NativeStart } from "./nativeVideo";

type Body = NativePlayerEvent extends infer E ? (E extends unknown ? Omit<E, "load"> : never) : never;

function setup(start: Partial<NativeStart> = {}) {
  const player = new Proxy({}, {
    get: (target: Record<string, unknown>, name: string) => (name === "attach" ? target.attach : (target[name] ??= vi.fn(async () => ({})))),
  }) as unknown as { [K in keyof NativePlayer]: ReturnType<typeof vi.fn> };
  const box = document.createElement("div");
  const video = document.createElement("video");
  box.append(video);
  document.body.append(box);
  const events: string[] = [];
  for (const name of ["play", "pause", "playing", "waiting", "canplay", "loadedmetadata", "loadeddata", "seeking", "seeked", "ended", "timeupdate", "emptied"]) {
    video.addEventListener(name, () => events.push(name));
  }
  const native = takeOverVideo(video, player as unknown as NativePlayer, "x", { position: 0, paused: false, speed: 1, volume: 1, muted: false, ...start });
  const say = (event: Body) => native.handle({ load: 1, ...event } as NativePlayerEvent);
  const begin = (position = 0) => {
    say({ type: "loaded", duration: 1400, audioTracks: [] });
    say({ type: "restart", position });
    events.length = 0;
  };
  return { player, video, box, events, native, say, begin };
}

beforeEach(() => void vi.useFakeTimers());
afterEach(() => { vi.useRealTimers(); document.body.replaceChildren(); });

describe("where the element shows mpv's picture", () => {
  const session = { playbackState: "none", setPositionState: vi.fn() };
  beforeEach(() => {
    vi.stubGlobal("navigator", Object.assign(Object.create(navigator), { mediaSession: session }));
    URL.createObjectURL = () => "blob:silence";
    vi.spyOn(HTMLMediaElement.prototype, "play").mockResolvedValue();
    vi.spyOn(HTMLMediaElement.prototype, "pause").mockReturnValue();
  });
  afterEach(() => { vi.unstubAllGlobals(); vi.restoreAllMocks(); });

  function setupOnPage() {
    const video = document.createElement("video");
    document.body.append(video);
    const detach = vi.fn();
    const player = new Proxy({ attach: vi.fn(() => detach) } as Record<string, unknown>, { get: (target, name: string) => (target[name] ??= vi.fn(async () => ({}))) });
    const take = () => takeOverVideo(video, player as unknown as NativePlayer, "x", { position: 0, paused: false, speed: 1, volume: 1, muted: false });
    return { video, detach, take, attach: player.attach as ReturnType<typeof vi.fn> };
  }

  it("moves the picture as any other, and hides nothing behind the page", () => {
    const { video, take } = setupOnPage();
    const native = take();
    expect(video.hasAttribute(SEE_THROUGH)).toBe(false);
    showView(video, { ...FILL_VIEW, scale: 2 }, 1, { width: 100, height: 100 });
    expect(video.style.transform).not.toBe("");
    native.release();
  });

  it("keeps the last picture for the next stream, and lets go when none follows", async () => {
    const { take, detach, attach } = setupOnPage();
    take().release();
    const next = take();
    await Promise.resolve();
    expect(detach).not.toHaveBeenCalled();
    expect(attach).toHaveBeenCalledTimes(2);
    next.release();
    await Promise.resolve();
    expect(detach).toHaveBeenCalledOnce();
  });

  it("tells the system whether it plays", () => {
    const { video, take } = setupOnPage();
    const native = take();
    native.handle({ load: 1, type: "loaded", duration: 1400, audioTracks: [] });
    native.handle({ load: 1, type: "restart", position: 0 });
    expect(session.playbackState).toBe("playing");
    expect(session.setPositionState).toHaveBeenLastCalledWith({ duration: 1400, playbackRate: 1, position: 0 });
    video.pause();
    expect(session.playbackState).toBe("paused");
    native.release();
    expect(session.playbackState).toBe("none");
  });
});

describe("takeOverVideo", () => {
  it("tells of a start as the element would", () => {
    const { video, events, say } = setup({ position: 60 });
    expect(video.paused).toBe(false);
    say({ type: "loaded", duration: 1400, audioTracks: [] });
    expect(video.duration).toBe(1400);
    // The player seeks to where it was told to start: mpv is on its way there already.
    video.currentTime = 60;
    say({ type: "restart", position: 60 });
    expect(events).toEqual(["loadedmetadata", "loadeddata", "play", "timeupdate", "canplay", "playing"]);
    expect(video.readyState).toBe(4);
    expect(video.currentTime).toBeCloseTo(60, 0);
  });

  it("runs on between reports, at its speed, and stands still paused", () => {
    const { video, begin, say, player } = setup({ speed: 2 });
    begin();
    say({ type: "time", position: 10, buffered: 50 });
    vi.advanceTimersByTime(200);
    expect(video.currentTime).toBeCloseTo(10.4, 1);
    video.pause();
    vi.advanceTimersByTime(5000);
    expect(video.currentTime).toBeCloseTo(10.4, 1);
    expect(player.setPaused).toHaveBeenLastCalledWith({ value: true });
    expect(video.buffered.end(0)).toBe(50);
  });

  it("seeks at once, and is where it was told until mpv gets there", () => {
    const { video, events, begin, say, player } = setup();
    begin();
    video.currentTime = 700;
    expect(player.seek).toHaveBeenCalledWith({ position: 700 });
    expect(video.seeking).toBe(true);
    say({ type: "time", position: 3, buffered: 40 });
    say({ type: "restart", position: 3 });
    expect(video.currentTime).toBe(700);
    expect(video.seeking).toBe(true);
    vi.advanceTimersByTime(300);
    expect(events).toContain("waiting");
    vi.advanceTimersByTime(300);
    say({ type: "restart", position: 700 });
    expect(video.seeking).toBe(false);
    expect(events.slice(-4)).toEqual(["seeked", "timeupdate", "canplay", "playing"]);
  });

  it("knows after a seek only what is loaded there", () => {
    const { video, begin, say } = setup();
    begin();
    say({ type: "time", position: 1, buffered: 1100 });
    video.currentTime = 1200;
    say({ type: "time", position: 1, buffered: 1100 });
    vi.advanceTimersByTime(500);
    say({ type: "restart", position: 1200 });
    say({ type: "time", position: 1200, buffered: 1206 });
    expect([video.buffered.start(0), video.buffered.end(0)]).toEqual([1200, 1206]);
    video.currentTime = 200;
    vi.advanceTimersByTime(500);
    say({ type: "restart", position: 200 });
    say({ type: "time", position: 200, buffered: 208 });
    expect([video.buffered.start(0), video.buffered.end(0)]).toEqual([200, 208]);
  });

  it("is not taken back to loading by a report that comes late", () => {
    const { video, say } = setup();
    say({ type: "restart", position: 0 });
    say({ type: "loaded", duration: 1400, audioTracks: [] });
    expect(video.readyState).toBe(4);
  });

  it("waits and goes on with the buffer", () => {
    const { video, events, begin, say } = setup();
    begin();
    say({ type: "buffering", value: true });
    expect(video.readyState).toBe(2);
    say({ type: "buffering", value: false });
    expect(events).toEqual(["waiting", "canplay", "playing"]);
  });

  it("ends once, paused, and plays again from the start", async () => {
    const { video, events, begin, say, player } = setup();
    begin();
    say({ type: "ended", position: 1399.9 });
    say({ type: "ended", position: 1399.9 });
    expect(events).toEqual(["timeupdate", "pause", "ended"]);
    expect(video.ended).toBe(true);
    await video.play();
    expect(player.seek).toHaveBeenCalledWith({ position: 0 });
    expect(video.paused).toBe(false);
  });

  it("follows a pause the system made", () => {
    const { video, events, begin, say } = setup();
    begin();
    say({ type: "paused" });
    expect(video.paused).toBe(true);
    say({ type: "resumed" });
    expect(events).toEqual(["pause", "play", "playing"]);
  });

  it("lets the page be seen through, and gives everything back", () => {
    const { video, box, native, begin } = setup();
    begin();
    expect(box.hasAttribute(SEE_THROUGH)).toBe(true);
    expect(document.documentElement.hasAttribute(SEE_THROUGH)).toBe(true);
    native.release();
    expect(document.querySelector(`[${SEE_THROUGH}]`)).toBeNull();
    expect(nativeVideoOf(video)).toBeNull();
    expect(video.paused).toBe(true);
    expect(Object.keys(Object.getOwnPropertyDescriptors(video))).not.toContain("currentTime");
  });

  it("moves the picture by its own size", () => {
    const { video, say, player } = setup();
    say({ type: "size", width: 1600, height: 900 });
    showView(video, { ...FILL_VIEW, scale: 2, x: 100, y: -50 }, 1, { width: 1000, height: 450 });
    expect(player.setView).toHaveBeenLastCalledWith({ fill: true, scale: 2, panX: 100 / 2000, panY: -50 / 1125 });
    expect(video.style.transform).toBe("");
  });
});

it("reads bars of the whole picture from the part on screen", () => {
  expect(wholeBars({ x: 0.02, y: 0 }, [0, 0.1, 1, 0.8])).toEqual({ x: 0.02, y: 0 });
  expect(wholeBars({ x: 0, y: 0.05 }, [0, 0.1, 1, 0.8]).y).toBeCloseTo(0.14);
});
