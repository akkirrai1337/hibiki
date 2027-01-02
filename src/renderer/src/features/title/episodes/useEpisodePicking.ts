import { useCallback, useEffect, useRef, useState } from "react";
import type { DownloadProgress, Episode } from "@shared/types";

export function useEpisodePicking({ sourceId, animeId, requestedGroupId, orderedEpisodes, downloads, downloadedEpisodeIds, watchedEpisodeIds }: {
  sourceId: string;
  animeId: string;
  requestedGroupId: string | null | undefined;
  orderedEpisodes: Episode[];
  downloads: Record<string, DownloadProgress>;
  downloadedEpisodeIds: ReadonlySet<string>;
  watchedEpisodeIds: ReadonlySet<string>;
}) {
  // Desktop: the download button turns the grid into a picker - nothing picked to start with, a click
  // picks or unpicks, and dragging over episodes picks them all (or unpicks, when the drag starts on
  // a picked one). Shift + drag does the same from anywhere, the picker opening with it. Episodes
  // already downloaded or on their way can't be picked. A bar at the bottom says how many and starts them.
  const [selecting, setSelecting] = useState(false);
  const [pickedIds, setSelectedIds] = useState<ReadonlySet<string>>(() => new Set());
  const lastToggled = useRef<string | null>(null);
  const drag = useRef<{ anchor: number; adding: boolean; base: ReadonlySet<string> } | null>(null);
  const endDrag = useCallback(() => { drag.current = null; }, []);
  const stopSelecting = useCallback(() => {
    endDrag();
    setSelecting(false);
    setSelectedIds(new Set());
    lastToggled.current = null;
  }, [endDrag]);
  useEffect(stopSelecting, [sourceId, animeId, requestedGroupId, stopSelecting]);
  const canPick = (ep: Episode) => {
    const status = downloads[ep.id]?.status;
    return !downloadedEpisodeIds.has(ep.id) && status !== "done" && status !== "downloading" && status !== "paused" && status !== "queued";
  };
  const selectedIds = new Set(orderedEpisodes.filter((ep) => pickedIds.has(ep.id) && canPick(ep)).map((ep) => ep.id));
  useEffect(() => {
    setSelectedIds((current) => {
      const eligible = orderedEpisodes.filter((ep) => current.has(ep.id) && canPick(ep));
      return eligible.length === current.size ? current : new Set(eligible.map((ep) => ep.id));
    });
  }, [orderedEpisodes, downloads, downloadedEpisodeIds]);
  useEffect(() => {
    window.addEventListener("mouseup", endDrag);
    window.addEventListener("blur", endDrag);
    return () => {
      window.removeEventListener("mouseup", endDrag);
      window.removeEventListener("blur", endDrag);
    };
  }, [endDrag]);
  // Esc leaves the picker, as the bar's own cancel does.
  useEffect(() => {
    if (!selecting) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape" && !e.defaultPrevented) {
        e.preventDefault();
        stopSelecting();
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [selecting, stopSelecting]);
  const toggleEpisode = (ep: Episode, range: boolean) => {
    if (!canPick(ep)) return;
    const from = range && lastToggled.current ? orderedEpisodes.findIndex((e) => e.id === lastToggled.current) : -1;
    const to = orderedEpisodes.findIndex((e) => e.id === ep.id);
    setSelectedIds((previous) => {
      const next = new Set(previous);
      if (from >= 0 && to >= 0) {
        for (const e of orderedEpisodes.slice(Math.min(from, to), Math.max(from, to) + 1)) if (canPick(e)) next.add(e.id);
      } else if (next.has(ep.id)) next.delete(ep.id);
      else next.add(ep.id);
      return next;
    });
    lastToggled.current = ep.id;
  };
  // A drag: the episode it started on, whether it picks or unpicks, and what was picked before it, so
  // that going back over episodes puts them back as they were. Episodes between are taken in order,
  // so a quick move that skips some still covers them.
  const applyDrag = (to: number) => {
    const current = drag.current;
    if (!current || to < 0) return;
    const next = new Set(current.base);
    for (const e of orderedEpisodes.slice(Math.min(current.anchor, to), Math.max(current.anchor, to) + 1)) {
      if (!canPick(e)) continue;
      if (current.adding) next.add(e.id);
      else next.delete(e.id);
    }
    setSelectedIds(next);
  };
  const startDrag = (ep: Episode) => {
    if (!canPick(ep)) return;
    const base = selecting ? selectedIds : new Set<string>();
    setSelecting(true);
    drag.current = { anchor: orderedEpisodes.findIndex((e) => e.id === ep.id), adding: !base.has(ep.id), base };
    lastToggled.current = ep.id;
    applyDrag(drag.current.anchor);
  };
  const extendDrag = (ep: Episode) => { if (drag.current) applyDrag(orderedEpisodes.findIndex((e) => e.id === ep.id)); };
  const pickAll = (onlyUnwatched: boolean) => setSelectedIds(new Set(orderedEpisodes.filter((e) => canPick(e) && !(onlyUnwatched && watchedEpisodeIds.has(e.id))).map((e) => e.id)));
  return { selecting, setSelecting, selectedIds, setSelectedIds, lastToggled, stopSelecting, canPick, toggleEpisode, pickAll, startDrag, extendDrag };
}
