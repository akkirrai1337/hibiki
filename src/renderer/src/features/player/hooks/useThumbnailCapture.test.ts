// @vitest-environment jsdom
// Pins when the player takes a frame for the history page, and when it must not.
import { cleanup, renderHook } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { PlayerLink } from "@shared/types";
import { useThumbnailCapture } from "./useThumbnailCapture";

const player = vi.hoisted(() => ({ captureFrame: vi.fn() }));
vi.mock("@/lib/hibiki", () => ({ hibiki: { player } }));
vi.mock("@/lib/log", () => ({ log: { debug: vi.fn(), info: vi.fn(), warn: vi.fn(), error: vi.fn() } }));
import { log } from "@/lib/log";

class FakeVideo extends EventTarget {
  isConnected = true;
  readyState = 4;
  seeking = false;
  paused = false;
  currentTime = 0;
  rect = { x: 10, y: 20, width: 640, height: 360 };
  getBoundingClientRect() { return this.rect; }
  count = 0;
  override addEventListener(type: string, fn: EventListenerOrEventListenerObject) { this.count += 1; super.addEventListener(type, fn); }
  override removeEventListener(type: string, fn: EventListenerOrEventListenerObject) { this.count -= 1; super.removeEventListener(type, fn); }
}

const link = { url: "https://cdn.example/a.m3u8" } as unknown as PlayerLink;

function setup(opts: { video?: FakeVideo | null; onCaptureThumbnail?: ((dataUrl: string) => void) | undefined; withCallback?: boolean } = {}) {
  const video = opts.video === undefined ? new FakeVideo() : opts.video;
  const onCaptureThumbnail = opts.withCallback === false ? undefined : (opts.onCaptureThumbnail ?? vi.fn());
  const hook = renderHook(() => useThumbnailCapture({ videoRef: { current: video as unknown as HTMLVideoElement | null }, link, onCaptureThumbnail }));
  return { video, onCaptureThumbnail: onCaptureThumbnail as ReturnType<typeof vi.fn> | undefined, ...hook };
}
const flush = () => vi.advanceTimersByTimeAsync(0);

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(1_000_000);
  player.captureFrame.mockReset().mockResolvedValue("data:image/jpeg;base64,AAA");
  vi.mocked(log.warn).mockClear();
  Object.defineProperty(document, "hidden", { configurable: true, get: () => false });
});
afterEach(() => {
  // No `globals` in this project: testing-library does not unmount between tests by itself.
  cleanup();
  vi.useRealTimers();
  Reflect.deleteProperty(document, "hidden");
});

describe("when it takes a frame", () => {
  it("every five seconds, with the video's rectangle", async () => {
    const { onCaptureThumbnail } = setup();
    await vi.advanceTimersByTimeAsync(4_999);
    expect(player.captureFrame).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(1);
    expect(player.captureFrame).toHaveBeenCalledWith({ x: 10, y: 20, width: 640, height: 360 });
    expect(onCaptureThumbnail).toHaveBeenCalledWith("data:image/jpeg;base64,AAA", 0);
  });

  it("on playing, seeked and pause", async () => {
    const { video } = setup();
    for (const type of ["playing", "seeked", "pause"]) {
      vi.setSystemTime(Date.now() + 3_000);
      video!.dispatchEvent(new Event(type));
      await flush();
    }
    expect(player.captureFrame).toHaveBeenCalledTimes(3);
  });

  it("not more often than every two seconds", async () => {
    const { video } = setup();
    video!.dispatchEvent(new Event("pause"));
    await flush();
    vi.setSystemTime(Date.now() + 1_999);
    video!.dispatchEvent(new Event("pause"));
    await flush();
    expect(player.captureFrame).toHaveBeenCalledTimes(1);
    vi.setSystemTime(Date.now() + 1);
    video!.dispatchEvent(new Event("pause"));
    await flush();
    expect(player.captureFrame).toHaveBeenCalledTimes(2);
  });

  it("not while a capture is still in flight", async () => {
    let finish!: (url: string) => void;
    player.captureFrame.mockImplementation(() => new Promise<string>((resolve) => { finish = resolve; }));
    const { video, onCaptureThumbnail } = setup();
    video!.dispatchEvent(new Event("pause"));
    vi.setSystemTime(Date.now() + 5_000);
    video!.dispatchEvent(new Event("pause"));
    expect(player.captureFrame).toHaveBeenCalledTimes(1);
    finish("data:late");
    await flush();
    expect(onCaptureThumbnail).toHaveBeenCalledWith("data:late", 0);
    vi.setSystemTime(Date.now() + 5_000);
    video!.dispatchEvent(new Event("pause"));
    expect(player.captureFrame).toHaveBeenCalledTimes(2);
  });
});

