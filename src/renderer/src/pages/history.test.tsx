// @vitest-environment jsdom
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, waitFor } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { HistoryPage } from "./history";

const api = vi.hoisted(() => ({
  sources: { list: vi.fn(async () => []), cachedTitles: vi.fn(), getById: vi.fn() },
  progress: { listHistory: vi.fn(), listThumbnails: vi.fn(), removeEpisode: vi.fn(), removeForAnime: vi.fn() },
}));
const translate = vi.hoisted(() => vi.fn((key: string) => key));
vi.mock("@/lib/hibiki", () => ({ hibiki: api }));
const hover = vi.hoisted(() => ({ enabled: false }));
vi.mock("@/lib/useHoverPreview", () => ({ useHoverPreview: () => hover.enabled }));
vi.mock("@/lib/mobile", () => ({ isMobile: true }));
vi.mock("@/components/MobilePageHeader", () => ({ LibrarySegments: () => null }));
vi.mock("@/components/AnimeCard", () => ({ animeTitle: (a: { id: string }) => a.id, SourceBadge: () => null }));
vi.mock("@/lib/usePopoverTheme", () => ({ usePopoverTheme: () => ({}) }));
vi.mock("@/stores/knownSourcesStore", () => ({ useKnownSourcesStore: () => ({}) }));
vi.mock("react-i18next", () => ({ useTranslation: () => ({ t: translate, i18n: { language: "en" } }) }));
vi.mock("@tanstack/react-router", () => ({
  Link: ({ children, to }: { children: React.ReactNode; to: string }) => <a href={to}>{children}</a>,
}));

function mount(client = new QueryClient({ defaultOptions: { queries: { retry: false, staleTime: 60000 } } })) {
  return render(<QueryClientProvider client={client}><div data-page-scroll="/history"><HistoryPage /></div></QueryClientProvider>);
}

const rows = Array.from({ length: 200 }, (_, i) => ({
  sourceId: "s", titleId: "title-" + Math.floor(i / 2), episodeId: String(i), episodeNumber: i + 1,
  hasThumbnail: false, updatedAt: Date.now(), watched: true, positionMs: 100, durationMs: 200, groupId: "g",
}));

beforeEach(() => {
  vi.clearAllMocks();
  hover.enabled = false;
  vi.stubGlobal("ResizeObserver", class { observe() {} disconnect() {} unobserve() {} });
  vi.spyOn(HTMLElement.prototype, "offsetHeight", "get").mockReturnValue(155);
  vi.spyOn(HTMLElement.prototype, "clientHeight", "get").mockReturnValue(400);
  vi.spyOn(HTMLElement.prototype, "offsetWidth", "get").mockReturnValue(390);
  api.progress.listHistory.mockResolvedValue(rows);
  api.sources.cachedTitles.mockResolvedValue({ "s:title-0": { title: { id: "cached" }, cachedAt: Date.now() } });
  api.sources.getById.mockImplementation(async (_, id) => ({ id }));
});
afterEach(() => { cleanup(); vi.restoreAllMocks(); vi.unstubAllGlobals(); });

it("calls a late watch yesterday once local midnight has passed", async () => {
  vi.spyOn(Date, "now").mockReturnValue(new Date(2026, 10, 12, 0, 5).getTime());
  api.sources.cachedTitles.mockResolvedValueOnce({ "s:title-0": { title: { id: "cached" }, cachedAt: Date.now() } });
  api.progress.listHistory.mockResolvedValue([{ ...rows[0], updatedAt: new Date(2026, 10, 11, 23, 55).getTime() }]);
  const view = mount();
  await view.findByText("cached");
  expect(view.queryByText("profile.yesterday")).not.toBeNull();
});

it("does not report an empty history when reading it failed", async () => {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  api.progress.listHistory.mockRejectedValue(new Error("database unavailable"));
  const view = mount(client);
  await waitFor(() => expect(client.getQueryState(["recent-progress", "history", 200])?.status).toBe("error"));
  expect(view.queryByText("history.empty")).toBeNull();
});

it("removes the deleted episode even if refreshing the list afterwards fails", async () => {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  api.progress.listHistory.mockResolvedValueOnce(rows.slice(0, 2)).mockRejectedValueOnce(new Error("refresh failed"));
  api.progress.removeEpisode.mockResolvedValueOnce(undefined);
  const view = mount(client);
  const titles = await view.findAllByText("cached");
  const second = titles[1];
  if (!second) throw new Error("expected two episodes");
  fireEvent.contextMenu(second);
  fireEvent.click(await view.findByText("history.deleteEntry"));
  await waitFor(() => expect(client.getQueryState(["recent-progress", "history", 200])?.status).toBe("error"));
  expect(api.progress.removeEpisode).toHaveBeenCalledWith("s", "title-0", "1");
  expect(view.queryAllByText("cached")).toHaveLength(1);
});

