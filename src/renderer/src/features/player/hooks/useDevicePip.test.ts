// @vitest-environment jsdom
import { act, cleanup, renderHook } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import type { TFunction } from "i18next";
import type { PipAction } from "@shared/hibikiApi";
import type { PlayerLink } from "@shared/types";
import { useDevicePip } from "./useDevicePip";
import type { NativePlayer } from "@shared/nativePlayer";
import { takeOverVideo } from "../source/nativeVideo";

// The Android bridge sends changes only, with no replay for a new player.
const bridge = vi.hoisted(() => {
  const modes = new Set<(active: boolean) => void>();
  const actions = new Set<(action: PipAction) => void>();
  return {
    modes, actions,
    pip: {
      update: vi.fn(),
      enter: vi.fn(async () => true),
      onModeChange(callback: (active: boolean) => void) {
        modes.add(callback);
        return () => modes.delete(callback);
      },
      onAction(callback: (action: PipAction) => void) {
        actions.add(callback);
        return () => actions.delete(callback);
      },
    },
  };
});
vi.mock("@/lib/hibiki", () => ({ hibiki: { device: { pip: bridge.pip } } }));
vi.mock("@/lib/log", () => ({ log: { info: vi.fn() } }));

function player(nativeVideo?: HTMLVideoElement) {
  const video = nativeVideo ?? document.createElement("video");
  const pause = vi.fn();
  if (!nativeVideo) {
    Object.defineProperty(video, "paused", { value: false });
    video.pause = pause;
  }
  const onNextEpisode = vi.fn();
  const setControlsVisible = vi.fn();
  const link = { type: "DIRECT_HLS", url: "https://cdn.example/1.m3u8" } as PlayerLink;
  const hook = renderHook(() => useDevicePip({
    videoRef: { current: video }, hlsInstanceRef: { current: null }, link, unplayable: false,
    playing: true, buffering: false, onPrevEpisode: undefined, onNextEpisode,
    t: ((key: string) => key) as TFunction,
    setSettingsOpen: vi.fn(), setEpisodeListOpen: vi.fn(), setControlsVisible,
  }));
  return { ...hook, pause, onNextEpisode, setControlsVisible };
}

async function mode(active: boolean) {
  await act(async () => bridge.modes.forEach(notify => notify(active)));
}

afterEach(async () => {
  await mode(false);
  cleanup();
  vi.restoreAllMocks();
});

it("pauses when mode exit arrives before the document becomes hidden", async () => {
  const { pause } = player();
  await mode(true);
  await mode(false);
  vi.spyOn(document, "hidden", "get").mockReturnValue(true);
  document.dispatchEvent(new Event("visibilitychange"));
  expect(pause).toHaveBeenCalledOnce();
});

function backgroundPlayer() {
  const video = document.createElement("video");
  const setPaused = vi.fn(async () => {});
  const native = takeOverVideo(video, { setPaused } as unknown as NativePlayer, "android", {
    position: 10, paused: false, speed: 1, volume: 1, muted: false,
  });
  native.handle({ load: 1, type: "loaded", duration: 600, audioTracks: [] });
  native.handle({ load: 1, type: "restart", position: 10 });
  player(video);
  const hidden = vi.spyOn(document, "hidden", "get");
  const visibility = (offscreen: boolean) => {
    hidden.mockReturnValue(offscreen);
    document.dispatchEvent(new Event("visibilitychange"));
  };
  return { native, video, visibility, setPaused };
}

it("pauses mpv while hidden and resumes only after the ordinary return", () => {
  const { native, video, visibility, setPaused } = backgroundPlayer();
  try {
    visibility(true);
    expect(video.paused).toBe(true);
    visibility(false);
    expect(video.paused).toBe(false);
    expect(setPaused.mock.calls).toEqual([[{ value: true }], [{ value: false }]]);
  } finally { native.release(); }
});

it("keeps mpv paused if transient audio focus returns while hidden outside PiP", () => {
  const { native, video, visibility } = backgroundPlayer();
  try {
    native.handle({ load: 1, type: "paused" });
    visibility(true);
    expect(video.paused).toBe(true);
    native.handle({ load: 1, type: "resumed" });
    expect(video.paused).toBe(true);
  } finally { native.release(); }
});

it("keeps the PiP layout when the next episode remounts the player in the same window", async () => {
  const first = player();
  await mode(true);
  expect(first.result.current.pipActive).toBe(true);
  bridge.actions.forEach(notify => notify("next"));
  expect(first.onNextEpisode).toHaveBeenCalledOnce();
  first.unmount();
  const next = player();
  expect(next.result.current.pipActive).toBe(true);
});

it("pauses on closing PiP when the document becomes hidden before mode exit", async () => {
  const { pause } = player();
  await mode(true);
  vi.spyOn(document, "hidden", "get").mockReturnValue(true);
  document.dispatchEvent(new Event("visibilitychange"));
  expect(pause).not.toHaveBeenCalled();
  await mode(false);
  expect(pause).toHaveBeenCalledOnce();
});

it("keeps the controls visible when Android refuses entry", async () => {
  bridge.pip.enter.mockResolvedValueOnce(false);
  const { result, setControlsVisible } = player();
  await act(async () => result.current.enterPip());
  expect(setControlsVisible.mock.lastCall?.[0] ?? true).toBe(true);
});
