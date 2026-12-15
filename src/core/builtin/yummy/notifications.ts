// What the site has to say to the account: new episodes of the dubs it follows, and what happened to
// its comments and reviews. And the following itself, which the site keeps per dub and player.
import type { EpisodeSubscription, SourceNotification } from "@shared/types";
import type { SourceContext } from "../types";
import { callApi, keepSession, requireAccount, SITE_URL, text, withQuery } from "./api";
import { dubOf, episodeNumber, playerRank, type YummyVideo } from "./playback";

/** The kinds the app has a place for. The site also tells of friends, messages, news and posts. */
const EPISODE_TYPES = ["anime_episode", "animeupdate"];
const TYPES = [...EPISODE_TYPES, "comment", "review"];
const LIMIT = 50;

interface YummyNotification {
  id: number;
  date?: number | null;
  title_html?: string | null;
  text_html?: string | null;
  click_uri?: string | null;
  type?: string | null;
  viewed?: boolean | number | null;
}

const ENTITIES: Record<string, string> = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'", nbsp: " ", laquo: "«", raquo: "»", mdash: "—", ndash: "–", hellip: "…" };

/** The words of the site's HTML, and of the [tags] its comments are written with. */
export function plainText(html: string | null | undefined): string {
  return (html ?? "")
    .replace(/<br\s*\/?>|<\/(?:p|div|li)>/gi, "\n")
    .replace(/<[^>]*>/g, "")
    .replace(/\[\/?(?:ник|спойлер)[^\]]*\]/gi, "")
    .replace(/&(?:#(\d+)|#x([\da-f]+)|([a-z]+));/gi, (entity: string, decimal?: string, hex?: string, name?: string) =>
      name ? ENTITIES[name.toLowerCase()] ?? entity : String.fromCodePoint(Math.min(0x10ffff, decimal ? Number(decimal) : parseInt(hex!, 16))))
    .replace(/[^\S\n]+/g, " ")
    .replace(/ ?\n\s*/g, "\n")
    .trim();
}

function toNotification(item: YummyNotification): SourceNotification {
  const path = text(item.click_uri);
  const alias = /\/catalog\/item\/([^/?#]+)/.exec(path ?? "")?.[1];
  return {
    id: String(item.id),
    kind: EPISODE_TYPES.includes(item.type ?? "") ? "episode" : item.type === "review" ? "review" : "comment",
    title: plainText(item.title_html),
    text: plainText(item.text_html),
    createdAt: (item.date ?? 0) * 1000,
    read: !!item.viewed,
    animeId: alias ? decodeURIComponent(alias) : null,
    url: path ? new URL(path, SITE_URL).href : null,
  };
}

export async function listNotifications(context: SourceContext): Promise<SourceNotification[]> {
  requireAccount(context);
  // Asked for regularly while the app is open, so this is where the session is kept alive.
  await keepSession(context);
  const items = (await callApi<YummyNotification[] | null>(context, "GET", withQuery("/profile/notifications", { limit: LIMIT, type: TYPES.join(",") }))) ?? [];
  return items.filter((item) => TYPES.includes(item.type ?? "")).map(toNotification);
}

/** One by one: the site's "read all" would also mark the kinds the app does not show. */
export async function readNotifications(context: SourceContext, request: { ids: string[] }): Promise<boolean> {
  requireAccount(context);
  for (const id of request.ids) await callApi(context, "POST", `/profile/notifications/${encodeURIComponent(id)}/read`);
  return true;
}

type FollowableVideo = YummyVideo & { subscribed?: boolean | null };

const videosFor = async (context: SourceContext, animeId: string) =>
  (await callApi<FollowableVideo[] | null>(context, "GET", `/anime/${encodeURIComponent(animeId)}/videos`)) ?? [];

const followedIn = (videos: FollowableVideo[]): EpisodeSubscription => ({ groupIds: [...new Set(videos.filter((video) => video.subscribed).map(dubOf))] });

export async function getSubscription(context: SourceContext, request: { animeId: string }): Promise<EpisodeSubscription> {
  requireAccount(context);
  return followedIn(await videosFor(context, request.animeId));
}

/** Following a dub is following one video of it: the player that has got the furthest, the best of equals. */
export function videoToFollow<T extends YummyVideo>(videos: T[], dub: string): T | null {
  const furthest = (video: YummyVideo) => episodeNumber(video.number) ?? 0;
  return videos.filter((video) => dubOf(video) === dub).sort((a, b) => furthest(b) - furthest(a) || playerRank(a) - playerRank(b))[0] ?? null;
}

/** Follows the dub given, or with none stops following the title in every dub. */
export async function setSubscription(context: SourceContext, request: { animeId: string; groupId: string | null }): Promise<EpisodeSubscription> {
  requireAccount(context);
  const videos = await videosFor(context, request.animeId);
  if (request.groupId !== null) {
    const video = videoToFollow(videos, request.groupId);
    if (!video) throw new Error("YummyAnime has no such dub for this title");
    await callApi(context, "PUT", `/video/${video.video_id}/subscribe`);
    return { groupIds: [...new Set([...followedIn(videos).groupIds, request.groupId])] };
  }
  // One per dub and player is what the site counts.
  const followed = new Map(videos.filter((video) => video.subscribed).map((video) => [`${video.data.dubbing}\n${video.data.player}`, video]));
  for (const video of followed.values()) await callApi(context, "DELETE", `/video/${video.video_id}/subscribe`);
  return { groupIds: [] };
}