it("shares cached and live titles across episodes and only fetches mounted rows", async () => {
  const view = mount();
  await view.findAllByText("title-1");
  expect(view.getAllByText("cached")).toHaveLength(2);
  expect(api.sources.cachedTitles).toHaveBeenCalledTimes(1);
  const initial = api.sources.cachedTitles.mock.calls[0][0];
  expect(initial.length).toBeLessThan(10);
  expect(initial).toEqual(Array.from({ length: initial.length }, (_, i) => ({ sourceId: "s", animeId: "title-" + i })));
  expect(api.sources.getById).not.toHaveBeenCalledWith("s", "title-0");
  expect(api.sources.getById.mock.calls.filter(([, id]) => id === "title-1")).toHaveLength(1);
  expect(api.sources.getById.mock.calls.length).toBeLessThan(10);
  expect(view.queryByText("title-99")).toBeNull();
  expect(api.progress.listThumbnails).not.toHaveBeenCalled();
  const box = view.container.firstElementChild!;
  box.scrollTop = 100 * 167 - 412;
  fireEvent.scroll(box);
  expect(await view.findAllByText("title-99")).toHaveLength(2);
  expect(api.sources.cachedTitles).toHaveBeenCalledTimes(2);
  expect(api.sources.cachedTitles.mock.calls[1][0]).toContainEqual({ sourceId: "s", animeId: "title-99" });
  box.scrollTop = 0;
  fireEvent.scroll(box);
  await view.findAllByText("cached");
  expect(api.sources.cachedTitles).toHaveBeenCalledTimes(2);
});

it("starts frames before metadata resolves and waits for cached titles before contacting the source", async () => {
  let finish!: (entries: object) => void;
  api.sources.cachedTitles.mockReturnValueOnce(new Promise(resolve => { finish = resolve; }));
  api.progress.listHistory.mockResolvedValue([{ ...rows[0], hasThumbnail: true }]);
  api.progress.listThumbnails.mockResolvedValue([{ ...rows[0], thumbnailDataUrl: "saved-frame" }]);
  const view = mount();
  await waitFor(() => expect(api.progress.listThumbnails).toHaveBeenCalledTimes(1));
  expect(api.sources.cachedTitles).toHaveBeenCalledTimes(1);
  expect(api.sources.getById).not.toHaveBeenCalled();
  const placeholder = view.container.querySelector('[aria-busy="true"]')!;
  expect(placeholder.querySelector(".aspect-video")).toBeTruthy();
  expect(placeholder.outerHTML).toContain("animate-pulse");
  finish({ "s:title-0": { title: { id: "from-cache" }, cachedAt: Date.now() } });
  await view.findByText("from-cache");
  expect(placeholder.isConnected).toBe(false);
  expect(view.container.querySelector("img")?.getAttribute("src")).toBe("saved-frame");
  expect(api.sources.getById).not.toHaveBeenCalled();
});

it("skips the temporary play icon while reading a frame but restores it on failure", async () => {
  let fail!: (error: Error) => void;
  api.progress.listHistory.mockResolvedValue([{ ...rows[0], hasThumbnail: true }]);
  api.progress.listThumbnails.mockReturnValueOnce(new Promise((_, reject) => { fail = reject; }));
  const view = mount();
  await view.findByText("cached");
  const icon = () => view.container.querySelector(".aspect-video .text-muted > .lucide-play");
  expect(icon()).toBeNull();
  fail(new Error("frame unavailable"));
  await waitFor(() => expect(icon()).toBeTruthy());
});

it("mounts the play overlay only for a hovering input", async () => {
  const touch = mount();
  await touch.findAllByText("cached");
  expect(touch.container.querySelector('.aspect-video [class~="bg-black/30"]')).toBeNull();
  touch.unmount();
  hover.enabled = true;
  const mouse = mount();
  await mouse.findAllByText("cached");
  expect(mouse.container.querySelector('.aspect-video [class~="bg-black/30"] .lucide-play')).toBeTruthy();
});

it("translates the delete action on demand and removes only the selected episode", async () => {
  const view = mount();
  const titles = await view.findAllByText("cached");
  expect(translate).not.toHaveBeenCalledWith("history.deleteEntry");
  fireEvent.contextMenu(titles[1]);
  fireEvent.click(await view.findByText("history.deleteEntry"));
  await waitFor(() => expect(api.progress.removeEpisode).toHaveBeenCalledWith("s", "title-0", "1"));
  expect(api.progress.removeForAnime).not.toHaveBeenCalled();
});

it("keeps unresolved episodes accessible if the cache and source both fail", async () => {
  api.sources.cachedTitles.mockRejectedValueOnce(new Error("offline"));
  api.sources.getById.mockRejectedValueOnce(new Error("unavailable"));
  const view = mount();
  expect(await view.findAllByText("title-0")).toHaveLength(2);
});

it("loads only mounted batches, matches unordered frames and refreshes them after saves", async () => {
  const client = new QueryClient({ defaultOptions: { queries: { staleTime: 60000 } } });
  api.progress.listHistory.mockResolvedValue(rows.map(row => ({ ...row, hasThumbnail: true })));
  let version = 1;
  api.progress.listThumbnails.mockImplementation(async keys =>
    keys.map((key: typeof rows[number]) => ({ ...key, thumbnailDataUrl: `frame-${key.episodeId}-v${version}` })).reverse());
  const view = mount(client);
  const frames = () => Array.from(view.container.querySelectorAll("img"), img => img.getAttribute("src"));
  await waitFor(() => expect(frames().slice(0, 2)).toEqual(["frame-0-v1", "frame-1-v1"]));
  expect(api.progress.listThumbnails).toHaveBeenCalledTimes(1);
  expect(api.progress.listThumbnails.mock.calls[0][0]).toHaveLength(12);
  version++;
  await client.invalidateQueries({ queryKey: ["recent-progress"] });
  await waitFor(() => expect(frames()[0]).toBe("frame-0-v2"));
  const box = view.container.firstElementChild!;
  box.scrollTop = 100 * 167 - 412;
  fireEvent.scroll(box);
  await waitFor(() => expect(frames()).toContain("frame-199-v2"));
});
