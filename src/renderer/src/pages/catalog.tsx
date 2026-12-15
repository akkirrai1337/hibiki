import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Link, useNavigate, useRouterState } from "@tanstack/react-router";
import { useInfiniteQuery, useQuery, useQueryClient } from "@tanstack/react-query";
import { PullToRefresh, refetchFromFirstPage } from "@/components/PullToRefresh";
import { measureElement, observeElementOffset, observeElementRect, useVirtualizer, type VirtualizerOptions } from "@tanstack/react-virtual";
import { useTranslation } from "react-i18next";
import { Radio } from "lucide-react";
import { hibiki } from "@/lib/hibiki";
import { AnimeCard, PosterGrid, PosterGridSkeleton } from "@/components/AnimeCard";
import { ErrorBanner } from "@/components/ErrorBanner";
import { useUiStore } from "@/stores/uiStore";
import { CatalogModeMenu } from "@/components/CatalogModeMenu";
import { sortLabel } from "@/lib/catalogSort";
import { RevealOnScrollUp } from "@/components/RevealOnScrollUp";
import { PosterBackdrop } from "@/components/PosterBackdrop";
import { CatalogGenres } from "@/components/CatalogGenres";
import { CatalogFilters } from "@/components/CatalogFilters";
import { useCatalogIntentStore } from "@/stores/catalogIntentStore";
import { genreFilterDef } from "@/lib/catalogGenres";
import { activeFilterCount, toSearchRequestFilters, type SearchFilters } from "@/lib/searchFilters";
import { isMobile } from "@/lib/mobile";
import type { AnimeTitle } from "@shared/types";
import { useFilterCatalog } from "@/lib/persistedQuery";

// What "browse" can be sorted by is the source's business: it declares its own orders in
// getSettings().sortOptions and gets the chosen id back as `sort` - the menu is exactly that list.
function parseCatalogSearch(search: Record<string, unknown>): { sort: string | undefined } {
  return { sort: typeof search.sort === "string" ? search.sort : undefined };
}

// Three rows at the widest six-column layout. Smaller batches spread image decoding and DOM work
// over time instead of producing a visible frame spike whenever 30 posters arrive together.
const PAGE_SIZE = 18;

