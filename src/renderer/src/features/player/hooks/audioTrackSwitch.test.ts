// @vitest-environment jsdom
// Another audio track of the same video (Re:ANIME and other Aniyomi sources): the two links share their
// `url` and differ in `audioUrl` alone. The menu, the stream setup and the element's events run together
// here, since each of them decides by itself whether the stream has changed.
import { act, cleanup, renderHook } from "@testing-library/react";
import { useRef, useState } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { PlayerLink } from "@shared/types";

const fake = vi.hoisted(() => {
  class FakeHls {
    static instances: FakeHls[] = [];
    static isSupported() { return true; }
    static DefaultConfig = { loader: class {} };
    static Events = new Proxy({}, { get: (_target, name) => String(name) });
    static ErrorTypes = {};
    static ErrorDetails = {};
    levels = [];
    audioTracks = [];
    on = vi.fn();
    off = vi.fn();
    loadSource = vi.fn();
    attachMedia = vi.fn();
    destroy = vi.fn();
    config: { startPosition: number };
    constructor(config: { startPosition: number }) { this.config = config; FakeHls.instances.push(this); }
  }
  const native = {
    load: vi.fn(async (_options: Record<string, unknown>) => {}), stop: vi.fn(async () => {}), setPaused: vi.fn(async () => {}), seek: vi.fn(async () => {}),
    setSpeed: vi.fn(async () => {}), setVolume: vi.fn(async () => {}), setStableVolume: vi.fn(async () => {}), setBuffer: vi.fn(async () => {}),
    setAudioTrack: vi.fn(async () => {}), setView: vi.fn(async () => {}), renew: vi.fn(async () => {}), statistics: vi.fn(async () => ({})),
    onEvent: () => () => {},
  };
  return { FakeHls, native, master: vi.fn((_video: string, _audio: string) => "#EXTM3U") };
});
vi.mock("hls.js", () => ({ default: fake.FakeHls }));
vi.mock("@/lib/hibiki", () => ({
  hibiki: { player: { native: fake.native, registerHeaders: async () => "s", registerHeaderOrigin: async () => {}, unregisterHeaders: async () => {} } },
}));
vi.mock("@/lib/log", () => ({ log: { debug: vi.fn(), info: vi.fn(), warn: vi.fn(), error: vi.fn() } }));
vi.mock("@/lib/hlsSeparateAudio", () => ({ separateAudioMaster: fake.master, syntheticManifestLoader: (base: unknown) => base }));
vi.mock("../playbackHealth", () => ({ startPlaybackHealthMonitor: () => () => {} }));
import type { PendingSourceSwitch, PlaybackTrace } from "../types";
import { useLinkSelection } from "./useLinkSelection";
import { useStreamSource } from "./useStreamSource";
import { useVideoEvents } from "./useVideoEvents";

const base = { url: "https://cdn.example/video.m3u8", type: "DIRECT_HLS", playerName: "HD-1", quality: "1080p" };
const japanese = { ...base, audioUrl: "https://cdn.example/ja.m3u8", audioTrack: "Native" } as PlayerLink;
const english = { ...base, audioUrl: "https://cdn.example/en.m3u8", audioTrack: "English" } as PlayerLink;
const links = [japanese, english];
const noop = () => {};

async function open({ native = false, paused = false } = {}) {
  const video = document.createElement("video");
  let isPaused = paused;
  let time = 0;
  const play = vi.fn(async () => { isPaused = false; });
  if (!native) {
    Object.defineProperties(video, {
      paused: { get: () => isPaused },
      duration: { get: () => 1400 },
      currentTime: { get: () => time, set: (value: number) => { time = value; } },
    });
    video.play = play;
    video.pause = () => { isPaused = true; };
    video.load = noop;
  }
  const onSelectLink = vi.fn();
  const hook = renderHook(() => {
    const [link, setLink] = useState(japanese);
    const [switchingSource, setSwitchingSource] = useState(false);
    const videoRef = useRef<HTMLVideoElement | null>(video);
    const pendingSourceSwitchRef = useRef<PendingSourceSwitch | null>(null);
    const frozenDisplayRef = useRef<{ time: number; duration: number } | null>(null);
    const retryPositionMsRef = useRef<number | null>(null);
    const playbackTraceRef = useRef<PlaybackTrace | null>(null);
    const playbackStartedAtRef = useRef(0);
    const firstFrameLoggedRef = useRef(false);
    const playbackTimeoutRef = useRef<number | null>(null);
    const elementOwnsSourceRef = useRef(false);
    const loadActivityRef = useRef(null);
    const [fail] = useState(() => () => false);
    const shared = {
      videoRef, link, pendingSourceSwitchRef, frozenDisplayRef, retryPositionMsRef, playbackTraceRef, playbackStartedAtRef, firstFrameLoggedRef,
      playbackTimeoutRef, elementOwnsSourceRef, loadActivityRef, armPlaybackTimeout: noop, setBuffering: noop, setSwitchingSource,
      setPlaybackError: noop, reportPlaybackFailure: fail,
    };
    const menu = useLinkSelection({
      ...shared, availableLinks: links, onSelectLink: (next) => { onSelectLink(next); setLink(next); }, sourceSwitching: false, switchingSource,
      currentTime: 0, duration: 1400, playing: true, setSettingsOpen: noop,
    });
    useStreamSource({
      ...shared, native, playbackRetryKey: 0, setHlsAudio: noop, hlsInstanceRef: useRef(null), startPositionMsRef: useRef(60_000),
      preferredAudioTrackRef: useRef(null), refreshStreamRef: useRef(undefined),
    });
    useVideoEvents({
      ...shared, startPositionMs: 60_000, playbackSpeed: 1, autoPlayNextEpisode: false, checkActiveSegment: noop, setStoredVolume: noop,
      setDuration: noop, setCurrentTime: noop, setBuffered: noop, setPlaying: noop, setVolume: noop, setMuted: noop,
    });
    return { menu, switchingSource, pending: pendingSourceSwitchRef, frozen: frozenDisplayRef };
  });
  const starts = () => (native ? fake.native.load.mock.calls.length : fake.FakeHls.instances.length);
  await vi.waitFor(() => expect(starts()).toBe(1));
  return { ...hook, video, play, onSelectLink, starts };
}

