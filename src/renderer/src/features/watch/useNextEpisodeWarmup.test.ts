// @vitest-environment jsdom
// The next episode made ready while this one ends, and its page finding it so.
import { createElement, type ReactNode } from "react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, cleanup, renderHook, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type { Episode } from "@shared/types";
import { usePlayerSelection } from "@/features/player/usePlayerSelection";
import { useSleepTimerStore } from "@/features/player/sleepTimer";
import { usePlayerPrefsStore } from "@/stores/playerPrefsStore";
import { usePlayerSelectionStore } from "@/stores/playerSelectionStore";
import { useNextEpisodeWarmup } from "./useNextEpisodeWarmup";

const api = vi.hoisted(() => ({
  downloads: { getForEpisode: vi.fn() }, progress: { get: vi.fn() }, sources: { playerLinks: vi.fn(), resolvePlayerLink: vi.fn() },
}));
const net = vi.hoisted(() => ({ cellular: false }));
const preload = vi.hoisted(() => vi.fn<typeof import("@/features/player/preloadStream").preloadStream>(async () => 0));
vi.mock("@/lib/hibiki", () => ({ hibiki: api }));
vi.mock("@/lib/log", () => ({ log: { debug: vi.fn(), info: vi.fn(), warn: vi.fn(), error: vi.fn() } }));
vi.mock("@/lib/connectionQuality", () => ({ autoQualityCap: () => null, describeConnection: () => "", isCellular: () => net.cellular, maybeCellular: () => net.cellular, isDataSaverActive: () => false }));
vi.mock("@/features/player/preloadStream", () => ({ preloadStream: preload }));

const MIN = 60_000;
const embed = { type: "EMBED", url: "https://player/2", playerName: "K", translation: "D" };
const stream = { type: "DIRECT_HLS", url: "https://c/2.m3u8", playerName: "K", translation: "D", quality: "720p" };
let client: QueryClient;
const wrapper = ({ children }: { children: ReactNode }) => createElement(QueryClientProvider, { client }, children);
const warm = () => renderHook(() => useNextEpisodeWarmup({ sourceId: "s", animeId: "a", groupId: "g", nextEpisode: { id: "2", number: 2 } as Episode, offline: false }), { wrapper });
const page = (ready = true) => renderHook(({ autoReady }) => usePlayerSelection({ sourceId: "s", animeId: "a", groupId: "g", episodeId: "2", autoReady, preference: () => ({}) }), { wrapper, initialProps: { autoReady: ready } });
const settle = () => act(() => new Promise<void>((resolve) => setTimeout(resolve, 10)));

beforeEach(() => {
  vi.clearAllMocks();
  client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  net.cellular = false;
  useSleepTimerStore.getState().clear();
  usePlayerSelectionStore.setState({ selections: {} });
  usePlayerPrefsStore.setState({ autoPlayNextEpisode: true, playbackSpeed: 1 });
  api.downloads.getForEpisode.mockResolvedValue(null);
  api.progress.get.mockResolvedValue({ positionMs: 30_000 });
  api.sources.playerLinks.mockResolvedValue([embed]);
  api.sources.resolvePlayerLink.mockResolvedValue([stream]);
});
afterEach(() => { cleanup(); vi.useRealTimers(); });

it("resolves the stream near the end, once, and loads its first seconds in the last minute", async () => {
  const { result, unmount } = warm();
  result.current(20 * MIN, 24 * MIN);
  await settle();
  expect(api.sources.playerLinks).not.toHaveBeenCalled();
  result.current(22 * MIN, 24 * MIN);
  await settle();
  result.current(22.5 * MIN, 24 * MIN);
  await settle();
  expect(api.sources.resolvePlayerLink).toHaveBeenCalledTimes(1);
  expect(preload).not.toHaveBeenCalled();
  result.current(23.5 * MIN, 24 * MIN);
  result.current(23.6 * MIN, 24 * MIN);
  expect(preload).toHaveBeenCalledExactlyOnceWith(stream, 30, expect.anything());
  unmount();

  // The page of that episode has its stream at once, but waits to know where to start it.
  const next = page(false);
  expect(next.result.current.link).toBeUndefined();
  next.rerender({ autoReady: true });
  expect(next.result.current.link).toEqual(stream);
  await settle();
  expect(api.sources.resolvePlayerLink).toHaveBeenCalledTimes(1);
  expect(api.sources.playerLinks).toHaveBeenCalledTimes(1);
  next.unmount();
  // Opened again later, it chooses for itself.
  const again = page();
  await waitFor(() => expect(again.result.current.link).toEqual(stream));
  expect(api.sources.resolvePlayerLink).toHaveBeenCalledTimes(2);
});

it("chooses anew when the player was changed since, or the stream has aged", async () => {
  const { result } = warm();
  result.current(23 * MIN, 24 * MIN);
  await settle();
  usePlayerSelectionStore.getState().remember("s", "a", "g", { playerName: "Other" });
  const changed = page();
  await waitFor(() => expect(changed.result.current.link).toEqual(stream));
  expect(api.sources.playerLinks).toHaveBeenCalledTimes(2);
  changed.unmount();
  cleanup();

  const second = warm();
  second.result.current(23 * MIN, 24 * MIN);
  await settle();
  const calls = api.sources.resolvePlayerLink.mock.calls.length;
  vi.spyOn(Date, "now").mockReturnValue(Date.now() + 10 * MIN);
  const aged = page();
  await waitFor(() => expect(api.sources.resolvePlayerLink.mock.calls.length).toBe(calls + 1));
  await waitFor(() => expect(aged.result.current.link).toEqual(stream));
  vi.restoreAllMocks();
});

it("spends no traffic on video over mobile data or without autoplay", async () => {
  for (const set of [() => { net.cellular = true; }, () => { net.cellular = false; usePlayerPrefsStore.setState({ autoPlayNextEpisode: false }); }]) {
    set();
    const { result, unmount } = warm();
    result.current(23.5 * MIN, 24 * MIN);
    await settle();
    result.current(23.6 * MIN, 24 * MIN);
    unmount();
  }
  expect(api.sources.resolvePlayerLink).toHaveBeenCalledTimes(2);
  expect(preload).not.toHaveBeenCalled();
});

it("cancels an in-flight video preload when autoplay is turned off", async () => {
  const { result } = warm();
  result.current(22 * MIN, 24 * MIN);
  await settle();
  let signal: AbortSignal | undefined;
  preload.mockImplementationOnce((_link, _start, abort) => {
    signal = abort;
    return new Promise<number>((resolve) => abort.addEventListener("abort", () => resolve(0)));
  });
  result.current(23.2 * MIN, 24 * MIN);
  expect(signal?.aborted).toBe(false);
  await act(async () => usePlayerPrefsStore.setState({ autoPlayNextEpisode: false }));
  result.current(23.3 * MIN, 24 * MIN);
  expect(signal?.aborted).toBe(true);
});

it("prepares nothing for a downloaded episode, or when the sleep timer stops before it", async () => {
  useSleepTimerStore.getState().set("episode");
  const asleep = warm();
  asleep.result.current(23.5 * MIN, 24 * MIN);
  await settle();
  expect(api.downloads.getForEpisode).not.toHaveBeenCalled();
  useSleepTimerStore.getState().clear();
  api.downloads.getForEpisode.mockResolvedValue({ filePath: "x" });
  asleep.result.current(23.5 * MIN, 24 * MIN);
  await settle();
  expect(api.sources.playerLinks).not.toHaveBeenCalled();
});
