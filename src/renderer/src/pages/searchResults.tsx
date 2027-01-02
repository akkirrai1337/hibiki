import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useInfiniteQuery, useQuery, useQueryClient } from "@tanstack/react-query";
import { PullToRefresh, refetchFromFirstPage } from "@/components/PullToRefresh";
import { useNavigate, useRouterState } from "@tanstack/react-router";
import { useTranslation } from "react-i18next";
import { Clock, Search, SlidersHorizontal, X } from "lucide-react";
import { hibiki, searchSource } from "@/lib/hibiki";
import { AnimeCard, PosterGrid, PosterGridSkeleton } from "@/components/AnimeCard";
import { ErrorBanner } from "@/components/ErrorBanner";
import { PageWidth } from "@/components/PageWidth";
import { MobileFilterSheet } from "@/components/MobileFilterSheet";
import { pickedCount } from "@/lib/liveFilters";
import { useUiStore } from "@/stores/uiStore";
import { useSearchFiltersStore } from "@/stores/searchFiltersStore";
import { useSearchHistoryStore } from "@/stores/searchHistoryStore";
import { activeFilterCount, EMPTY_SEARCH_FILTERS, supportedSearchFilters, toSearchRequestFilters, type SearchFilters } from "@/lib/searchFilters";
import { isMobile, mobileSearchMemory } from "@/lib/mobile";
import { useFilterCatalog } from "@/lib/persistedQuery";
import { nextTitleOffset, uniqueTitles } from "@/lib/titlePages";

const PAGE_SIZE = 30;
const MIN_QUERY_LENGTH = 3;
const TYPE_DEBOUNCE_MS = 350;

/** Every result of a search - the panel shows the first few, this shows them all, paged in as it is scrolled. */
export function SearchResultsPage() {
  return isMobile ? <MobileSearchPage /> : <DesktopSearchResults />;
}

/** A search's results for the current source and filters, paged in once the returned sentinel scrolls near. */
function useSearchResults(query: string) {
  const longEnough = query.length >= MIN_QUERY_LENGTH;
  const sources = useQuery({ queryKey: ["sources"], queryFn: () => hibiki.sources.list() });
  const activeSourceId = useUiStore((s) => s.activeSourceId);
  const source = sources.data?.find((s) => s.id === activeSourceId) ?? sources.data?.[0];
  const savedFilters = useSearchFiltersStore((s) => s.sourceId === (source?.id ?? null) ? s.filters : EMPTY_SEARCH_FILTERS);
  const catalog = useFilterCatalog(source?.id);
  const filters = useMemo(() => supportedSearchFilters(savedFilters, catalog.data?.filters), [savedFilters, catalog.data]);
  const filtersChanged = filters !== savedFilters;
  const hasFilters = activeFilterCount(filters) > 0;

  const queryClient = useQueryClient();
  const resultsKey = ["searchResults", source?.id, longEnough ? query : "", filters];
  const results = useInfiniteQuery({
    queryKey: resultsKey,
    enabled: !!source && (longEnough || hasFilters),
    initialPageParam: 0,
    // Coming back from a title must not re-download every page already scrolled through - a stale
    // infinite query refetches all of them. Pull-to-refresh still asks the source again.
    staleTime: 10 * 60 * 1000,
    gcTime: 15 * 60 * 1000,
    queryFn: ({ pageParam, signal }) =>
      searchSource(source!.id, { query: longEnough ? query : undefined, offset: pageParam, limit: PAGE_SIZE, ...toSearchRequestFilters(filters) }, signal),
    getNextPageParam: (lastPage, allPages) => nextTitleOffset(PAGE_SIZE, lastPage, allPages),
  });
  const items = uniqueTitles(results.data?.pages ?? []);

  const { fetchNextPage, hasNextPage, isFetching, isFetchNextPageError } = results;
  const sentinel = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const el = sentinel.current;
    // Not after a page that failed: it would fail and be asked for again without end. Retrying is a click.
    if (!el || !hasNextPage || isFetchNextPageError || isFetching) return;
    const observer = new IntersectionObserver(([entry]) => {
      if (entry?.isIntersecting) void fetchNextPage({ cancelRefetch: false });
    }, { rootMargin: "400px" });
    observer.observe(el);
    return () => observer.disconnect();
  }, [hasNextPage, isFetching, isFetchNextPageError, fetchNextPage, items.length]);

  const refresh = () => refetchFromFirstPage(queryClient, resultsKey);

  return { source, filters, filtersChanged, results, items, longEnough, hasFilters, sentinel, refresh };
}

