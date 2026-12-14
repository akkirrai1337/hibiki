// @vitest-environment jsdom
// Pins the Media Session the PiP window and media keys read: the names, and ±15s on the track buttons.
import { cleanup, renderHook } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { useMediaSession } from "./useMediaSession";

const handlers = new Map<string, (() => void) | null>();
beforeEach(() => {
  handlers.clear();
  vi.stubGlobal("MediaMetadata", class { constructor(public init: unknown) {} });
  Object.defineProperty(navigator, "mediaSession", {
    configurable: true,
    value: { metadata: null, setActionHandler: (action: string, handler: (() => void) | null) => handlers.set(action, handler) },
  });
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  Reflect.deleteProperty(navigator, "mediaSession");
});

describe("useMediaSession", () => {
  it("names the episode and the title, and clears them when the player goes", () => {
    const { unmount } = renderHook(() => useMediaSession({ videoRef: { current: document.createElement("video") }, title: "Show", episodeLabel: "Episode 3" }));
    expect((navigator.mediaSession.metadata as unknown as { init: unknown }).init).toEqual({ title: "Episode 3", artist: "Show" });
    unmount();
    expect(navigator.mediaSession.metadata).toBeNull();
  });

  it("puts ±15s on the previous/next track buttons and takes every handler off on unmount", () => {
    const video = document.createElement("video");
    Object.defineProperty(video, "duration", { configurable: true, value: 100 });
    video.currentTime = 50;
    const { unmount } = renderHook(() => useMediaSession({ videoRef: { current: video }, title: "Show", episodeLabel: "" }));
    handlers.get("nexttrack")!();
    expect(video.currentTime).toBe(65);
    handlers.get("previoustrack")!();
    handlers.get("previoustrack")!();
    expect(video.currentTime).toBe(35);
    unmount();
    expect([...handlers.values()].every((handler) => handler === null)).toBe(true);
  });
});
