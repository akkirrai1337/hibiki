// @vitest-environment jsdom
// Pins when the history is told about a new frame: once the episode is left, not after every frame.
import { createElement, type ReactNode } from "react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, renderHook } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { useProgressAndPresence } from "./useProgressAndPresence";

const api = vi.hoisted(() => ({
  sources: { list: vi.fn(async () => []), reportPlayback: vi.fn(async (_source: string, _report: { videoId: string; watchedSeconds: number[] }) => true) },
  discord: { clearPresence: vi.fn(), updatePresence: vi.fn() },
  progress: { saveThumbnail: vi.fn(), upsert: vi.fn() },
}));
vi.mock("@/lib/hibiki", () => ({ hibiki: api }));
vi.mock("@/lib/log", () => ({ log: { debug: vi.fn(), info: vi.fn(), warn: vi.fn(), error: vi.fn() } }));
vi.mock("@/components/StreakBadge", () => ({ ACTIVITY_DAYS: 1 }));

const flush = () => new Promise<void>((resolve) => setTimeout(resolve, 0));

function setup(videoId?: string) {
  const client = new QueryClient();
  const invalidate = vi.spyOn(client, "invalidateQueries");
  const hook = renderHook((id: string | undefined) => useProgressAndPresence({
    sourceId: "s", animeId: "a", groupId: "g", episodeId: "e", episodeNumber: 1,
    link: id ? { url: "https://example.test/" + id, type: "DIRECT_MP4", videoId: id } : undefined,
    title: "T", dubName: null, posterUrl: null,
  }), { initialProps: videoId, wrapper: ({ children }: { children: ReactNode }) => createElement(QueryClientProvider, { client }, children) });
  const told = () => invalidate.mock.calls.filter(([filter]) => filter?.queryKey?.[0] === "recent-progress").length;
  return { ...hook, told };
}

beforeEach(() => { api.progress.saveThumbnail.mockReset().mockResolvedValue(undefined); });
afterEach(() => { cleanup(); vi.useRealTimers(); });

it("does not retry an older position over a successful exit save", async () => {
  vi.useFakeTimers();
  let fail!: () => void;
  api.progress.upsert.mockReset().mockResolvedValue(undefined).mockReturnValueOnce(
    new Promise<void>((_, reject) => { fail = () => reject(new Error("write failed")); }),
  );
  const { result, unmount } = setup();
  result.current.onProgress(30_000, 100_000);
  const visibility = vi.spyOn(document, "visibilityState", "get").mockReturnValue("hidden");
  document.dispatchEvent(new Event("visibilitychange"));
  visibility.mockRestore();
  result.current.onProgress(60_000, 100_000);
  unmount();
  fail();
  await vi.advanceTimersByTimeAsync(2500);
  expect(api.progress.upsert.mock.calls.map(([entry]) => entry.positionMs).at(-1)).toBe(60_000);
});

it("splits real playback at local midnight and saves the actual completion time", async () => {
  vi.useFakeTimers();
  api.progress.upsert.mockReset().mockResolvedValue(undefined);
  const midnight = new Date(2026, 11, 2).getTime();
  vi.setSystemTime(midnight - 500);
  const { result, unmount } = setup();
  result.current.onProgress(0, 1_000, true);
  vi.setSystemTime(midnight + 500);
  result.current.onProgress(1_000, 1_000, true);
  unmount();
  await vi.advanceTimersByTimeAsync(0);
  expect(api.progress.upsert).toHaveBeenCalledWith(expect.objectContaining({
    completedAt: midnight + 500,
    watchedByDay: [{ date: "2026-12-01", watchedMs: 500 }, { date: "2026-12-02", watchedMs: 500 }],
  }));
});

it("attributes each player's watched seconds to its own video id", () => {
  api.progress.upsert.mockReset().mockResolvedValue(undefined);
  api.sources.reportPlayback.mockClear();
  const { result, rerender, unmount } = setup("first");
  result.current.onProgress(1000, 100_000);
  result.current.onProgress(2000, 100_000);
  rerender("second");
  result.current.onProgress(50_000, 100_000);
  result.current.onProgress(51_000, 100_000);
  unmount();
  expect(api.sources.reportPlayback.mock.calls.map(([, report]) => [report.videoId, report.watchedSeconds]))
    .toEqual([["first", [1, 2]], ["second", [50, 51]]]);
});

it("saves every frame, and tells the history when the episode is left", async () => {
  const { result, unmount, told } = setup();
  result.current.onCaptureThumbnail("data:1");
  result.current.onCaptureThumbnail("data:2");
  await flush();
  expect(api.progress.saveThumbnail).toHaveBeenCalledTimes(2);
  expect(told()).toBe(0);
  unmount();
  expect(told()).toBe(1);
});

it("tells it again when a frame was still being saved at that moment", async () => {
  let saved!: () => void;
  api.progress.saveThumbnail.mockReturnValue(new Promise<void>((resolve) => { saved = resolve; }));
  const { result, unmount, told } = setup();
  result.current.onCaptureThumbnail("data:1");
  unmount();
  expect(told()).toBe(1);
  saved();
  await flush();
  expect(told()).toBe(2);
});

it("says nothing when there was no frame", () => {
  const { unmount, told } = setup();
  unmount();
  expect(told()).toBe(0);
});
