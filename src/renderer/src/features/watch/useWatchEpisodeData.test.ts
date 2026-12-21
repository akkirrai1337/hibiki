// @vitest-environment jsdom
// What the player reads about the episode it opens: its downloaded copy, and its number.
import { createElement, type ReactNode } from "react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, renderHook, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { useWatchEpisodeData } from "./useWatchEpisodeData";

const api = vi.hoisted(() => ({
  downloads: { getForEpisode: vi.fn(), remove: vi.fn(async () => undefined) },
  progress: { get: vi.fn() },
  sources: { getById: vi.fn(async () => null) },
}));
vi.mock("@/lib/hibiki", () => ({ hibiki: api }));
vi.mock("@/lib/log", () => ({ log: { debug: vi.fn(), info: vi.fn(), warn: vi.fn(), error: vi.fn() } }));
vi.mock("@/lib/skipTimes", () => ({ fetchSkipTimes: vi.fn() }));
vi.mock("@/lib/playbackGroups", () => ({ usePlaybackGroups: () => ({ data: undefined }), usePendingGroup: () => ({ group: undefined }) }));

const file = { filePath: "ep.mp4", durationMs: 1, quality: null, subtitles: [], parts: {} };
const client = () => new QueryClient({ defaultOptions: { queries: { retry: false } } });
const open = (queryClient = client()) => renderHook(
  () => useWatchEpisodeData({ sourceId: "s", animeId: "a", groupId: "g", episodeId: "e", groupsRequested: false }),
  { wrapper: ({ children }: { children: ReactNode }) => createElement(QueryClientProvider, { client: queryClient }, children) },
);

beforeEach(() => {
  vi.clearAllMocks();
  api.downloads.getForEpisode.mockResolvedValue(null);
  api.progress.get.mockResolvedValue(null);
});
afterEach(cleanup);

it("plays online and takes the download off the list when its file is gone", async () => {
  api.downloads.getForEpisode.mockResolvedValue({ ...file, missing: true });
  const { result } = open();
  await waitFor(() => expect(result.current.downloadedQuery.isSuccess).toBe(true));
  expect(result.current.downloadedQuery.data).toBeNull();
  expect(result.current.downloadMissing).toBe(true);
  expect(api.downloads.remove).toHaveBeenCalledWith("s", "a", "e");
});

it("sees an episode downloaded since the player was last open", async () => {
  const queryClient = client();
  const first = open(queryClient);
  await waitFor(() => expect(first.result.current.downloadedQuery.isSuccess).toBe(true));
  first.unmount();
  await new Promise((resolve) => setTimeout(resolve, 10));
  api.downloads.getForEpisode.mockResolvedValue(file);
  const second = open(queryClient);
  // Never the old answer, not even at first: it would start the online pick.
  expect(second.result.current.downloadedQuery.data).toBeUndefined();
  await waitFor(() => expect(second.result.current.downloadedQuery.data).toEqual(file));
  expect(second.result.current.downloadMissing).toBe(false);
});

it("takes the episode's number from its saved progress while the list is not loaded", async () => {
  api.progress.get.mockResolvedValue({ episodeNumber: 7 });
  const { result } = open();
  await waitFor(() => expect(result.current.episodeNumber).toBe(7));
});
