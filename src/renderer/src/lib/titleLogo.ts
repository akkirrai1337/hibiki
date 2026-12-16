// A title's logo (core/titleLogo.ts, from public Stremio catalogs) for the heading of its page. Found logos are kept per
// device, so a title opens with its logo at once and without asking again; "has none" is kept for a
// day, long enough not to ask every visit and short enough that a logo added to the index shows up. A lookup
// that failed (offline, a catalog down) is not kept at all. Data saver and a mobile connection skip the
// lookup: the page keeps its text heading.
import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import type { TitleLogo } from "@shared/types";
import { hibiki } from "@/lib/hibiki";
import { isCellular, isDataSaverActive } from "@/lib/connectionQuality";
import { isMobile } from "@/lib/mobile";

// "-art": entries kept before the background was looked up too lack it, so those are asked again.
const STORAGE_KEY = "hibiki-title-art";
const LIMIT = 300;
const MISS_TTL_MS = 24 * 60 * 60 * 1000;

interface Saved {
  logo: TitleLogo | null;
  at: number;
}

function read(): Record<string, Saved> {
  try {
    const saved = JSON.parse(localStorage.getItem(STORAGE_KEY) ?? "{}") as Record<string, Saved>;
    return saved && typeof saved === "object" ? saved : {};
  } catch {
    return {};
  }
}

/** What was kept for a title: its logo, null for "none", undefined when nothing (usable) was kept. */
export function savedTitleLogo(key: string, now = Date.now()): TitleLogo | null | undefined {
  const entry = read()[key];
  if (!entry) return undefined;
  if (entry.logo) return entry.logo;
  return now - entry.at < MISS_TTL_MS ? null : undefined;
}

function remember(key: string, logo: TitleLogo | null): void {
  const { [key]: _previous, ...rest } = read();
  const next = { ...rest, [key]: { logo, at: Date.now() } };
  const keys = Object.keys(next);
  for (const stale of keys.slice(0, Math.max(0, keys.length - LIMIT))) delete next[stale];
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(next));
  } catch {
    // Not kept: asked again next visit, nothing worse.
  }
}

/**
 * The logo resized and re-encoded to WebP on wsrv.nl's CDN - the same service that already slims the
 * heavy posters of some sources (lib/imageProxy.ts): a logo of 120-170 KB comes to about 25 KB, with its
 * transparency. The empty margin many logos carry is trimmed, so one lines up with the text under it. 480px is sharp at the heading's size on a high-density screen. The page falls back to the
 * original if the service fails.
 */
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
  const key = `${sourceId}\n${animeId}`;
  const query = useQuery({
    queryKey: ["title-logo", sourceId, animeId],
    enabled: enabled && !!hibiki.sources.titleLogo && !isDataSaverActive() && !isCellular(),
    staleTime: Infinity,
    retry: false,
    initialData: () => savedTitleLogo(key),
    queryFn: async () => {
      const logo = await hibiki.sources.titleLogo(sourceId, animeId);
      remember(key, logo);
      return logo;
    },
  });
  return { logo: query.data ?? null, pending: query.isLoading };
}