// A plain `Route.useSearch()` throws once this stays mounted while some other route is active (it
// requires an active match for this exact route) - reading straight off the location instead keeps
// working no matter which route is actually current.
export function CatalogBrowsePage() {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const search = useRouterState({ select: (s) => s.location.search as Record<string, unknown> });
  const { sort: requestedMode } = parseCatalogSearch(search);
  const sources = useQuery({ queryKey: ["sources"], queryFn: () => hibiki.sources.list() });
  const activeSourceId = useUiStore((s) => s.activeSourceId);
  const source = sources.data?.find((s) => s.id === activeSourceId) ?? sources.data?.[0];
  const setRequestedMode = (next: string) => navigate({ to: "/catalog", search: { sort: next }, replace: true });

  // Same key as the filter panel's query, so the source is asked once for both.
  const settings = useFilterCatalog(source?.id);
  const modes = useMemo(
    () => (settings.data?.sortOptions ?? []).map((option) => ({ value: option.id, label: sortLabel(option, t) })),
    [settings.data, t],
  );
  // The first order is the source's own default when nothing (or something no longer offered) was asked for.
  // The catalog's own filters, apart from the search box's: picking one here must not narrow a search.
  const [filters, setFilters] = useState<SearchFilters>({});
  // A different source has its own filter ids and options.
  useEffect(() => setFilters({}), [source?.id]);
  // "More of this genre" from a title page: taken once the catalog is showing that source, after the
  // reset above so it is not wiped by it.
  const intent = useCatalogIntentStore((s) => s.intent);
  const clearIntent = useCatalogIntentStore((s) => s.clear);
  useEffect(() => {
    if (!intent || source?.id !== intent.sourceId) return;
    setFilters(intent.filters);
    clearIntent();
  }, [intent, source?.id, clearIntent]);
  const filterDefs = settings.data?.filters ?? [];
  const filterCount = activeFilterCount(filters);
  const hasGenres = useMemo(() => genreFilterDef(settings.data?.filters ?? []) !== null, [settings.data]);
  const page = useRef<HTMLDivElement>(null);
  // Picked from deep in the list, the new titles start from their first one.
  const pickGenre = (next: SearchFilters) => {
    setFilters(next);
    page.current?.closest("[data-page-scroll]")?.scrollTo({ top: 0 });
  };

  const mode = modes.find((m) => m.value === requestedMode)?.value ?? modes[0]?.value;
  const sort = mode;

  const queryClient = useQueryClient();
  const browseKey = ["catalog", source?.id, sort ?? "", filters];
  const browse = useInfiniteQuery({
    queryKey: browseKey,
    // Wait for the source's orders: asking before them would browse by an order nobody chose.
    enabled: !!source && (settings.isFetched || settings.data !== undefined),
    initialPageParam: 0,
    // Coming back from a title must not re-download every page already scrolled through - a stale
    // infinite query refetches all of them. Pull-to-refresh still asks the source again.
    staleTime: 10 * 60 * 1000,
    gcTime: 15 * 60 * 1000,
    queryFn: ({ pageParam }) =>
      hibiki.sources.search(source!.id, { offset: pageParam, limit: PAGE_SIZE, sort, ...toSearchRequestFilters(filters) }),
    getNextPageParam: (lastPage, allPages) => (
      lastPage.length < PAGE_SIZE ? undefined : allPages.reduce((offset, page) => offset + page.length, 0)
    ),
  });
  const items = useMemo(() => browse.data?.pages.flat() ?? [], [browse.data]);
  const isLoading = settings.isLoading || browse.isLoading;
  const isError = browse.isError;
  const error = browse.error;

  const catalogAutoLoad = useUiStore((s) => s.catalogAutoLoad);
  const { fetchNextPage, hasNextPage, isFetchingNextPage } = browse;
  const loadMoreRef = useRef<HTMLDivElement>(null);
  // Fires fetchNextPage itself once the sentinel below the grid scrolls into view, instead of
  // waiting for a click on the manual button - see the Settings toggle this is gated behind.
  // rootMargin gives it a head start (starts loading a bit before the sentinel is actually on
  // screen) so the next page is usually already there by the time scrolling reaches the bottom.
  useEffect(() => {
    if (!catalogAutoLoad) return;
    const el = loadMoreRef.current;
    if (!el) return;
    const observer = new IntersectionObserver(
      ([entry]) => { if (entry.isIntersecting && hasNextPage && !isFetchingNextPage) fetchNextPage(); },
      { rootMargin: "300px" },
    );
    observer.observe(el);
    return () => observer.disconnect();
  }, [catalogAutoLoad, hasNextPage, isFetchingNextPage, fetchNextPage]);

  return (
    <div ref={page} className="relative isolate min-h-full bg-app-bg px-8 py-8 pb-16 mobile:px-4 mobile:pb-6 mobile:pt-3">
      {source && <div className="absolute inset-0 -z-10 overflow-hidden mobile:-top-[var(--safe-top)]"><PosterBackdrop posterUrl={items[0]?.posterUrl ?? null} /></div>}
      <PullToRefresh onRefresh={() => (source ? refetchFromFirstPage(queryClient, browseKey) : sources.refetch())} />
      {sources.isLoading && <PosterGridSkeleton detailed count={15} />}
      {sources.isError && <ErrorBanner message={(sources.error as Error).message} />}
      {sources.data?.length === 0 && <EmptySources />}
      {source && (
        <>
          <CatalogFilters
            defs={filterDefs}
            filters={filters}
            onChange={setFilters}
            loading={settings.isLoading}
            lead={<div className="min-w-0">
              <h1 className="truncate text-[2rem] font-extrabold leading-none tracking-[-.03em] text-text mobile:text-[1.75rem]">{t("nav.catalog")}</h1>
              <p className="mt-2 flex items-center gap-1.5 text-[13px] font-semibold text-text/75">
                {source.iconUrl && <img src={source.iconUrl} alt="" className="h-4 w-4 shrink-0 rounded-full object-cover" />}
                <span className="truncate">{source.name}</span>
              </p>
            </div>}
          >
            {modes.length > 1 && <SortMenu mode={mode} modes={modes} onChange={setRequestedMode} />}
          </CatalogFilters>
          {hasGenres && <RevealOnScrollUp className="mb-7 mobile:mb-5" barClassName="-inset-x-8 mobile:-inset-x-4">
            <CatalogGenres sourceId={source.id} defs={filterDefs} filters={filters} titles={items} settled={!isLoading} onChange={pickGenre} />
          </RevealOnScrollUp>}

          {isLoading ? (
            <PosterGridSkeleton detailed count={15} />
          ) : items.length === 0 ? (
            <EmptyState text={t(filterCount > 0 ? "catalogPage.emptyFiltered" : "catalogPage.empty")} />
          ) : (
            <>
              <VirtualGrid items={items} />
              {hasNextPage && (
                <div ref={loadMoreRef} className="mt-8 flex justify-center">
                  {catalogAutoLoad ? (
                    isFetchingNextPage && <div className="h-7 w-7 animate-spin rounded-full border-2 border-border border-t-accent" />
                  ) : (
                    <button
                      onClick={() => fetchNextPage()}
                      disabled={isFetchingNextPage}
                      className="rounded-xl border border-border px-5 py-2.5 text-sm font-semibold text-text/80 transition-colors hover:bg-text/[.06] disabled:opacity-50"
                    >
                      {t("catalogPage.loadMore")}
                    </button>
                  )}
                </div>
              )}
            </>
          )}
          {isError && <ErrorBanner message={(error as Error).message} error={error} className="mt-6" />}
        </>
      )}
    </div>
  );
}

