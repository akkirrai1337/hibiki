// @vitest-environment jsdom
// A next page that keeps failing is asked for again by a click only, not without end.
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { SearchResultsPage } from "./searchResults";

const search = vi.hoisted(() => vi.fn());
vi.mock("@/lib/hibiki", () => ({ hibiki: { sources: { list: async () => [{ id: "s", name: "S" }] } }, searchSource: search }));
vi.mock("@/lib/mobile", () => ({ isMobile: false, mobileSearchMemory: {} }));
vi.mock("@/lib/persistedQuery", () => ({ useFilterCatalog: () => ({}) }));
vi.mock("@/components/MobileFilterSheet", () => ({ MobileFilterSheet: () => null }));
vi.mock("@/components/PullToRefresh", () => ({ PullToRefresh: () => null, refetchFromFirstPage: vi.fn() }));
vi.mock("@/components/AnimeCard", () => ({ AnimeCard: () => null, PosterGrid: () => null, PosterGridSkeleton: () => null }));
vi.mock("@/components/ErrorBanner", () => ({ ErrorBanner: ({ onRetry }: { onRetry?: () => void }) => <button onClick={onRetry}>retry</button> }));
vi.mock("react-i18next", () => ({ useTranslation: () => ({ t: (key: string) => key }) }));
vi.mock("@tanstack/react-router", () => ({
  useNavigate: () => vi.fn(),
  useRouterState: ({ select }: { select: (s: unknown) => unknown }) => select({ location: { search: { q: "naruto" } } }),
}));

afterEach(cleanup);

it("stops at a failed next page until it is retried", async () => {
  // The end of the list is always in view.
  vi.stubGlobal("IntersectionObserver", class {
    constructor(private readonly tell: (entries: { isIntersecting: boolean }[]) => void) {}
    observe() { queueMicrotask(() => this.tell([{ isIntersecting: true }])); }
    disconnect() {}
  });
  const page = Array.from({ length: 30 }, (_, i) => ({ sourceId: "s", id: String(i) }));
  search.mockImplementation(async (_id: string, request: { offset: number }) => {
    // As long as a real answer takes to be seen as loading: an instant failure hides the loop.
    await new Promise((resolve) => setTimeout(resolve, 5));
    if (request.offset > 0) throw new Error("HTTP 500");
    return page;
  });
  render(<QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}><SearchResultsPage /></QueryClientProvider>);
  const retry = await screen.findByText("retry");
  await new Promise((resolve) => setTimeout(resolve, 100));
  expect(search).toHaveBeenCalledTimes(2);
  fireEvent.click(retry);
  await waitFor(() => expect(search).toHaveBeenCalledTimes(3));
  await new Promise((resolve) => setTimeout(resolve, 100));
  expect(search).toHaveBeenCalledTimes(3);
});
