// @vitest-environment jsdom
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, waitFor } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { HistoryPage } from "./history";

const api = vi.hoisted(() => ({
  sources: { list: vi.fn(async () => []), cachedTitles: vi.fn(), getById: vi.fn() },
  progress: { listRecent: vi.fn(), removeEpisode: vi.fn(), removeForAnime: vi.fn() },
}));
const translate = vi.hoisted(() => vi.fn((key: string) => key));
vi.mock("@/lib/hibiki", () => ({ hibiki: api }));
vi.mock("@/lib/mobile", () => ({ isMobile: true }));
vi.mock("@/components/MobilePageHeader", () => ({ LibrarySegments: () => null }));
vi.mock("@/components/AnimeCard", () => ({ animeTitle: (a: { id: string }) => a.id, SourceBadge: () => null }));
vi.mock("@/lib/usePopoverTheme", () => ({ usePopoverTheme: () => ({}) }));
vi.mock("@/stores/knownSourcesStore", () => ({ useKnownSourcesStore: () => ({}) }));
vi.mock("react-i18next", () => ({ useTranslation: () => ({ t: translate, i18n: { language: "en" } }) }));
vi.mock("@tanstack/react-router", () => ({
  Link: ({ children, to }: { children: React.ReactNode; to: string }) => <a href={to}>{children}</a>,
}));

function mount() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false, staleTime: 60000 } } });
  return render(<QueryClientProvider client={client}><div data-page-scroll="/history"><HistoryPage /></div></QueryClientProvider>);
}

const rows = Array.from({ length: 200 }, (_, i) => ({
  sourceId: "s", titleId: "title-" + Math.floor(i / 2), episodeId: String(i), episodeNumber: i + 1,
  updatedAt: Date.now(), watched: true, positionMs: 100, durationMs: 200, groupId: "g",
}));

beforeEach(() => {
  vi.clearAllMocks();
  vi.stubGlobal("ResizeObserver", class { observe() {} disconnect() {} unobserve() {} });
  vi.spyOn(HTMLElement.prototype, "offsetHeight", "get").mockReturnValue(155);
  vi.spyOn(HTMLElement.prototype, "clientHeight", "get").mockReturnValue(400);
  vi.spyOn(HTMLElement.prototype, "offsetWidth", "get").mockReturnValue(390);
  api.progress.listRecent.mockResolvedValue(rows);
  api.sources.cachedTitles.mockResolvedValue({ "s:title-0": { title: { id: "cached" }, cachedAt: Date.now() } });
  api.sources.getById.mockImplementation(async (_, id) => ({ id }));
});
afterEach(() => { cleanup(); vi.restoreAllMocks(); vi.unstubAllGlobals(); });

it("shares cached and live titles across episodes and only fetches mounted rows", async () => {
  const view = mount();
  await view.findAllByText("title-1");
  expect(view.getAllByText("cached")).toHaveLength(2);
  expect(api.sources.cachedTitles).toHaveBeenCalledTimes(1);
  expect(api.sources.getById).not.toHaveBeenCalledWith("s", "title-0");
  expect(api.sources.getById.mock.calls.filter(([, id]) => id === "title-1")).toHaveLength(1);
  expect(api.sources.getById.mock.calls.length).toBeLessThan(10);
  expect(view.queryByText("title-99")).toBeNull();
  const box = view.container.firstElementChild!;
  box.scrollTop = 100 * 167 - 412;
  fireEvent.scroll(box);
  expect(await view.findAllByText("title-99")).toHaveLength(2);
  expect(api.sources.cachedTitles).toHaveBeenCalledTimes(1);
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