function DesktopSearchResults() {
  const { t } = useTranslation();
  const search = useRouterState({ select: (s) => s.location.search as Record<string, unknown> });
  const query = (typeof search.q === "string" ? search.q : "").trim();
  const { source, results, items, longEnough, filtersChanged, sentinel } = useSearchResults(query);

  return (
    <div className="min-h-full bg-app-bg px-(--page-pad-x) py-8 pb-16">
      <PageWidth>
        <h1 className="mb-5 select-text text-lg font-bold text-text">{longEnough ? t("search.resultsFor", { query }) : t("search.filteredResults")}</h1>
        {filtersChanged && <p role="status" className="mb-4 text-sm text-muted">{t("search.filtersChanged")}</p>}
        {results.isLoading && <PosterGridSkeleton count={12} />}
        {results.isError && !results.isFetchNextPageError && <ErrorBanner message={t("search.errorGeneric", { source: source?.name ?? t("search.source") })} error={results.error} />}
        {results.isSuccess && items.length === 0 && <div className="py-16 text-center text-sm text-muted">{longEnough ? t("search.empty", { query }) : t("search.filteredEmpty")}</div>}
        {items.length > 0 && <PosterGrid>{items.map((item) => <AnimeCard key={`${item.sourceId}:${item.id}`} anime={item} />)}</PosterGrid>}
        {results.hasNextPage && (
          <div ref={sentinel} className="mt-8 flex justify-center">
            {results.isFetchNextPageError && !results.isFetchingNextPage
              ? <ErrorBanner message={t("search.errorGeneric", { source: source?.name ?? t("search.source") })} error={results.error} onRetry={() => void results.fetchNextPage()} />
              : <div className="h-7 w-7 animate-spin rounded-full border-2 border-border border-t-accent" />}
          </div>
        )}
      </PageWidth>
    </div>
  );
}

/**
 * The phone's search tab: a page, not a panel - the field stays at the top while the results fill
 * the screen under it as a poster grid, the tab bar stays, and the filters rise as a sheet over it.
 * What is typed lives in the URL (?q=), so Back and the tab coming back keep it.
 */
