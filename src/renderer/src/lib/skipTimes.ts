// AniSkip openings/endings for an episode whose source marks none (core/skipTimes.ts), asked for
// only while data saver is not holding the player down: on a slow line or with data saver on the
// player does without, as before. The core keeps the MAL id alongside the segments.
import type { VideoSegment } from "@shared/types";
import { hibiki } from "@/lib/hibiki";
import { isDataSaverActive } from "@/lib/connectionQuality";

/** The segments AniSkip has for this episode, or none (data saver, unknown show, no times). */
export async function fetchSkipTimes(sourceId: string, animeId: string, episodeNumber: number, durationMs: number): Promise<VideoSegment[]> {
  if (isDataSaverActive() || !hibiki.sources.skipTimes) return [];
  return (await hibiki.sources.skipTimes(sourceId, animeId, episodeNumber, durationMs, null)).segments;
}

/** Whether a link already carries its own opening or ending - then AniSkip is not asked. */
export function hasOwnSkipSegments(segments: VideoSegment[] | null | undefined): boolean {
  return !!segments?.some((segment) => segment.type === "OPENING" || segment.type === "ENDING");
}
