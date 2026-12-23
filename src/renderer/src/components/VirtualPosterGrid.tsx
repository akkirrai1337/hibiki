import { memo, useCallback, useEffect, useState, type ReactNode } from "react";
import { measureElement, observeElementOffset, observeElementRect, useVirtualizer, type VirtualizerOptions } from "@tanstack/react-virtual";
import { isMobile } from "@/lib/mobile";
import { posterColumnsForSize, useUiStore } from "@/stores/uiStore";

type Layout = "catalog" | "library" | "trackers" | "history";

function useGridColumns(layout: Layout) {
  // The phone keeps its own fixed counts; on the desktop the poster layouts all share one
  // user-chosen size (Settings > Desktop), the tracker list's old six columns being the default.
  const columns = posterColumnsForSize(useUiStore((s) => s.posterSize));
  // History is the exception: its cards are wide watch frames, not posters, so it keeps its own
  // smaller count.
  const query = "(min-width: 1280px)";
  const [wide, setWide] = useState(() => !isMobile && window.matchMedia(query).matches);
  useEffect(() => {
    if (isMobile || layout !== "history") return;
    const media = window.matchMedia(query);
    const update = () => setWide(media.matches);
    update();
    media.addEventListener("change", update);
    return () => media.removeEventListener("change", update);
  }, [layout]);
  if (layout === "history") return isMobile ? 2 : wide ? 4 : 3;
  if (isMobile) return layout === "catalog" ? 2 : 3;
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

// Scrolling updates row positions and the overscan window. Rows still in the window
// keep their card subtrees unless the data, columns or render callback changes.
function PosterRow<T>({ items, index, columns, children }: {
  items: T[];
  index: number;
  columns: number;
  children: (item: T) => ReactNode;
}) {
  const start = index * columns;
  return (
    <div className="grid gap-x-4 mobile:gap-x-3" style={{ gridTemplateColumns: `repeat(${columns}, minmax(0, 1fr))` }}>
      {items.slice(start, start + columns).map(children)}
    </div>
  );
}
const StableRow = memo(PosterRow) as typeof PosterRow;

export function VirtualPosterGrid<T>({ items, layout, children }: {
  items: T[];
  layout: Layout;
  children: (item: T) => ReactNode;
}) {
  const columns = useGridColumns(layout);
  const gap = layout === "history" ? (isMobile ? 12 : 16) : isMobile && layout !== "catalog" ? 20 : 24;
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
    count: Math.ceil(items.length / columns),
    getScrollElement: () => scrollElement,
    // A rough guess (poster + two-line title + meta row, at a typical card width) - corrected per
    // row against its real rendered height via `measureElement` below, so this only matters for
    // the very first estimate before anything's actually been measured.
    estimateSize: () => layout === "history" ? (isMobile ? 155 : 270) : (isMobile ? (layout === "catalog" ? 360 : 240) : 400),
    overscan: isMobile ? 2 : 4,
    gap,
    scrollMargin,
    ...KEEP_WHILE_HIDDEN,
  });

  // The ref resolves the scroll box on mount. Never build the entire list just to attach it.
  return (
    <div ref={containerRef} style={{ position: "relative", height: rowVirtualizer.getTotalSize(), width: "100%" }}>
      {rowVirtualizer.getVirtualItems().map((virtualRow) => (
          <div
            key={virtualRow.key}
            ref={rowVirtualizer.measureElement}
            data-index={virtualRow.index}
            style={{ position: "absolute", top: 0, left: 0, width: "100%", transform: `translateY(${virtualRow.start - scrollMargin}px)` }}
          >
            <StableRow items={items} index={virtualRow.index} columns={columns}>{children}</StableRow>
          </div>
        ))}
    </div>
  );
}
