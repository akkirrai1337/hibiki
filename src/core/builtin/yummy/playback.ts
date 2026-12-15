// Episodes by dub, and each one's players. The site only lists player pages; turning one into a
// stream is the video extension's work (PlayerLink.resolver, runtime.ts), done for the player that is
// picked and no other.
import type { Episode, PlaybackGroup, PlayerLink, VideoSegment } from "@shared/types";
import { YUMMY_ID } from "@shared/builtInSources";
import type { SourceContext } from "../types";
import { get, link, SITE_URL, text } from "./api";

interface Skip { time: number; length: number }

export interface YummyVideo {
  video_id: number;
  number: string;
  title?: string | null;
  iframe_url?: string | null;
  data: { dubbing?: string | null; player?: string | null };
  skips?: { opening?: Skip | null; ending?: Skip | null } | null;
}

interface Player { id: string; name: string; streamLifetimeMs?: number }

// The ones the extension opens, best first. Alloha is not among them. CVH is last: its playlist does
// not always hold the dub it was listed under.
const PLAYERS: Player[] = [
  { id: "kodik", name: "Kodik", streamLifetimeMs: 3_600_000 },
  { id: "aksor", name: "Aksor" },
  { id: "vk", name: "VK" },
  { id: "cvh", name: "CVH" },
];

const withoutPrefix = (value: string | null | undefined, prefix: string) => {
  const trimmed = text(value) ?? "";
  return trimmed.startsWith(prefix) ? trimmed.slice(prefix.length).trim() : trimmed;
};
export const dubOf = (video: YummyVideo) => withoutPrefix(video.data.dubbing, "Озвучка");
const playerOf = (video: YummyVideo) => {
  const name = withoutPrefix(video.data.player, "Плеер").toLowerCase();
  return PLAYERS.find((player) => player.id === name) ?? null;
};
/** Its place in the order above; last for one the extension does not open. */
export const playerRank = (video: YummyVideo) => {
  const player = playerOf(video);
  return player ? PLAYERS.indexOf(player) : PLAYERS.length;
};

export function episodeNumber(value: string): number | null {
  const match = /\d+(?:\.\d+)?/.exec(String(value).replace(",", "."));
  return match ? Number(match[0]) : null;
}

/**
 * What the extension opens. It tells a player by its address, and VK's on the site is a page of the
 * site's own around a VK id: that id is handed over under VK's address.
 */
function playerUrl(video: YummyVideo): string | null {
  const url = link(video.iframe_url);
  if (!url || playerOf(video)?.id !== "vk") return url;
  const id = /[?&]id=([^&]+)/.exec(url)?.[1];
  return id ? `https://vk.com/video_ext.php?id=${id}` : url;
}

const videosOf = async (context: SourceContext, titleId: string) =>
  (await get<YummyVideo[] | null>(context, `/anime/${encodeURIComponent(titleId)}/videos`)) ?? [];

/** Only what can be played: an episode with no player the extension opens is not offered. */
export function groupsOf(videos: YummyVideo[]): PlaybackGroup[] {
  const dubs = new Map<string, Map<string, Episode>>();
  for (const video of videos) {
    const dub = dubOf(video);
    const number = episodeNumber(video.number);
    if (!dub || number === null || !playerOf(video) || !link(video.iframe_url)) continue;
    const episodes = dubs.get(dub) ?? new Map<string, Episode>();
    dubs.set(dub, episodes);
    if (!episodes.has(video.number)) episodes.set(video.number, { id: video.number, number, title: text(video.title) });
  }
  return [...dubs].map(([dub, episodes]) => ({ id: dub, title: dub, qualityLabel: null, episodes: [...episodes.values()].sort((a, b) => a.number - b.number) }));
}

function segmentsOf(skips: YummyVideo["skips"]): VideoSegment[] {
  const segment = (type: VideoSegment["type"], skip: Skip | null | undefined): VideoSegment[] =>
    skip && skip.time >= 0 && skip.length > 0 ? [{ type, startMs: skip.time * 1000, endMs: (skip.time + skip.length) * 1000 }] : [];
  return [...segment("OPENING", skips?.opening), ...segment("ENDING", skips?.ending)];
}

export function linksOf(videos: YummyVideo[], titleId: string, dub: string, episodeId: string): PlayerLink[] {
  const number = episodeNumber(episodeId);
  return videos
    .flatMap((video) => {
      const player = playerOf(video);
      const url = playerUrl(video);
      if (!player || !url || episodeNumber(video.number) !== number || (dub && dubOf(video) !== dub)) return [];
      const result: PlayerLink = {
        url,
        type: "EMBED",
        quality: null,
        headers: { Referer: `${SITE_URL}/` },
        playerName: player.name,
        translation: dubOf(video),
        segments: segmentsOf(video.skips),
        videoId: String(video.video_id),
        tokenLifetimeMs: player.streamLifetimeMs ?? null,
        resolver: {
          sourceId: YUMMY_ID,
          player: player.id,
          // The name the extension lists this player under. A CVH page cannot be opened by its
          // address: the extension looks its video up in the episode's own list.
          hosterName: `${text(video.data.dubbing) ?? "Озвучка"} (${player.name})`,
          episodeId: player.id === "cvh" ? `${titleId}|${video.number}` : null,
        },
      };
      return [{ result, rank: PLAYERS.indexOf(player) }];
    })
    .sort((a, b) => a.rank - b.rank)
    .map(({ result }) => result);
}

export async function playbackGroups(context: SourceContext, titleId: string): Promise<PlaybackGroup[]> {
  return groupsOf(await videosOf(context, titleId));
}

export async function playerLinks(context: SourceContext, titleId: string, groupId: string, episodeId: string): Promise<PlayerLink[]> {
  const links = linksOf(await videosOf(context, titleId), titleId, (groupId ?? "").trim(), episodeId);
  if (links.length === 0) throw new Error("YummyAnime could not find this episode");
  return links;
}
