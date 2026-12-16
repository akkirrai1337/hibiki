import { useLayoutEffect, useState, useSyncExternalStore } from "react";
import { useQuery } from "@tanstack/react-query";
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
export function useArtSource(url: string | null | undefined, kind: "banner" | "logo") {
  const cacheOnly = useCacheOnly();
  const [element, ref] = useState<HTMLElement | null>(null);
  const [width, setWidth] = useState(0);
  const [loaded, setLoaded] = useState<{ url: string; src: string }>();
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
    : url && width > 0 ? artworkUrl(url, kind, width, isMobile) : undefined;
  const onLoad = () => { if (url && src) setLoaded({ url, src }); };
  return { ref, src, onLoad, visible: !!src && loaded?.src === src };
}

/** The logo for a title's heading (null when there is none) and whether it is still being looked for. */
export function useTitleLogo(sourceId: string, animeId: string, enabled: boolean): { logo: TitleLogo | null; pending: boolean } {
  const cacheOnly = useCacheOnly();
  const query = useQuery({
    queryKey: ["title-logo", sourceId, animeId],
    enabled: enabled && !!hibiki.sources.titleLogo && !cacheOnly,
    staleTime: 10 * 60_000,
    retry: false,
    queryFn: () => hibiki.sources.titleLogo(sourceId, animeId),
  });
  return { logo: query.data ?? null, pending: query.isLoading };
}