beforeEach(() => { fake.FakeHls.instances = []; vi.clearAllMocks(); });
afterEach(() => cleanup());

describe("picking another audio track of the same video", () => {
  it("plays the picked track", async () => {
    const { result, onSelectLink, starts } = await open();
    expect(result.current.menu.audioTrackValues).toEqual(["Native", "English"]);
    act(() => result.current.menu.selectAudioTrack("English"));
    expect(onSelectLink).toHaveBeenCalledWith(english);
    await vi.waitFor(() => expect(starts()).toBe(2));
    expect(fake.master).toHaveBeenLastCalledWith(english.url, english.audioUrl);
    expect(result.current.menu.shownAudioTrack).toBe("English");
  });

  it("goes on from the place it was at, not from the saved progress", async () => {
    const { result, video, starts } = await open();
    video.currentTime = 300;
    act(() => result.current.menu.selectAudioTrack("English"));
    await vi.waitFor(() => expect(starts()).toBe(2));
    expect(fake.FakeHls.instances[1].config.startPosition).toBe(300);
    video.currentTime = 0;
    act(() => { video.dispatchEvent(new Event("loadedmetadata")); });
    expect(video.currentTime).toBe(300);
  });

  it.each([false, true])("finishes the switch, paused before it: %s", async (paused) => {
    const { result, video, play, starts } = await open({ paused });
    act(() => result.current.menu.selectAudioTrack("English"));
    await vi.waitFor(() => expect(starts()).toBe(2));
    expect(result.current.switchingSource).toBe(true);
    await act(async () => { video.dispatchEvent(new Event("canplay")); });
    expect(result.current.switchingSource).toBe(false);
    expect(result.current.pending.current).toBeNull();
    expect(result.current.frozen.current).toBeNull();
    expect(play).toHaveBeenCalledTimes(paused ? 0 : 1);
    expect(video.paused).toBe(paused);
  });

  it("keeps the original position and play state when switching back before the new audio loads", async () => {
    const { result, video, starts } = await open();
    video.currentTime = 300;
    act(() => result.current.menu.selectAudioTrack("English"));
    await vi.waitFor(() => expect(starts()).toBe(2));
    // The old media was detached. The new stream has no metadata or canplay event yet.
    video.currentTime = 0;
    act(() => result.current.menu.selectAudioTrack("Native"));
    await vi.waitFor(() => expect(starts()).toBe(3));
    await act(async () => {
      video.dispatchEvent(new Event("loadedmetadata"));
      video.dispatchEvent(new Event("canplay"));
    });
    expect({ time: video.currentTime, paused: video.paused }).toEqual({ time: 300, paused: false });
  });

  it("does the same on mpv", async () => {
    const { result, video, starts } = await open({ native: true });
    video.currentTime = 300;
    act(() => result.current.menu.selectAudioTrack("English"));
    await vi.waitFor(() => expect(starts()).toBe(2));
    expect(fake.native.load.mock.lastCall![0]).toMatchObject({ url: english.url, audioUrl: english.audioUrl, start: 300 });
  });

  it("the track already playing is not started again", async () => {
    const { result, onSelectLink } = await open();
    act(() => result.current.menu.selectAudioTrack("Native"));
    expect(onSelectLink).not.toHaveBeenCalled();
    expect(result.current.switchingSource).toBe(false);
  });
});
