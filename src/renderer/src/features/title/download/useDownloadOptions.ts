import { useQueries, useQuery } from "@tanstack/react-query";
import type { TFunction } from "i18next";
import { hibiki } from "@/lib/hibiki";
import { flyToDownloads } from "@/lib/downloadFly";
import { roughSize, streamSizeQuery } from "@/lib/streamSize";
import { useDownloadQualityStore } from "@/stores/downloadQualityStore";
import type { Episode, PlayerLink } from "@shared/types";

export interface DownloadVariant { id: string; link: PlayerLink; label: string; badge?: string }

/**
 * What an episode can be saved as: one entry per player and quality, read from `probe`'s links. The
 * quality picked last time is offered first when this episode has it, else the best one. Shared by
 * the picker bar, an episode's menu and the phone's download sheet.
 */
export function useDownloadOptions({ sourceId, animeId, groupId, probe, enabled = true }: {
  sourceId: string; animeId: string; groupId: string; probe: Episode | null; enabled?: boolean;
}) {
  const remembered = useDownloadQualityStore((s) => s.quality);
  const linksQuery = useQuery({
    queryKey: ["playerLinks", sourceId, animeId, groupId, probe?.id],
    queryFn: () => hibiki.sources.playerLinks(sourceId, animeId, groupId, probe!.id),
    enabled: enabled && probe !== null,
  });
  // Same "can this actually be saved to disk" rule as resolveAndRunDownload's own check: an embed
  // page, a DASH manifest or a link with a separate audio track can't be written out by this app.
  const downloadable = (linksQuery.data ?? []).filter((l: PlayerLink) => (l.type === "DIRECT_HLS" || l.type === "DIRECT_MP4") && !l.audioUrl);
  const seen = new Map<string, PlayerLink>();
  for (const link of downloadable) {
    if (!link.quality) continue;
    const id = `${link.playerName ?? ""} ${link.quality}`;
    if (!seen.has(id)) seen.set(id, link);
  }
  const severalPlayers = new Set([...seen.values()].map((link) => link.playerName ?? "")).size > 1;
  const variants: DownloadVariant[] = [...seen].map(([id, link]) => ({
    id,
    link,
    label: link.quality!,
    // The player only where it tells two otherwise equal entries apart, and the label doesn't already say it.
    badge: severalPlayers && link.playerName && !link.quality!.toLowerCase().includes(link.playerName.toLowerCase()) ? link.playerName : undefined,
  }));
  const preferred = variants.find((variant) => variant.link.quality === remembered) ?? variants[0] ?? null;
  return {
    linksQuery,
    variants,
    preferred,
    /** A link to save when none of them names its quality. */
    fallbackLink: downloadable[0] ?? null,
    unsupported: linksQuery.isSuccess && downloadable.length === 0,
  };
}

/** About how much the episode weighs in each variant, in their order; asked for while `shown`. */
export function useVariantSizes(variants: DownloadVariant[], shown = true): Array<string | null> {
  const sizes = useQueries({ queries: variants.map(({ link }) => streamSizeQuery(shown ? link : null)) });
  return sizes.map((size) => roughSize(size.data));
}

/** Queues `episodes` in `variant`'s quality and player (none: the best there is), oldest first. */
export function startDownloads({ sourceId, animeId, groupId, animeTitle, posterUrl, episodes, variant, from, anyNetwork, t }: {
  sourceId: string; animeId: string; groupId: string; animeTitle: string; posterUrl: string | null;
  episodes: Episode[]; variant: DownloadVariant | null; from: DOMRect; t: TFunction;
  /** On mobile data right away, though downloads are set to wait for Wi-Fi. */
  anyNetwork?: boolean;
}) {
  flyToDownloads(from, posterUrl);
  if (variant?.link.quality) useDownloadQualityStore.getState().setQuality(variant.link.quality);
  for (const ep of [...episodes].sort((a, b) => a.number - b.number)) {
    void hibiki.downloads.start({
      sourceId, animeId, groupId, episodeId: ep.id, episodeNumber: ep.number, animeTitle,
      episodeLabel: ep.title || t("detail.episodeFallback", { number: ep.number }),
      quality: variant?.link.quality ?? null, playerName: variant?.link.playerName ?? null, ...(anyNetwork ? { anyNetwork } : {}),
    });
  }
}
