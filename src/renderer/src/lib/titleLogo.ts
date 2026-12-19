import { type SyntheticEvent, useLayoutEffect, useState, useSyncExternalStore } from "react";
import { type QueryClient, useQuery } from "@tanstack/react-query";
import type { TitleLogo } from "@shared/types";
import { hibiki } from "@/lib/hibiki";
import { isCellular, isDataSaverActive, subscribeConnection } from "@/lib/connectionQuality";
import { isMobile } from "@/lib/mobile";

import { usePlayerPrefsStore } from "@/stores/playerPrefsStore";
import { artworkUrl } from "./artworkSize";

function useCacheOnly() {
  usePlayerPrefsStore((s) => s.dataSaver);
  return useSyncExternalStore(subscribeConnection, () => isDataSaverActive() || isCellular());
}

// Keep already displayed art when the connection changes. Never assign a new network
// src while saving data, even when React Query still has the artwork URLs.
// The art comes resized through wsrv.nl. When that proxy fails (down, or blocked on the network)
// the original is shown instead - heavier, but the page keeps its art - and nothing once that fails too.
export function useArtSource(url: string | null | undefined, kind: "banner" | "logo") {
  const cacheOnly = useCacheOnly();
  const [element, ref] = useState<HTMLElement | null>(null);
  const [width, setWidth] = useState(0);
  const [loaded, setLoaded] = useState<{ url: string; src: string }>();
  const [failure, setFailure] = useState<{ url: string; stage: 1 | 2 }>();
  const stage = url && failure?.url === url ? failure.stage : 0;
  useLayoutEffect(() => {
    if (!element) return;
    const measure = () => setWidth(element.getBoundingClientRect().width * window.devicePixelRatio);
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(element);
    window.addEventListener("resize", measure);
    return () => {
      window.removeEventListener("resize", measure);
      observer.disconnect();
    };
  }, [element]);
  const src = cacheOnly ? (loaded?.url === url ? loaded?.src : undefined)
    : !url || stage === 2 ? undefined
    : stage === 1 ? url
    : width > 0 ? artworkUrl(url, kind, width, isMobile) : undefined;
  // Start the fade only when the pixels are ready. The keyed image is detached if
  // the title, proxy URL or data-saver mode changes while decode is pending.
  const onLoad = async (event: SyntheticEvent<HTMLImageElement>) => {
    const image = event.currentTarget;
    if (!url || !src) return;
    if (image.decode) {
      try {
        await image.decode();
      } catch {
        // Some WebViews reject decode even for a valid loaded image.
        if (!image.naturalWidth) return;
      }
    }
    if (image.isConnected) setLoaded({ url, src });
  };
  const onError = () => {
    // Saving data: no new download, not even the original.
    if (url && !cacheOnly) setFailure({ url, stage: stage === 0 ? 1 : 2 });
  };
  return { ref, src, onLoad, onError, visible: !!src && loaded?.src === src };
}

// One query for a title's art wherever it is wanted - the home carousel, the title page: the lookup
// runs once (and core keeps its answer on disk for a month), every other place reads it from here.
const titleLogoQuery = (sourceId: string, animeId: string) => ({
  queryKey: ["title-logo", sourceId, animeId],
  staleTime: 10 * 60_000,
  retry: false,
  queryFn: () => hibiki.sources.titleLogo(sourceId, animeId),
});

/** The logo for a title's heading (null when there is none) and whether it is still being looked for. */
export function useTitleLogo(sourceId: string, animeId: string, enabled: boolean): { logo: TitleLogo | null; pending: boolean } {
  const cacheOnly = useCacheOnly();
  const query = useQuery({
    ...titleLogoQuery(sourceId, animeId),
    enabled: enabled && !!hibiki.sources.titleLogo && !cacheOnly,
  });
  return { logo: query.data ?? null, pending: query.isLoading };
}

/** Starts a title's art lookup ahead of the page that shows it (the carousel's next slide); not while saving data. */
export function prefetchTitleLogo(queryClient: QueryClient, sourceId: string, animeId: string): void {
  if (!hibiki.sources.titleLogo || isDataSaverActive() || isCellular()) return;
  void queryClient.prefetchQuery(titleLogoQuery(sourceId, animeId));
}
