// @vitest-environment jsdom
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { SearchSpotlight } from "@/components/SearchSpotlight";
import { useSearchFiltersStore } from "@/stores/searchFiltersStore";
import { useSearchHistoryStore } from "@/stores/searchHistoryStore";
import { useSpotlightStore } from "@/stores/spotlightStore";
import { useUiStore } from "@/stores/uiStore";
import { SearchResultsPage } from "./searchResults";

const { search, navigate, router } = vi.hoisted(() => ({
  search: vi.fn(), navigate: vi.fn(),
  router: { history: { subscribe: () => () => {}, location: { href: "/" } } },
}));
vi.mock("@/lib/hibiki", () => ({
  hibiki: { sources: { list: async () => [{ id: "a", name: "A" }, { id: "b", name: "B" }] } }, searchSource: search,
}));
vi.mock("@/lib/mobile", () => ({ isMobile: false, useBackHandler: vi.fn() }));
vi.mock("@/lib/usePopoverTheme", () => ({ usePopoverTheme: () => ({}) }));
vi.mock("@/lib/persistedQuery", () => ({ useFilterCatalog: () => ({}) }));
vi.mock("@/components/MobileFilterSheet", () => ({ MobileFilterSheet: () => null }));
vi.mock("@/components/CatalogFilters", () => ({}));
vi.mock("@/components/PullToRefresh", () => ({}));
vi.mock("@/components/PosterImage", () => ({ posterSrcSet: () => undefined }));
vi.mock("@/components/SmoothImage", () => ({ SmoothImage: () => null }));
vi.mock("@/components/AnimeCard", () => ({
  animeTitle: (anime: { id: string }) => anime.id, AnimeCard: () => null, PosterGrid: () => null, PosterGridSkeleton: () => null,
}));
vi.mock("react-i18next", () => ({ useTranslation: () => ({ t: (key: string) => key }) }));
vi.mock("@tanstack/react-router", () => ({
  useRouter: () => router, useNavigate: () => navigate,
  useRouterState: () => ({ q: "old" }),
}));

beforeEach(() => {
  search.mockReset().mockResolvedValue([{ id: "old-title", sourceId: "a" }]);
  navigate.mockReset();
  useSpotlightStore.setState(useSpotlightStore.getInitialState());
  useSearchHistoryStore.getState().clear();
  useUiStore.setState({ activeSourceId: "a" });
  useSearchFiltersStore.getState().resetFilters();
});
afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

function mount(panel: boolean) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false, staleTime: Infinity } } });
  useSpotlightStore.setState({ open: panel, initialValue: panel ? "old" : "" });
  render(<QueryClientProvider client={client}><SearchSpotlight />{!panel && <SearchResultsPage />}</QueryClientProvider>);
}

it("stops automatic pagination when a source repeats a complete page", async () => {
  vi.stubGlobal("IntersectionObserver", class {
    constructor(private readonly notify: (entries: { isIntersecting: boolean }[]) => void) {}
    observe() { queueMicrotask(() => this.notify([{ isIntersecting: true }])); }
    disconnect() {}
  });
  const page = Array.from({ length: 30 }, (_, id) => ({ id: String(id), sourceId: "a" }));
  // Bound the source even if the UI keeps asking for the same page.
  search.mockResolvedValueOnce(page).mockResolvedValueOnce(page).mockResolvedValue([]);
  mount(false);
  await waitFor(() => expect(search.mock.calls.length).toBeGreaterThanOrEqual(2));
  await act(async () => { await new Promise(resolve => setTimeout(resolve, 100)); });
  expect(search.mock.calls.map(([, request]) => request.offset)).toEqual([0, 30]);
});

it("does not send a previous source's filters to a newly selected source", async () => {
  mount(false);
  await waitFor(() => expect(search).toHaveBeenCalled());
  act(() => useSearchFiltersStore.getState().setFilters({ genre: ["a-only"] }));
  await waitFor(() => expect(search).toHaveBeenCalledWith("a", expect.objectContaining({ filters: { genre: ["a-only"] } }), expect.anything()));
  act(() => useUiStore.getState().setActiveSourceId("b"));
  await waitFor(() => expect(search).toHaveBeenCalledWith("b", expect.anything(), expect.anything()));
  expect(search.mock.calls.filter(([id]) => id === "b").map(([, req]) => req.filters)).toEqual([undefined]);
});

it("uses the current text for Enter with no explicit selection", async () => {
  mount(true);
  await screen.findByText("old-title");
  const input = screen.getByRole("textbox");
  fireEvent.change(input, { target: { value: "new query" } });
  fireEvent.keyDown(input, { key: "Enter" });
  expect(navigate).toHaveBeenCalledWith({ to: "/search", search: { q: "new query" } });
});

it("does not open a stale highlighted title after replacing the search text", async () => {
  mount(true);
  await screen.findByText("old-title");
  const input = screen.getByRole("textbox");
  fireEvent.keyDown(input, { key: "ArrowDown" });
  fireEvent.change(input, { target: { value: "new query" } });
  fireEvent.keyDown(input, { key: "Enter" });
  expect(navigate).toHaveBeenCalledWith({ to: "/search", search: { q: "new query" } });
});

it("keeps the panel open for a short query with no filters", async () => {
  mount(true);
  await screen.findByText("old-title");
  const input = screen.getByRole("textbox");
  fireEvent.change(input, { target: { value: "ab" } });
  fireEvent.keyDown(input, { key: "Enter" });
  expect(navigate).not.toHaveBeenCalled();
});
