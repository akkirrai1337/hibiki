// About how much an episode weighs in a quality, as the player's menu and the download dialog show it.
import type { PlayerLink } from "@shared/types";
import { formatBytes } from "@/components/TrafficChart";
import { hibiki } from "@/lib/hibiki";

/** One query per stream: it is asked of the stream's own server, a few headers' worth. */
export const streamSizeQuery = (link: PlayerLink | null | undefined) => ({
  queryKey: ["streamSize", link?.url],
  queryFn: () => hibiki.downloads.estimateSize(link!),
  enabled: !!link && (link.type === "DIRECT_HLS" || link.type === "DIRECT_MP4"),
  staleTime: Infinity,
  retry: false,
  refetchOnWindowFocus: false,
});

export function roughSize(bytes: number | null | undefined): string | null {
  return bytes ? `≈ ${formatBytes(bytes)}` : null;
}