describe("when it must not", () => {
  const frozenCases: [string, (video: FakeVideo) => void][] = [
    ["the frame is not ready", (v) => { v.readyState = 1; }],
    ["the video is seeking", (v) => { v.seeking = true; }],
    ["the video left the page", (v) => { v.isConnected = false; }],
    ["the video has no size", (v) => { v.rect = { x: 0, y: 0, width: 0, height: 360 }; }],
  ];
  for (const [name, apply] of frozenCases) {
    it(`while ${name}`, async () => {
      const video = new FakeVideo();
      apply(video);
      setup({ video });
      video.dispatchEvent(new Event("pause"));
      await vi.advanceTimersByTimeAsync(10_000);
      expect(player.captureFrame).not.toHaveBeenCalled();
    });
  }

  it("while the window is hidden", async () => {
    Object.defineProperty(document, "hidden", { configurable: true, get: () => true });
    const { video } = setup();
    video!.dispatchEvent(new Event("pause"));
    await vi.advanceTimersByTimeAsync(10_000);
    expect(player.captureFrame).not.toHaveBeenCalled();
  });

  it("when nobody wants the picture", async () => {
    const { video } = setup({ withCallback: false });
    video!.dispatchEvent(new Event("pause"));
    await vi.advanceTimersByTimeAsync(10_000);
    expect(player.captureFrame).not.toHaveBeenCalled();
  });

  it("and does nothing without a video element", async () => {
    setup({ video: null });
    await vi.advanceTimersByTimeAsync(10_000);
    expect(player.captureFrame).not.toHaveBeenCalled();
  });
});

describe("the result", () => {
  it("an empty answer is not passed on", async () => {
    player.captureFrame.mockResolvedValue("");
    const { video, onCaptureThumbnail } = setup();
    video!.dispatchEvent(new Event("pause"));
    await flush();
    expect(onCaptureThumbnail).not.toHaveBeenCalled();
  });

  it("a failed capture is logged and the next one still happens", async () => {
    player.captureFrame.mockRejectedValueOnce(new Error("no surface"));
    const { video, onCaptureThumbnail } = setup();
    video!.dispatchEvent(new Event("pause"));
    await flush();
    expect(log.warn).toHaveBeenCalledWith("player:video", "thumbnail capture failed:", expect.any(Error));
    vi.setSystemTime(Date.now() + 3_000);
    video!.dispatchEvent(new Event("pause"));
    await flush();
    expect(onCaptureThumbnail).toHaveBeenCalledTimes(1);
  });

  it("a late answer after the player is gone, or after the video left the page, is dropped", async () => {
    let finish!: (url: string) => void;
    player.captureFrame.mockImplementation(() => new Promise<string>((resolve) => { finish = resolve; }));
    const a = setup();
    a.video!.dispatchEvent(new Event("pause"));
    a.unmount();
    finish("data:late");
    await flush();
    expect(a.onCaptureThumbnail).not.toHaveBeenCalled();

    const b = setup();
    b.video!.dispatchEvent(new Event("pause"));
    b.video!.isConnected = false;
    finish("data:late");
    await flush();
    expect(b.onCaptureThumbnail).not.toHaveBeenCalled();
  });
});

describe("lifecycle", () => {
  it("takes its listeners and its timer away with the player", async () => {
    const { video, unmount } = setup();
    expect(video!.count).toBe(3);
    unmount();
    expect(video!.count).toBe(0);
    expect(vi.getTimerCount()).toBe(0);
    video!.dispatchEvent(new Event("pause"));
    await vi.advanceTimersByTimeAsync(10_000);
    expect(player.captureFrame).not.toHaveBeenCalled();
  });
});

describe("a paused picture", () => {
  it("is taken once, and again only after it has changed", async () => {
    const { video, onCaptureThumbnail } = setup();
    video!.paused = true;
    video!.currentTime = 12;
    video!.dispatchEvent(new Event("pause"));
    await flush();
    await vi.advanceTimersByTimeAsync(30_000);
    expect(player.captureFrame).toHaveBeenCalledTimes(1);
    expect(onCaptureThumbnail).toHaveBeenCalledTimes(1);

    video!.currentTime = 40;
    video!.dispatchEvent(new Event("seeked"));
    await flush();
    expect(player.captureFrame).toHaveBeenCalledTimes(2);
  });

  it("is tried again when the frame could not be had", async () => {
    player.captureFrame.mockResolvedValueOnce(null);
    const { video, onCaptureThumbnail } = setup();
    video!.paused = true;
    await vi.advanceTimersByTimeAsync(10_000);
    expect(player.captureFrame).toHaveBeenCalledTimes(2);
    expect(onCaptureThumbnail).toHaveBeenCalledTimes(1);
  });
});
