// @vitest-environment jsdom
// Pins the startup timeout (wait while bytes arrive, move on to a fallback, or say it failed) and the
// bookkeeping of a failure the parent answers with another link.
import { act, cleanup, renderHook } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { TFunction } from "i18next";
import type { PlayerLink } from "@shared/types";
import type { PendingSourceSwitch, PlaybackTrace } from "../types";
import { usePlaybackRecovery } from "./usePlaybackRecovery";

vi.mock("@/lib/log", () => ({ log: { debug: vi.fn(), info: vi.fn(), warn: vi.fn(), error: vi.fn() } }));

const TIMEOUT_MS = 15_000;
const t = ((key: string) => key) as unknown as TFunction;
const link = { url: "https://cdn.example/a.m3u8", type: "DIRECT_HLS" } as PlayerLink;

function setup(onFailure?: (link: PlayerLink, reason: string) => boolean) {
  const video = document.createElement("video");
  const pause = vi.spyOn(video, "pause").mockImplementation(() => undefined);
  const refs = {
    playbackFailureRef: { current: onFailure },
    playbackTraceRef: { current: null as PlaybackTrace | null },
    pendingSourceSwitchRef: { current: null as PendingSourceSwitch | null },
    frozenDisplayRef: { current: null as { time: number; duration: number } | null },
  };
  const setPlaybackError = vi.fn();
  const setBuffering = vi.fn();
  const setSwitchingSource = vi.fn();
  const hook = renderHook(() => usePlaybackRecovery({ videoRef: { current: video }, link, t, ...refs, setPlaybackError, setBuffering, setSwitchingSource }));
  return { video, pause, refs, setPlaybackError, setBuffering, setSwitchingSource, ...hook };
}

beforeEach(() => vi.useFakeTimers());
afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

describe("usePlaybackRecovery: the load timeout", () => {
  it("says it timed out when a stream gives nothing and there is no fallback", () => {
    const { result, setPlaybackError, setBuffering } = setup();
    act(() => result.current.armPlaybackTimeout("startup"));
    act(() => { vi.advanceTimersByTime(TIMEOUT_MS - 1); });
    expect(setPlaybackError).not.toHaveBeenCalled();
    act(() => { vi.advanceTimersByTime(1); });
    expect(setPlaybackError).toHaveBeenCalledWith("common.playbackTimeout");
    expect(setBuffering).toHaveBeenCalledWith(false);
    expect(result.current.playbackTimeoutRef.current).toBeNull();
  });

  it("keeps waiting while bytes still arrive", () => {
    const { result, setPlaybackError } = setup();
    let bytes = 0;
    result.current.loadActivityRef.current = { bytes: () => bytes } as never;
    act(() => result.current.armPlaybackTimeout("startup"));
    bytes = 1024;
    act(() => { vi.advanceTimersByTime(TIMEOUT_MS); });
    expect(setPlaybackError).not.toHaveBeenCalled();
    act(() => { vi.advanceTimersByTime(TIMEOUT_MS); });
    expect(setPlaybackError).toHaveBeenCalledWith("common.playbackTimeout");
  });

  it("gives up on a stream that trickles for a minute with nothing more to play, in mid-episode too", () => {
    const onFailure = vi.fn(() => true);
    const { result, video } = setup(onFailure);
    vi.spyOn(video, "paused", "get").mockReturnValue(false);
    let bytes = 0;
    result.current.loadActivityRef.current = { bytes: () => (bytes += 1024) } as never;
    act(() => result.current.armPlaybackTimeout("buffering"));
    act(() => { vi.advanceTimersByTime(TIMEOUT_MS * 4 - 1); });
    expect(onFailure).not.toHaveBeenCalled();
    act(() => { vi.advanceTimersByTime(1); });
    expect(onFailure).toHaveBeenCalledWith(link, "playback starved");
  });

  it("goes on waiting for a slow stream whose buffer still grows", () => {
    const onFailure = vi.fn(() => true);
    const { result, video } = setup(onFailure);
    vi.spyOn(video, "paused", "get").mockReturnValue(false);
    let bytes = 0;
    result.current.loadActivityRef.current = { bytes: () => (bytes += 1024) } as never;
    Object.defineProperty(video, "buffered", { get: () => ({ length: 1, end: () => Date.now() / 60_000 }) });
    act(() => result.current.armPlaybackTimeout("buffering"));
    act(() => { vi.advanceTimersByTime(TIMEOUT_MS * 10); });
    expect(onFailure).not.toHaveBeenCalled();
  });

  it("moves a stalled startup on to the parent's fallback instead of failing", () => {
    const onFailure = vi.fn(() => true);
    const { result, setPlaybackError, setSwitchingSource, pause, refs } = setup(onFailure);
    act(() => result.current.armPlaybackTimeout("startup"));
    act(() => { vi.advanceTimersByTime(TIMEOUT_MS); });
    expect(onFailure).toHaveBeenCalledWith(link, "playback startup timeout");
    expect(setPlaybackError).not.toHaveBeenCalled();
    expect(setSwitchingSource).toHaveBeenCalledWith(true);
    expect(pause).toHaveBeenCalled();
    expect(refs.pendingSourceSwitchRef.current).toMatchObject({ fromUrl: link.url });
  });

  it("re-arming replaces the earlier timer", () => {
    const { result, setPlaybackError } = setup();
    act(() => result.current.armPlaybackTimeout("startup"));
    act(() => { vi.advanceTimersByTime(TIMEOUT_MS - 1); });
    act(() => result.current.armPlaybackTimeout("buffering"));
    act(() => { vi.advanceTimersByTime(TIMEOUT_MS - 1); });
    expect(setPlaybackError).not.toHaveBeenCalled();
  });
});

describe("usePlaybackRecovery: reportPlaybackFailure", () => {
  it("does nothing more when the parent has no fallback", () => {
    const { result, setSwitchingSource, refs } = setup(() => false);
    expect(result.current.reportPlaybackFailure(link, "fatal")).toBe(false);
    expect(setSwitchingSource).not.toHaveBeenCalled();
    expect(refs.pendingSourceSwitchRef.current).toBeNull();
  });

  it("freezes the clock where the dead stream was and resumes there on the fallback", () => {
    const { result, video, refs } = setup(() => true);
    video.currentTime = 42;
    expect(result.current.reportPlaybackFailure(link, "fatal")).toBe(true);
    expect(refs.pendingSourceSwitchRef.current).toEqual({ fromUrl: link.url, position: 42, resume: false });
    expect(refs.frozenDisplayRef.current).toEqual({ time: 42, duration: 0 });
  });
});
