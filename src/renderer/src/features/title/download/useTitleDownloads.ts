import { useEffect, useMemo, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { hibiki } from "@/lib/hibiki";
import type { DownloadProgress } from "@shared/types";

// How long a terminal download state (done/error/unsupported) stays shown on the chip before it
// reverts back to the normal play affordance - long enough to actually read, short enough not to
// linger as stale-looking state on a chip you've since moved on from.
const DOWNLOAD_RESULT_DISPLAY_MS = 4000;

/** This title's downloads: what is already on disk, and what is in flight (by episodeId). */
export function useTitleDownloads(sourceId: string, animeId: string) {
  const queryClient = useQueryClient();
  // Same query key as the "Downloaded episodes" screen's own list - so this page's own view of
  // what's already downloaded and that screen's are always the same cache entry, not two
  // independent copies that can drift (delete something there, and this page would otherwise keep
  // showing it as downloaded until some unrelated refetch happened to catch up).
  const downloadedEpisodesQuery = useQuery({ queryKey: ["downloadedEpisodes"], queryFn: () => hibiki.downloads.list() });
  const downloadedEpisodeIds = useMemo(
    () => new Set((downloadedEpisodesQuery.data ?? []).filter((e) => e.sourceId === sourceId && e.animeId === animeId).map((e) => e.episodeId)),
    [downloadedEpisodesQuery.data, sourceId, animeId],
  );

  // This title's downloads by episodeId, not a single "current download" - more than one episode's
  // context menu can kick off a download independently, and each chip only cares about its own
  // entry here. Another title's episode can have the same id ("1", "2"... on some sources), so
  // its events are left out.
  const [downloads, setDownloads] = useState<Record<string, DownloadProgress>>({});
  useEffect(() => {
    setDownloads({});
    return hibiki.downloads.onProgress((progress) => {
      // A finished (or deleted-out-from-under-us) download changes the *persisted* set this page
      // checks against for "already downloaded" - not just the transient per-episode status below.
      if (progress.status === "done" || progress.status === "cancelled") {
        queryClient.invalidateQueries({ queryKey: ["downloadedEpisodes"] });
      }
      if (progress.sourceId !== sourceId || progress.animeId !== animeId) return;
      setDownloads((prev) => ({ ...prev, [progress.episodeId]: progress }));
      // "paused"/"queued" aren't terminal results to auto-clear after a few seconds like the
      // others below - they need to keep showing (and stay cancellable, or pausable/resumable for
      // "paused") until the user actually does one of those, or the queue actually gets to it.
      if (progress.status !== "downloading" && progress.status !== "paused" && progress.status !== "queued") {
        setTimeout(() => {
          setDownloads((prev) => {
            // Only clear it if this is still the *same* terminal result - a fresh download of the
            // same episode started (and possibly already progressing) in the meantime shouldn't
            // have its own in-flight state wiped out by this now-stale timeout.
            if (prev[progress.episodeId] !== progress) return prev;
            const next = { ...prev };
            delete next[progress.episodeId];
            return next;
          });
        }, DOWNLOAD_RESULT_DISPLAY_MS);
      }
    });
  }, [queryClient, sourceId, animeId]);
  return { downloads, downloadedEpisodeIds };
}
