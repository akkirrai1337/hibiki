import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import type { TitleLogo } from "@shared/types";
import { hibiki } from "@/lib/hibiki";
import { isCellular, isDataSaverActive } from "@/lib/connectionQuality";
import { isMobile } from "@/lib/mobile";

export function resizedLogoUrl(url: string): string {
  return `https://wsrv.nl/?url=${encodeURIComponent(url)}&w=480&trim=10&output=webp&hibiki=logo`;
}

/**
 * The wide background of a title's header, resized the same way: 1920px wide is enough for the desktop
 * page's width, 1280px for the phone, where the art is cropped to a third of a screen (about half the bytes).
 */
export function resizedBackdropUrl(url: string): string {
  return `https://wsrv.nl/?url=${encodeURIComponent(url)}&w=${isMobile ? 1280 : 1920}&output=webp&hibiki=banner`;
}

/** The address to show a logo from: the resized one, the original once that failed, null once both did. */
export function useLogoSource(url: string | null | undefined): { src: string | null; onError: () => void } {
  const [failure, setFailure] = useState<{ url: string; stage: 1 | 2 } | null>(null);
  const stage = url && failure?.url === url ? failure.stage : 0;
  return {
    src: !url || stage === 2 ? null : stage === 1 ? url : resizedLogoUrl(url),
    onError: () => { if (url) setFailure({ url, stage: stage === 0 ? 1 : 2 }); },
  };
}

/** The logo for a title's heading (null when there is none) and whether it is still being looked for. */
export function useTitleLogo(sourceId: string, animeId: string, enabled: boolean): { logo: TitleLogo | null; pending: boolean } {
  const query = useQuery({
    queryKey: ["title-logo", sourceId, animeId],
    enabled: enabled && !!hibiki.sources.titleLogo && !isDataSaverActive() && !isCellular(),
    staleTime: 10 * 60_000,
    retry: false,
    queryFn: () => hibiki.sources.titleLogo(sourceId, animeId),
  });
  return { logo: query.data ?? null, pending: query.isLoading };
}
