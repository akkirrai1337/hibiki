// @vitest-environment jsdom
// Pins the resume of a stream whose segments don't begin with a keyframe: which starts are left alone,
// which are made again a segment earlier, and how the position is reached from there.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { guardHlsStart, rangeFrom } from "./hlsStart";

const engine = { Events: { FRAG_BUFFERED: "fragBuffered", ERROR: "error" }, ErrorDetails: { FRAG_PARSING_ERROR: "fragParsingError" } };

function ranges(...list: [number, number][]): TimeRanges {
  return { length: list.length, start: (i) => list[i][0], end: (i) => list[i][1] };
}

function setup(from: number, target: number, audioTracks: { url?: string }[] = []) {
  const handlers = new Map<string, Set<(event: string, data: unknown) => void>>();
  const hls = {
    audioTracks,
    on: (event: string, fn: never) => { handlers.set(event, (handlers.get(event) ?? new Set()).add(fn)); },
    off: (event: string, fn: never) => { handlers.get(event)?.delete(fn); },
  };
  const video = document.createElement("video");
  const state = { currentTime: 0, buffered: ranges() };
  Object.defineProperty(video, "currentTime", { get: () => state.currentTime, set: (v: number) => { state.currentTime = v; } });
  Object.defineProperty(video, "buffered", { get: () => state.buffered });
  const onTooLate = vi.fn();
  const undo = guardHlsStart({ engine: engine as never, hls: hls as never, video, from, target, onTooLate });
  // oxlint-disable-next-line unicorn/no-useless-spread -- a copy: a listener may add or remove others meanwhile
  const emit = (event: string, data: unknown) => { for (const fn of [...(handlers.get(event) ?? [])]) fn(event, data); };
  return {
    state, video, onTooLate, undo,
    buffered(frag: { start: number; end: number; type?: string }, ...list: [number, number][]) {
      state.buffered = ranges(...list);
      emit("fragBuffered", { frag: { type: "main", ...frag } });
      vi.runAllTimers();
    },
    empty(start: number, type = "main") {
      emit("error", { fatal: false, details: "fragParsingError", frag: { type, start } });
      vi.runAllTimers();
    },
  };
}

beforeEach(() => { vi.useFakeTimers(); });
afterEach(() => { vi.useRealTimers(); });

describe("rangeFrom", () => {
  it("finds the range playback would use, past the ones that already ended", () => {
    expect(rangeFrom(ranges([0, 6], [15, 18]), 6.6)).toEqual({ start: 15, end: 18 });
    expect(rangeFrom(ranges([0, 6]), 6)).toBeNull();
  });
});

describe("the first try", () => {
  it("leaves a start with its position in the buffer alone", () => {
    const s = setup(8.5, 8.5);
    s.buffered({ start: 6, end: 12 }, [7.6, 12]);
    s.empty(12);
    expect(s.onTooLate).not.toHaveBeenCalled();
  });

  it("goes a segment back when the picture begins after the position", () => {
    const s = setup(6.57, 6.57);
    s.buffered({ start: 6.01, end: 12 }, [7.58, 12]);
    expect(s.onTooLate).toHaveBeenCalledExactlyOnceWith(5.51, expect.any(String));
  });

  it("goes a segment back when the segment has no keyframe", () => {
    const s = setup(25, 25);
    s.empty(24);
    expect(s.onTooLate).toHaveBeenCalledExactlyOnceWith(23.5, expect.any(String));
  });

  it("goes back for an fMP4 segment that left nothing in the buffer, but waits for a separate sound", () => {
    const s = setup(86, 86);
    s.buffered({ start: 84, end: 90 });
    expect(s.onTooLate).toHaveBeenCalledTimes(1);
    const apart = setup(86, 86, [{ url: "audio.m3u8" }]);
    apart.buffered({ start: 84, end: 90 });
    expect(apart.onTooLate).not.toHaveBeenCalled();
  });

  it("ignores the sound's segments, and a position moved by hand", () => {
    const s = setup(25, 25);
    s.empty(24, "audio");
    s.state.currentTime = 60;
    s.buffered({ start: 24, end: 30 }, [62, 66]);
    expect(s.onTooLate).not.toHaveBeenCalled();
  });
});

describe("an earlier start", () => {
  it("holds the element there, shows the keyframe, and reaches the position once it is loaded", () => {
    const s = setup(23.5, 25);
    s.state.currentTime = 25;
    s.video.playbackRate = 2.5;
    s.video.dispatchEvent(new Event("seeking"));
    expect(s.state.currentTime).toBe(23.5);
    s.buffered({ start: 18, end: 24 }, [23.8, 24]);
    expect(s.state.currentTime).toBe(23.8);
    expect(s.video.playbackRate).toBe(0);
    s.buffered({ start: 24, end: 30 }, [23.8, 30]);
    expect(s.state.currentTime).toBe(25);
    expect(s.video.playbackRate).toBe(2.5);
    expect(s.onTooLate).not.toHaveBeenCalled();
  });

  it("doesn't take the player's own seek for one by hand when the first segment beats its event", () => {
    const s = setup(3.5, 8.7);
    s.state.currentTime = 8.7;
    s.buffered({ start: 0, end: 4 }, [0.08, 3.9]);
    expect(s.state.currentTime).toBe(3.5);
    s.buffered({ start: 8, end: 12 }, [0.08, 12]);
    expect(s.state.currentTime).toBe(8.7);
  });

  it("goes back further while there is no keyframe, and stops at the first segment", () => {
    const s = setup(19.5, 25);
    s.empty(16);
    expect(s.onTooLate).toHaveBeenCalledWith(15.5, expect.any(String));
    const first = setup(0, 25);
    first.empty(0);
    expect(first.onTooLate).not.toHaveBeenCalled();
  });

  it("gives way to a seek by hand, and gives the speed back", () => {
    const s = setup(23.5, 25);
    s.buffered({ start: 18, end: 24 }, [23.8, 24]);
    s.state.currentTime = 60;
    s.buffered({ start: 60, end: 66 }, [23.8, 24], [60, 66]);
    expect(s.state.currentTime).toBe(60);
    expect(s.video.playbackRate).toBe(1);
  });

  it("does nothing once undone", () => {
    const s = setup(25, 25);
    s.undo();
    s.empty(24);
    expect(s.onTooLate).not.toHaveBeenCalled();
  });
});