function SortMenu({ mode, modes, onChange }: { mode: string | undefined; modes: Array<{ value: string; label: string }>; onChange: (mode: string) => void }) {
  return <CatalogModeMenu value={mode ?? ""} options={modes} onChange={onChange} />;
}

const GRID_COLUMNS_DEFAULT = 5;
const GRID_COLUMNS_XL = 6;
const GRID_XL_QUERY = "(min-width: 1280px)";
const GRID_GAP_Y = 24; // px, matches the detailed PosterGrid's own `gap-y-6`

/** Same column-count rule as PosterGrid (grid-cols-5, xl:grid-cols-6) - kept in sync
 * manually since VirtualGrid needs the count as a number (to group items into rows) rather than
 * just a CSS class. */
function useGridColumnCount(): number {
  // A phone always has two, matching the detailed PosterGrid's `mobile:grid-cols-2`.
  const [columns, setColumns] = useState(() => (typeof window !== "undefined" && window.matchMedia(GRID_XL_QUERY).matches ? GRID_COLUMNS_XL : GRID_COLUMNS_DEFAULT));
  useEffect(() => {
    if (isMobile) {
      setColumns(2);
      return;
    }
    const mql = window.matchMedia(GRID_XL_QUERY);
    const onChange = () => setColumns(mql.matches ? GRID_COLUMNS_XL : GRID_COLUMNS_DEFAULT);
    onChange();
    mql.addEventListener("change", onChange);
    return () => mql.removeEventListener("change", onChange);
  }, []);
  return columns;
}

// A page behind another tab is display:none, so everything in it measures zero. Taken at face value,
// that emptied the grid each time the tab was left, and coming back to it showed a blank page first
// and then every card built anew: a flicker. What was measured while the page was on screen stands.
const KEEP_WHILE_HIDDEN: Pick<VirtualizerOptions<HTMLElement, HTMLDivElement>, "observeElementRect" | "observeElementOffset" | "measureElement"> = {
  observeElementRect: (instance, onRect) => observeElementRect(instance, (rect) => { if (rect.height > 0) onRect(rect); }),
  observeElementOffset: (instance, onOffset) => observeElementOffset(instance, (offset, isScrolling) => {
    if (instance.scrollElement?.clientHeight) onOffset(offset, isScrolling);
  }),
  measureElement: (element, entry, instance) => {
    const size = measureElement(element, entry, instance);
    if (size > 0) return size;
    const index = instance.indexFromElement(element);
    return instance.measurementsCache[index]?.size ?? instance.options.estimateSize(index);
  },
};

