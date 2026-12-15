// What the account watched on the site, newest first.
import type { SourceWatch } from "@shared/types";
import type { SourceContext } from "../types";
import { callApi, get, requireAccount, text, withQuery } from "./api";
import { dubOf, episodeNumber, type YummyVideo } from "./playback";

interface YummyWatch {
  anime_id: number;
  video_id: number;
  ep_title?: string | null;
  /** Seconds, both; `date` too. */
  end_time?: number | null;
  duration?: number | null;
  date?: number | null;
}

/** The titles watched last get the dub as well, so their cards open the episode itself. A request each. */
const TITLES_WITH_DUB = 12;

export async function listWatched(context: SourceContext, request: { offset: number; limit: number }): Promise<SourceWatch[]> {
  requireAccount(context);
  const items = (await callApi<YummyWatch[] | null>(context, "GET", withQuery("/video/watch-history", { limit: request.limit, offset: request.offset }))) ?? [];
  const latest = request.offset === 0 ? [...new Set(items.map((item) => item.anime_id))].slice(0, TITLES_WITH_DUB) : [];
  const dubs = new Map<number, string>();
  await Promise.all(latest.map(async (animeId) => {
    const videos = await get<YummyVideo[] | null>(context, `/anime/${animeId}/videos`).catch(() => null);
    for (const video of videos ?? []) dubs.set(video.video_id, dubOf(video));
  }));
  return items.map((item) => {
    // The site's name for an episode is its number, which is also the episode's id here.
    const episode = text(item.ep_title) ?? "";
    return {
      animeId: String(item.anime_id),
      episodeId: episode,
      episodeNumber: episodeNumber(episode) ?? 0,
      groupId: dubs.get(item.video_id) || null,
      positionMs: Math.round((item.end_time ?? 0) * 1000),
      durationMs: Math.round((item.duration ?? 0) * 1000),
      watchedAt: (item.date ?? 0) * 1000,
    };
  });
}
