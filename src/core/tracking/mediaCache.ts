import type { TrackerId, TrackerMediaDetails } from "@shared/types";
import { DAY, readMetadata, readPublicBatch, writeMetadata } from "../metadata";
import { cacheHit } from "../traffic";

const hosts = { anilist: "https://graphql.anilist.co", mal: "https://api.myanimelist.net", shikimori: "https://shikimori.one" };
export type Names = Pick<TrackerMediaDetails, "names" | "year" | "format">;
export const titleLifetime = (finished?: boolean) => finished ? 90 * DAY : DAY / 2;

export async function cachedNames(tracker: TrackerId, ids: number[]) {
  const result = await readPublicBatch<Names>("names:" + tracker, ids);
  for (const _id of result.keys()) cacheHit(hosts[tracker]);
  return result;
}

export function saveNames(tracker: TrackerId, malId: number, { names, year, format }: Names, finished?: boolean) {
  return writeMetadata("names:" + tracker, String(malId), { names, year, format }, titleLifetime(finished));
}

// Only public title fields enter this cache. Entry reads and writes bypass it.
export async function cardDetails(tracker: TrackerId, id: number, load: () => Promise<TrackerMediaDetails>) {
  const key = tracker + ":" + id;
  const title = await readMetadata<Omit<TrackerMediaDetails, "description">>("title", key);
  const description = await readMetadata<string | null>("description", key);
  if (title && description) {
    cacheHit(hosts[tracker]);
    return { ...title.value, description: description.value };
  }
  const media = await load();
  if (media.id !== id) return media;
  const { description: text, ...fields } = media;
  await writeMetadata("title", key, fields, titleLifetime(media.finished));
  await writeMetadata("description", key, text, 30 * DAY);
  if (media.malId) {
    const names = tracker === "shikimori" && media.altTitle ? [media.altTitle, media.title] : media.names;
    await saveNames(tracker, media.malId, { ...media, names }, media.finished);
  }
  return media;
}
