import { useLayoutEffect, useRef, useState } from "react";
import { isMobile } from "./mobile";
import { useVirtualizer } from "@tanstack/react-virtual";

// Both episode pickers have uniform rows. Keep the actual CSS grid in charge of column
// count and measure a single cell, including the user's font scaling in the player.
// Desktop keeps the full set of keyboard and drag selection targets.
export function useEpisodeWindow(count: number, layout: "tiles" | "list" | "player", selected = -1) {
  const enabled = isMobile && count > 48;
  const ref = useRef<HTMLDivElement>(null);
  const [geometry, setGeometry] = useState<{ box: HTMLElement; columns: number; height: number; gap: number; margin: number }>();
  const center = useRef(selected);
  useLayoutEffect(() => {
    const grid = ref.current;
    if (!grid || !enabled) {
      setGeometry(undefined);
      return;
    }
    const box = layout === "player" ? grid.closest<HTMLElement>("[data-player-panel]")
      : grid.closest<HTMLElement>('[data-scroll-restoration-id="app-main"]');
    if (!box) return;
    const measure = () => {
      const cell = grid.firstElementChild;
      if (!cell || !box.clientHeight) return;
      const style = getComputedStyle(grid);
      const columns = layout === "player" ? 1 : style.gridTemplateColumns.split(" ").length;
      const height = cell.getBoundingClientRect().height;
      if (!height) return;
      const gap = parseFloat(style.rowGap) || 0;
      const margin = Math.round(grid.getBoundingClientRect().top - box.getBoundingClientRect().top + box.scrollTop);
      setGeometry(old => old?.box === box && old.columns === columns && old.height === height && old.gap === gap && old.margin === margin
        ? old : { box, columns, height, gap, margin });
    };
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(box);
    if (grid.parentElement) observer.observe(grid.parentElement);
    return () => observer.disconnect();
  }, [layout, count, enabled]);

  const { columns = 1, height = 44, gap = 0, margin = 0 } = geometry ?? {};
  const rows = useVirtualizer({
    enabled: enabled && !!geometry,
    count: Math.ceil(count / columns),
    getScrollElement: () => geometry?.box ?? null,
    estimateSize: () => height,
    gap,
    scrollMargin: margin,
    overscan: 3,
  });
  useLayoutEffect(() => {
    if (!enabled || !geometry) return;
    rows.measure();
    if (center.current >= 0) {
      rows.scrollToIndex(center.current, { align: "center" });
      center.current = -1;
    }
  }, [rows, geometry, enabled]);

  if (!enabled) return { ref, start: 0, end: count, style: undefined, enabled };
  const visible = rows.getVirtualItems();
  const first = visible[0];
  const last = visible[visible.length - 1];
  if (!first || !last) return { enabled, ref, start: 0, end: Math.min(count, 8), style: undefined };
  return {
    enabled,
    ref,
    start: first.index * columns,
    end: Math.min(count, (last.index + 1) * columns),
    style: {
      paddingTop: Math.max(0, first.start - margin),
      paddingBottom: Math.max(0, rows.getTotalSize() - (last.end - margin)),
      overflowAnchor: "none" as const,
    },
  };
}
