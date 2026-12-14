import { useEffect, useRef, useState } from "react";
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
  // picks or unpicks, Shift+click picks every episode between it and the last one clicked. Episodes
  // already downloaded or on their way can't be picked. A bar at the bottom says how many and starts them.
  const [selecting, setSelecting] = useState(false);
  const [selectedIds, setSelectedIds] = useState<ReadonlySet<string>>(() => new Set());
  const lastToggled = useRef<string | null>(null);
  const stopSelecting = () => { setSelecting(false); setSelectedIds(new Set()); lastToggled.current = null; };
  useEffect(stopSelecting, [sourceId, animeId, requestedGroupId]);
  const canPick = (ep: Episode) => {
    const status = downloads[ep.id]?.status;
    return !downloadedEpisodeIds.has(ep.id) && status !== "done" && status !== "downloading" && status !== "paused" && status !== "queued";
  };
  // Esc leaves the picker, as the bar's own cancel does.
  useEffect(() => {
    if (!selecting) return;
    const onKey = (e: KeyboardEvent) => { if (e.key === "Escape") stopSelecting(); };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [selecting]);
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
  const pickAll = (onlyUnwatched: boolean) => setSelectedIds(new Set(orderedEpisodes.filter((e) => canPick(e) && !(onlyUnwatched && watchedEpisodeIds.has(e.id))).map((e) => e.id)));
  return { selecting, setSelecting, selectedIds, setSelectedIds, lastToggled, stopSelecting, canPick, toggleEpisode, pickAll };
}
