// One player page of a built-in source, opened by its video extension.
import type { PlayerLink } from "@shared/types";
import { logger } from "../logger";
import { builtInImplementation } from "./index";
import { videoSource, type VideoPackageHost } from "./videoPackage";

export interface HosterRequest {
  url: string;
  name: string;
  episodeId: string | null;
}

/** Extensions write the quality into the video's title: "AniLibria (720p Kodik)". */
export function qualityIn(title: string | null | undefined): string | null {
  return /\b(\d{3,4})p\b/i.exec(title ?? "")?.[1]?.concat("p") ?? null;
}

/** The extension's streams as this episode's: it knows neither the dub nor the skips, the source does. */
export function asLinksOf(link: PlayerLink, streams: PlayerLink[]): PlayerLink[] {
  return streams
    .filter((stream) => stream.type !== "EMBED")
    .map((stream) => ({
      ...stream,
      quality: qualityIn(stream.quality) ?? stream.quality,
      translation: link.translation,
      playerName: link.playerName,
      segments: stream.segments && stream.segments.length > 0 ? stream.segments : link.segments,
      videoId: link.videoId,
      tokenLifetimeMs: link.tokenLifetimeMs ?? null,
    }))
    .sort((a, b) => (parseInt(b.quality ?? "", 10) || 0) - (parseInt(a.quality ?? "", 10) || 0));
}

export async function resolveWithVideoPackage(
  link: PlayerLink,
  host: VideoPackageHost,
  open: (apkSourceId: string, hoster: HosterRequest) => Promise<PlayerLink[]>,
  deadline: number,
): Promise<PlayerLink[]> {
  const request = link.resolver;
  const source = request && builtInImplementation(request.sourceId);
  if (!source) return [];
  logger.info("resolve", `${request.sourceId}: opening ${link.playerName ?? "?"}/${link.translation ?? "?"}`);
  const streams = videoSource(source, host).then((apk) => open(apk.id, { url: link.url, name: request.hosterName, episodeId: request.episodeId ?? null }));
  let timer: ReturnType<typeof setTimeout> | undefined;
  const expired = new Promise<never>((_resolve, reject) => {
    timer = setTimeout(() => reject(new Error("The player did not open in time")), Math.max(1, deadline - Date.now()));
  });
  try {
    return asLinksOf(link, await Promise.race([streams, expired]));
  } finally {
    clearTimeout(timer);
  }
}
