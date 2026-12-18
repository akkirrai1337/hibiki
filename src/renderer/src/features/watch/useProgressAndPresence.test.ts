// @vitest-environment jsdom
// Pins when the history is told about a new frame: once the episode is left, not after every frame.
import { createElement, type ReactNode } from "react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, renderHook } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { useProgressAndPresence } from "./useProgressAndPresence";

const api = vi.hoisted(() => ({
  sources: { list: vi.fn(async () => []) },
  discord: { clearPresence: vi.fn(), updatePresence: vi.fn() },
  progress: { saveThumbnail: vi.fn(), upsert: vi.fn() },
}));
vi.mock("@/lib/hibiki", () => ({ hibiki: api }));
vi.mock("@/lib/log", () => ({ log: { debug: vi.fn(), info: vi.fn(), warn: vi.fn(), error: vi.fn() } }));
vi.mock("@/components/StreakBadge", () => ({ ACTIVITY_DAYS: 1 }));

const flush = () => new Promise<void>((resolve) => setTimeout(resolve, 0));

function setup() {
  const client = new QueryClient();
  const invalidate = vi.spyOn(client, "invalidateQueries");
  const hook = renderHook(() => useProgressAndPresence({
    sourceId: "s", animeId: "a", groupId: "g", episodeId: "e", episodeNumber: 1, link: undefined, title: "T", dubName: null, posterUrl: null,
  }), { wrapper: ({ children }: { children: ReactNode }) => createElement(QueryClientProvider, { client }, children) });
  const told = () => invalidate.mock.calls.filter(([filter]) => filter?.queryKey?.[0] === "recent-progress").length;
  return { ...hook, told };
}

beforeEach(() => { api.progress.saveThumbnail.mockReset().mockResolvedValue(undefined); });
afterEach(() => { cleanup(); });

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