function MobileSearchPage() {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const search = useRouterState({ select: (s) => s.location.search as Record<string, unknown> });
  const urlQuery = typeof search.q === "string" ? search.q : "";
  const [value, setValue] = useState(urlQuery);
  const query = urlQuery.trim();
  const { source, filters, filtersChanged, results, items, longEnough, hasFilters, sentinel, refresh } = useSearchResults(query);

  // Typing settles into the URL after a pause; replace, so each keystroke is not a step for Back.
  // A URL changed from elsewhere (Back, a link) is taken into the field instead of overwritten.
  const pushed = useRef(urlQuery.trim());
  useEffect(() => {
    if (urlQuery.trim() === pushed.current) return;
    pushed.current = urlQuery.trim();
    setValue(urlQuery);
  }, [urlQuery]);
  useEffect(() => {
    mobileSearchMemory.query = value.trim();
    if (value.trim() === pushed.current) return;
    const timer = setTimeout(() => {
      pushed.current = value.trim();
      void navigate({ to: "/search", search: { q: value.trim() }, replace: true });
    }, TYPE_DEBOUNCE_MS);
    return () => clearTimeout(timer);
  }, [value, navigate]);

  const recent = useSearchHistoryStore((s) => s.queries);
  const addRecent = useSearchHistoryStore((s) => s.add);
  const removeRecent = useSearchHistoryStore((s) => s.remove);
  const clearRecent = useSearchHistoryStore((s) => s.clear);

  const filterSourceId = source?.id ?? null;
  const setFilters = useCallback((next: SearchFilters) => {
    const active = useUiStore.getState().activeSourceId;
    if (active === null || active === filterSourceId) useSearchFiltersStore.getState().setFilters(next, filterSourceId);
  }, [filterSourceId]);
  const filterCatalog = useFilterCatalog(source?.id);
  const filterDefs = filterCatalog.data?.filters ?? [];
  const count = pickedCount(filterDefs, filters);
  const [filtersOpen, setFiltersOpen] = useState(false);
  const inputRef = useRef<HTMLInputElement>(null);

  const searching = longEnough || hasFilters;
  const showRecent = !searching && value.trim().length === 0 && recent.length > 0;

  return (
    <div className="min-h-full bg-app-bg px-4 pb-6">
      {/* Only while results are shown; settles below the search bar stuck to the top. */}
      <PullToRefresh onRefresh={refresh} disabled={!(longEnough || hasFilters) || !source} offset={68} />
      {/* Stays at the top while the results scroll. They run under the status bar, so the bar reaches up
          behind the clock too - sticking starts below the scroll box's padding, hence the negative top. */}
      <div className="mobile-sticky-backdrop sticky -top-(--safe-top) z-20 -mx-4 -mt-(--safe-top) bg-app-bg px-4 pb-3 pt-[calc(0.75rem+var(--safe-top))]">
        <div className="flex items-center gap-2">
          <div className="relative min-w-0 flex-1">
            <Search className="pointer-events-none absolute left-4 top-1/2 h-[18px] w-[18px] -translate-y-1/2 text-muted" strokeWidth={2} />
            <input
              ref={inputRef}
              value={value}
              onChange={(e) => setValue(e.target.value)}
              onKeyDown={(e) => {
                if (e.key !== "Enter") return;
                inputRef.current?.blur();
                if (value.trim().length >= MIN_QUERY_LENGTH) addRecent(value.trim());
              }}
              autoFocus={!urlQuery}
              enterKeyHint="search"
              placeholder={t("catalog.searchPlaceholder")}
              aria-label={t("catalog.searchPlaceholder")}
              className="h-11 w-full rounded-full border border-border bg-app-popover pl-11 pr-10 text-[15px] text-text outline-hidden placeholder:text-muted focus:border-accent/50"
            />
            {value && (
              <button onClick={() => { setValue(""); inputRef.current?.focus(); }} aria-label={t("search.clear")} className="absolute right-1.5 top-1/2 flex h-8 w-8 -translate-y-1/2 items-center justify-center rounded-full text-muted active:bg-text/8">
                <X className="h-4 w-4" strokeWidth={2.25} />
              </button>
            )}
          </div>
          {filterDefs.length > 0 && (
            <button onClick={() => setFiltersOpen(true)} aria-label={t("search.filters.button")} className="relative flex h-11 w-11 shrink-0 items-center justify-center rounded-full border border-border bg-app-popover text-text active:bg-text/8">
              <SlidersHorizontal className="h-[18px] w-[18px]" strokeWidth={2} />
              {count > 0 && <span className="absolute -right-0.5 -top-0.5 flex h-[18px] min-w-[18px] items-center justify-center rounded-full bg-accent px-1 text-[10px] font-bold text-accent-fg">{count}</span>}
            </button>
          )}
        </div>
      </div>

      {showRecent && (
        <div>
          <div className="mb-1 flex items-center justify-between px-1">
            <p className="text-[11px] font-bold uppercase tracking-wide text-muted">{t("search.recent")}</p>
            <button onClick={clearRecent} className="py-1 text-xs font-semibold text-muted">{t("search.clearRecent")}</button>
          </div>
          {recent.map((q) => (
            <div key={q} className="flex items-center">
              <button onClick={() => setValue(q)} className="flex min-w-0 flex-1 items-center gap-3 rounded-xl px-1 py-3 text-left text-[15px] text-text active:bg-text/6">
                <Clock className="h-[18px] w-[18px] shrink-0 text-muted" strokeWidth={2} />
                <span className="truncate">{q}</span>
              </button>
              <button onClick={() => removeRecent(q)} aria-label={t("search.removeRecent")} className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full text-muted active:bg-text/8">
                <X className="h-4 w-4" strokeWidth={2} />
              </button>
            </div>
          ))}
        </div>
      )}
      {!searching && value.trim().length > 0 && <p className="py-10 text-center text-sm text-muted">{t("search.minChars", { count: MIN_QUERY_LENGTH })}</p>}

      {searching && (
        // Opening a result keeps the query among the recent ones.
        <div onClickCapture={() => { if (longEnough) addRecent(query); }}>
          {results.isLoading && <PosterGridSkeleton detailed count={6} />}
          {results.isError && !results.isFetchNextPageError && <ErrorBanner message={t("search.errorGeneric", { source: source?.name ?? t("search.source") })} error={results.error} />}
          {results.isSuccess && items.length === 0 && <div className="py-16 text-center text-sm text-muted">{longEnough ? t("search.empty", { query }) : t("search.filteredEmpty")}</div>}
          {items.length > 0 && <PosterGrid detailed>{items.map((item) => <AnimeCard key={`${item.sourceId}:${item.id}`} anime={item} detailed />)}</PosterGrid>}
          {results.hasNextPage && (
            <div ref={sentinel} className="mt-6 flex justify-center">
              {results.isFetchNextPageError && !results.isFetchingNextPage
                ? <ErrorBanner message={t("search.errorGeneric", { source: source?.name ?? t("search.source") })} error={results.error} onRetry={() => void results.fetchNextPage()} />
                : <div className="h-7 w-7 animate-spin rounded-full border-2 border-border border-t-accent" />}
            </div>
          )}
        </div>
      )}

      <MobileFilterSheet key={filterSourceId} open={filtersOpen} onClose={() => setFiltersOpen(false)} defs={filterDefs} filters={filters} onChange={setFilters} loading={filterCatalog.isLoading} />
      {filtersChanged && <p role="status" className="mt-3 text-sm text-muted">{t("search.filtersChanged")}</p>}
    </div>
  );
}
