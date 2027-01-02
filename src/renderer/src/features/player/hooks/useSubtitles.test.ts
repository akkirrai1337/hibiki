// @vitest-environment jsdom
// Pins the behaviour of useSubtitles as it was when it lived inside VideoPlayer: what the picker
// lists, what selecting does to the <track> elements, how the timing shift moves cues, which
// lines are on screen, and what gets logged / cleaned up. No real <video>: a small fake stands in.
import { act, cleanup, renderHook, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { PlayerLink } from "@shared/types";
import { clampSubtitleDelay } from "@/lib/subtitleDelay";
import { useSubtitles } from "./useSubtitles";

vi.mock("@/lib/hibiki", () => ({
  hibiki: { player: { registerHeaders: vi.fn(), unregisterHeaders: vi.fn() } },
}));
vi.mock("@/lib/log", () => ({
  log: { debug: vi.fn(), info: vi.fn(), warn: vi.fn(), error: vi.fn() },
}));
import { log } from "@/lib/log";

const VTT = "WEBVTT\n\n00:00:01.000 --> 00:00:03.000\nHello\n";
const SRT = "1\n00:00:01,000 --> 00:00:03,000\nHello\n";

interface FakeCue { startTime: number; endTime: number; text: string }
interface FakeTrack {
  mode: string;
  cues: FakeCue[];
  listeners: Map<string, Set<() => void>>;
  addEventListener: (type: string, fn: () => void) => void;
  removeEventListener: (type: string, fn: () => void) => void;
  fire: (type: string) => void;
}

function fakeTrack(cues: FakeCue[] = []): FakeTrack {
  const listeners = new Map<string, Set<() => void>>();
  return {
    mode: "disabled",
    cues,
    listeners,
    addEventListener: (type, fn) => { (listeners.get(type) ?? listeners.set(type, new Set()).get(type)!).add(fn); },
    removeEventListener: (type, fn) => { listeners.get(type)?.delete(fn); },
    fire: (type) => listeners.get(type)?.forEach((fn) => fn()),
  };
}

/** A <video> with `tracks.length` text tracks, in the DOM order the hook matches them by. */
function fakeVideo(tracks: FakeTrack[]) {
  const elements = tracks.map((track) => ({
    track,
    readyState: 0,
    addEventListener: vi.fn(),
    removeEventListener: vi.fn(),
  }));
  const videoListeners = new Map<string, Set<() => void>>();
  return {
    currentTime: 0,
    textTracks: tracks,
    querySelectorAll: () => elements,
    addEventListener: (type: string, fn: () => void) => { (videoListeners.get(type) ?? videoListeners.set(type, new Set()).get(type)!).add(fn); },
    removeEventListener: (type: string, fn: () => void) => { videoListeners.get(type)?.delete(fn); },
  };
}

function linkWith(...urls: string[]): PlayerLink {
  return { url: "https://cdn.example/video.m3u8", subtitles: urls.map((url, i) => ({ url, label: `Track ${i + 1}`, language: i === 0 ? "en" : "ru" })) } as unknown as PlayerLink;
}

function mockFetch(bodies: Record<string, { ok?: boolean; status?: number; text: string }>) {
  vi.stubGlobal("fetch", vi.fn(async (url: string) => {
    const entry = bodies[url];
    if (!entry) throw new Error(`unexpected fetch ${url}`);
    return {
      ok: entry.ok ?? true,
      status: entry.status ?? 200,
      headers: { get: () => null },
      text: async () => entry.text,
    };
  }));
}

function render(initialLink: PlayerLink | undefined, video = fakeVideo([])) {
  const videoRef = { current: video as unknown as HTMLVideoElement };
  const hook = renderHook(({ link }: { link: PlayerLink | undefined }) => useSubtitles({ link, videoRef }), { initialProps: { link: initialLink } });
  return { ...hook, video };
}

let blobCounter = 0;
beforeEach(() => {
  blobCounter = 0;
  // jsdom has neither, so there is nothing to spy on: install them.
  URL.createObjectURL = vi.fn(() => `blob:test-${blobCounter++}`);
  URL.revokeObjectURL = vi.fn();
  vi.mocked(log.info).mockClear();
  vi.mocked(log.warn).mockClear();
  vi.mocked(log.error).mockClear();
});
afterEach(() => {
  cleanup(); // no `globals` in this project: testing-library does not unmount between tests by itself
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

const trackId = (url: string, index = 1) => "source:" + JSON.stringify([url, "Track " + index, index === 1 ? "en" : "ru"]);

describe("useSubtitles: the list", () => {
  it("starts empty with nothing selected", () => {
    const { result } = render(undefined);
    expect(result.current.subtitleOptions).toEqual([]);
    expect(result.current.selectedSubtitleId).toBeNull();
    expect(result.current.activeSubtitleLines).toEqual([]);
  });

  it("lists a source's tracks, in order, as WebVTT blobs keyed by track identity", async () => {
    mockFetch({ "https://s/a.vtt": { text: VTT }, "https://s/b.srt": { text: SRT } });
    const { result } = render(linkWith("https://s/a.vtt", "https://s/b.srt"));
    await waitFor(() => expect(result.current.subtitleOptions).toHaveLength(2));
    expect(result.current.subtitleOptions.map((o) => [o.id, o.label, o.language])).toEqual([
      [trackId("https://s/a.vtt"), "Track 1", "en"],
      [trackId("https://s/b.srt", 2), "Track 2", "ru"],
    ]);
    expect(result.current.subtitleOptions.every((o) => o.url.startsWith("blob:test-"))).toBe(true);
    expect(log.info).toHaveBeenCalledWith("player:sub", expect.stringContaining("subtitles ready: 2/2"));
  });

  it("leaves out a track that is not a subtitle file and says why in the log", async () => {
    mockFetch({ "https://s/ok.vtt": { text: VTT }, "https://s/page.html": { text: "<html>not a subtitle</html>" } });
    const { result } = render(linkWith("https://s/ok.vtt", "https://s/page.html"));
    await waitFor(() => expect(result.current.subtitleOptions).toHaveLength(1));
    expect(result.current.subtitleOptions[0]?.id).toBe(trackId("https://s/ok.vtt"));
    expect(log.error).toHaveBeenCalledWith("player:sub", expect.stringContaining('"Track 2" failed to load/convert'), expect.stringContaining("not a subtitle file"));
    expect(log.info).toHaveBeenCalledWith("player:sub", expect.stringContaining("subtitles ready: 1/2"));
  });

  it("leaves out a track the server refuses", async () => {
    mockFetch({ "https://s/a.vtt": { ok: false, status: 403, text: "" } });
    const { result } = render(linkWith("https://s/a.vtt"));
    await waitFor(() => expect(log.error).toHaveBeenCalled());
    expect(result.current.subtitleOptions).toEqual([]);
    expect(log.error).toHaveBeenCalledWith("player:sub", expect.stringContaining("failed to load/convert"), expect.stringContaining("HTTP 403"));
  });

  it("revokes a source track's blob when the link changes", async () => {
    mockFetch({ "https://s/a.vtt": { text: VTT } });
    const { result, rerender } = render(linkWith("https://s/a.vtt"));
    await waitFor(() => expect(result.current.subtitleOptions).toHaveLength(1));
    const blob = result.current.subtitleOptions[0].url;
    rerender({ link: undefined });
    expect(URL.revokeObjectURL).toHaveBeenCalledWith(blob);
    await waitFor(() => expect(result.current.subtitleOptions).toEqual([]));
  });
});

describe("useSubtitles: a file the user adds", () => {
  const file = (name: string, text: string) => ({ name, text: async () => text }) as unknown as File;

  it("is added to the list and selected at once, labelled without its extension", async () => {
    const { result } = render(undefined);
    await act(async () => { await result.current.addCustomSubtitleFile(file("Episode 1.en.srt", SRT)); });
    expect(result.current.subtitleOptions).toHaveLength(1);
    const [option] = result.current.subtitleOptions;
    expect(option.id).toMatch(/^custom:/);
    expect(option.label).toBe("Episode 1.en");
    expect(result.current.selectedSubtitleId).toBe(option.id);
  });

  it("adds nothing and logs when the file cannot be read", async () => {
    const { result } = render(undefined);
    const broken = { name: "x.srt", text: async () => { throw new Error("disk gone"); } } as unknown as File;
    await act(async () => { await result.current.addCustomSubtitleFile(broken); });
    expect(result.current.subtitleOptions).toEqual([]);
    expect(result.current.selectedSubtitleId).toBeNull();
    expect(log.error).toHaveBeenCalledWith("player:sub", 'failed to load local subtitle "x.srt":', "disk gone");
  });

  it("survives a link change, and is revoked only when the player goes away", async () => {
    mockFetch({ "https://s/a.vtt": { text: VTT } });
    const { result, rerender, unmount } = render(undefined);
    await act(async () => { await result.current.addCustomSubtitleFile(file("mine.srt", SRT)); });
    const id = result.current.selectedSubtitleId!;
    const blob = result.current.subtitleOptions[0].url;
    rerender({ link: linkWith("https://s/a.vtt") });
    await waitFor(() => expect(result.current.subtitleOptions).toHaveLength(2));
    expect(result.current.selectedSubtitleId).toBe(id);
    expect(URL.revokeObjectURL).not.toHaveBeenCalledWith(blob);
    unmount();
    expect(URL.revokeObjectURL).toHaveBeenCalledWith(blob);
  });
});

describe("useSubtitles: selection", () => {
  it("drops the pick when its track disappears with a link change", async () => {
    mockFetch({ "https://s/a.vtt": { text: VTT } });
    const { result, rerender } = render(linkWith("https://s/a.vtt"));
    await waitFor(() => expect(result.current.subtitleOptions).toHaveLength(1));
    act(() => result.current.setSelectedSubtitleId(trackId("https://s/a.vtt")));
    expect(result.current.selectedSubtitleId).toBe(trackId("https://s/a.vtt"));
    rerender({ link: linkWith() });
    await waitFor(() => expect(result.current.selectedSubtitleId).toBeNull());
  });

  it("turns the picked <track> to hidden and every other one off", async () => {
    mockFetch({ "https://s/a.vtt": { text: VTT }, "https://s/b.vtt": { text: VTT } });
    const tracks = [fakeTrack(), fakeTrack()];
    const { result } = render(linkWith("https://s/a.vtt", "https://s/b.vtt"), fakeVideo(tracks));
    await waitFor(() => expect(result.current.subtitleOptions).toHaveLength(2));
    expect(tracks.map((t) => t.mode)).toEqual(["disabled", "disabled"]);
    act(() => result.current.setSelectedSubtitleId(trackId("https://s/b.vtt", 2)));
    expect(tracks.map((t) => t.mode)).toEqual(["disabled", "hidden"]);
    act(() => result.current.setSelectedSubtitleId(trackId("https://s/a.vtt")));
    expect(tracks.map((t) => t.mode)).toEqual(["hidden", "disabled"]);
    act(() => result.current.setSelectedSubtitleId(null));
    expect(tracks.map((t) => t.mode)).toEqual(["disabled", "disabled"]);
  });

  it("logs which track was turned on and off", async () => {
    mockFetch({ "https://s/a.vtt": { text: VTT } });
    const { result } = render(linkWith("https://s/a.vtt"), fakeVideo([fakeTrack()]));
    await waitFor(() => expect(result.current.subtitleOptions).toHaveLength(1));
    act(() => result.current.setSelectedSubtitleId(trackId("https://s/a.vtt")));
    expect(log.info).toHaveBeenCalledWith("player:sub", 'subtitles on: "Track 1"');
    act(() => result.current.setSelectedSubtitleId(null));
    expect(log.info).toHaveBeenCalledWith("player:sub", "subtitles off");
  });
});

describe("useSubtitles: timing", () => {
  it("does nothing with no track selected", () => {
    const { result } = render(undefined);
    act(() => result.current.changeSubtitleDelay(500));
    expect(result.current.selectedSubtitleDelay).toBe(0);
    expect(result.current.subtitleDelayNotice).toBeNull();
  });

  async function withSelectedTrack() {
    mockFetch({ "https://s/a.vtt": { text: VTT } });
    const track = fakeTrack([{ startTime: 1, endTime: 3, text: "Hello" }]);
    const rendered = render(linkWith("https://s/a.vtt"), fakeVideo([track]));
    await waitFor(() => expect(rendered.result.current.subtitleOptions).toHaveLength(1));
    act(() => rendered.result.current.setSelectedSubtitleId(trackId("https://s/a.vtt")));
    return { ...rendered, track };
  }

  it("accumulates steps, resets on null and clamps", async () => {
    const { result } = await withSelectedTrack();
    act(() => result.current.changeSubtitleDelay(100));
    act(() => result.current.changeSubtitleDelay(100));
    expect(result.current.selectedSubtitleDelay).toBe(200);
    expect(result.current.subtitleDelayNotice?.ms).toBe(200);
    act(() => result.current.changeSubtitleDelay(-500));
    expect(result.current.selectedSubtitleDelay).toBe(-300);
    act(() => result.current.changeSubtitleDelay(null));
    expect(result.current.selectedSubtitleDelay).toBe(0);
    act(() => result.current.changeSubtitleDelay(1e12));
    expect(result.current.selectedSubtitleDelay).toBe(clampSubtitleDelay(1e12));
  });

  it("keeps the shift per track", async () => {
    mockFetch({ "https://s/a.vtt": { text: VTT }, "https://s/b.vtt": { text: VTT } });
    const { result } = render(linkWith("https://s/a.vtt", "https://s/b.vtt"), fakeVideo([fakeTrack(), fakeTrack()]));
    await waitFor(() => expect(result.current.subtitleOptions).toHaveLength(2));
    act(() => result.current.setSelectedSubtitleId(trackId("https://s/a.vtt")));
    act(() => result.current.changeSubtitleDelay(500));
    act(() => result.current.setSelectedSubtitleId(trackId("https://s/b.vtt", 2)));
    expect(result.current.selectedSubtitleDelay).toBe(0);
    act(() => result.current.setSelectedSubtitleId(trackId("https://s/a.vtt")));
    expect(result.current.selectedSubtitleDelay).toBe(500);
  });

  it("moves the loaded cues by the difference only", async () => {
    const { result, track } = await withSelectedTrack();
    act(() => result.current.changeSubtitleDelay(500));
    expect(track.cues[0].startTime).toBeCloseTo(1.5);
    expect(track.cues[0].endTime).toBeCloseTo(3.5);
    act(() => result.current.changeSubtitleDelay(100));
    expect(track.cues[0].startTime).toBeCloseTo(1.6);
    act(() => result.current.changeSubtitleDelay(null));
    expect(track.cues[0].startTime).toBeCloseTo(1);
    expect(track.cues[0].endTime).toBeCloseTo(3);
  });
});

describe("useSubtitles: lines on screen", () => {
  it("shows the cues covering the current time, markup stripped, and follows cuechange and seeks", async () => {
    mockFetch({ "https://s/a.vtt": { text: VTT } });
    const track = fakeTrack([
      { startTime: 1, endTime: 3, text: "<i>Hello</i>" },
      { startTime: 2, endTime: 4, text: "World" },
      { startTime: 5, endTime: 6, text: "Later" },
    ]);
    const video = fakeVideo([track]);
    const { result } = render(linkWith("https://s/a.vtt"), video);
    await waitFor(() => expect(result.current.subtitleOptions).toHaveLength(1));
    video.currentTime = 2.5;
    act(() => result.current.setSelectedSubtitleId(trackId("https://s/a.vtt")));
    expect(result.current.activeSubtitleLines).toEqual(["Hello", "World"]);
    video.currentTime = 3.5;
    act(() => track.fire("cuechange"));
    expect(result.current.activeSubtitleLines).toEqual(["World"]);
    video.currentTime = 5.5;
    act(() => track.fire("cuechange"));
    expect(result.current.activeSubtitleLines).toEqual(["Later"]);
    video.currentTime = 4.5;
    act(() => track.fire("cuechange"));
    expect(result.current.activeSubtitleLines).toEqual([]);
  });

  it("clears the lines when the track is turned off", async () => {
    mockFetch({ "https://s/a.vtt": { text: VTT } });
    const track = fakeTrack([{ startTime: 0, endTime: 10, text: "Always" }]);
    const { result } = render(linkWith("https://s/a.vtt"), fakeVideo([track]));
    await waitFor(() => expect(result.current.subtitleOptions).toHaveLength(1));
    act(() => result.current.setSelectedSubtitleId(trackId("https://s/a.vtt")));
    expect(result.current.activeSubtitleLines).toEqual(["Always"]);
    act(() => result.current.setSelectedSubtitleId(null));
    expect(result.current.activeSubtitleLines).toEqual([]);
  });
});