// Row-virtualized version of PosterGrid, for the actual (potentially hundreds-of-cards-deep, once
// enough pages have loaded) catalog list - `content-visibility: auto` on each AnimeCard (see that
// component) already skips paint/layout for off-screen cards, but every one of them still exists
// as a real, permanently-mounted DOM subtree the whole time. Scrolling fast enough crosses many
// cards' visibility threshold within the same frame or two, forcing content-visibility's "catch
// up" layout+paint cost for all of them practically at once - a stutter content-visibility alone
// can reduce but not eliminate, since the DOM nodes (and the browser's per-element bookkeeping for
// each) are all still there regardless of whether any given one is currently painted. Rendering
// only the rows actually near the viewport (plus a small overscan) keeps the real DOM node count
// bounded no matter how many pages have been paged through.
function VirtualGrid({ items }: { items: AnimeTitle[] }) {
  const columns = useGridColumnCount();
  const rows = useMemo(() => {
    const out: AnimeTitle[][] = [];
    for (let i = 0; i < items.length; i += columns) out.push(items.slice(i, i + columns));
    return out;
  }, [items, columns]);

  // The page's own scroll box (__root.tsx gives every persisted page one), and how far down it the
  // grid starts - below the page's header.
  const [scrollElement, setScrollElement] = useState<HTMLElement | null>(null);
  const [scrollMargin, setScrollMargin] = useState(0);
  const containerRef = useCallback((node: HTMLDivElement | null) => {
    const box = node?.closest<HTMLElement>("[data-page-scroll]");
    if (!node || !box) return;
    setScrollElement(box);
    // The header can change height (the genres wrap to another line), which resizes the page around the grid.
    const observer = new ResizeObserver(() => {
      if (box.clientHeight > 0) setScrollMargin(Math.round(node.getBoundingClientRect().top - box.getBoundingClientRect().top + box.scrollTop));
    });
    observer.observe(box);
    if (node.parentElement) observer.observe(node.parentElement);
    return () => observer.disconnect();
  }, []);

  const rowVirtualizer = useVirtualizer({
    count: rows.length,
    getScrollElement: () => scrollElement,
    // A rough guess (poster + two-line title + meta row, at a typical card width) - corrected per
    // row against its real rendered height via `measureElement` below, so this only matters for
    // the very first estimate before anything's actually been measured.
    estimateSize: () => (isMobile ? 360 : 400),
    overscan: 4,
    gap: GRID_GAP_Y,
    scrollMargin,
    ...KEEP_WHILE_HIDDEN,
  });

  // `containerRef` has to be attached in both branches below (it's what resolves `scrollElement`
  // in the first place, via the callback ref above) - a version that only attached it once
  // `scrollElement` was already known would never get the chance to become known at all.
  return (
    <div ref={containerRef} style={scrollElement ? { position: "relative", height: rowVirtualizer.getTotalSize(), width: "100%" } : undefined}>
      {!scrollElement ? (
        // Before the ref callback above has resolved the scroll container (only ever the very
        // first render) - the real grid, unvirtualized, so there's an actual mounted node for that
        // callback to fire against; the resulting state update switches to the virtualized branch
        // immediately after, and this one never shows again.
        <PosterGrid detailed>{items.map((item) => <AnimeCard key={`${item.sourceId}:${item.id}`} anime={item} detailed />)}</PosterGrid>
      ) : (
        rowVirtualizer.getVirtualItems().map((virtualRow) => (
          <div
            key={virtualRow.key}
            ref={rowVirtualizer.measureElement}
            data-index={virtualRow.index}
            style={{ position: "absolute", top: 0, left: 0, width: "100%", transform: `translateY(${virtualRow.start - scrollMargin}px)` }}
          >
            <div className="grid gap-x-4 mobile:gap-x-3" style={{ gridTemplateColumns: `repeat(${columns}, minmax(0, 1fr))` }}>
              {rows[virtualRow.index].map((item) => <AnimeCard key={`${item.sourceId}:${item.id}`} anime={item} detailed />)}
            </div>
          </div>
        ))
      )}
    </div>
  );
}
function EmptyState({ text }: { text: string }) { return <div className="py-16 text-center text-sm text-muted">{text}</div>; }
function EmptySources() { const { t } = useTranslation(); return <div className="flex min-h-[calc(100vh-76px)] items-center justify-center"><div className="max-w-sm text-center"><div className="mx-auto mb-5 flex h-14 w-14 items-center justify-center rounded-2xl bg-text/[.06]"><Radio className="h-6 w-6 text-muted" strokeWidth={1.75} /></div><h1 className="text-xl font-bold text-text">{t("catalog.emptySourcesTitle")}</h1><p className="mt-3 text-sm leading-6 text-muted">{t("catalog.emptySourcesText")}</p><Link to="/sources" className="mt-6 inline-block rounded-xl bg-accent px-4 py-2.5 text-sm font-bold text-accent-fg">{t("catalog.openSources")}</Link></div></div>; }
