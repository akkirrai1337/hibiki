import { eq } from "drizzle-orm";
import type { AnimeTitle } from "@shared/types";
import { library, trackerLinks, metadataCache } from "../db/schema";
import { getPlatform } from "../platform";
import { writeMetadata } from "../metadata";
import { anilistQuery } from "./anilist";
import { anilistFormatToType } from "./matching";

export async function rememberMalId(service: string, id: number, malId?: number | null) {
  if (malId && Number.isSafeInteger(malId) && malId > 0) {
    await writeMetadata("mal-id", service + ":" + id, { service, id, malId }, Number.MAX_SAFE_INTEGER - Date.now() - 60_000);
  }
}

// Resolve only links that lack a local mapping. AniList's native id is never a MAL id.
async function resolveLegacy(ids: number[], mapped: Map<string, number>) {
  for (let i = 0; i < ids.length; i += 50) {
    try {
      const page = await anilistQuery<{ Page: { media: { id: number; idMal?: number }[] } }>(null,
        "query ($ids: [Int]) { Page(perPage: 50) { media(id_in: $ids, type: ANIME) { id idMal } } }", { ids: ids.slice(i, i + 50) });
      for (const item of page.Page.media) {
        if (!item.idMal) continue;
        mapped.set("anilist:" + item.id, item.idMal);
        await rememberMalId("anilist", item.id, item.idMal);
      }
    } catch {
      break; // The regular matching path remains available.
    }
  }
}

export async function importLinks(sourceId: string, requested: Set<number>, resolveAniList = true) {
  const db = getPlatform().db.get();
  const rows = await db.select().from(trackerLinks).where(eq(trackerLinks.sourceId, sourceId)).all();
  const titles = new Map<string, AnimeTitle>();
  const ids = new Map<string, Set<number>>();
  const add = (id: string, malId?: number | null) => {
    if (!malId || !Number.isSafeInteger(malId) || malId <= 0) return;
    const set = ids.get(id) ?? new Set<number>();
    set.add(malId);
    ids.set(id, set);
  };
  for (const row of await db.select().from(library).where(eq(library.sourceId, sourceId)).all()) {
    try {
      const anime = JSON.parse(row.animeJson) as AnimeTitle;
      if (anime.id !== row.animeId) continue;
      titles.set(row.animeId, anime);
      add(row.animeId, anime.malId);
    } catch { /* incomplete snapshot */ }
  }
  const mapped = new Map<string, number>();
  for (const row of await db.select().from(metadataCache).where(eq(metadataCache.scope, "mal-id")).all()) {
    try {
      const { service, id, malId } = JSON.parse(row.payload);
      mapped.set(service + ":" + id, malId);
    } catch { /* ignore unreadable mapping */ }
  }
  const missing: number[] = [];
  for (const row of rows) {
    if (!row.remoteId) continue;
    const known = mapped.get(row.tracker + ":" + row.remoteId);
    if (row.tracker === "anilist" && !known) missing.push(row.remoteId);
    else add(row.animeId, known ?? row.remoteId);
  }
  const local = new Set([...ids.values()].flatMap((set) => [...set]));
  if (resolveAniList && missing.length && [...requested].some((id) => !local.has(id))) {
    await resolveLegacy([...new Set(missing)], mapped);
    for (const row of rows) if (row.tracker === "anilist") add(row.animeId, mapped.get("anilist:" + row.remoteId));
  }
  // Conflicting seasons, sources with duplicates or incompatible metadata need normal matching.
  const byMal = new Map<number, string | null>();
  for (const [id, values] of ids) {
    for (const mal of values) byMal.set(mal, values.size === 1 && !byMal.has(mal) ? id : null);
  }
  return (malId?: number | null, year?: number | null, format?: string | null) => {
    const id = malId && byMal.get(malId);
    if (!id) return undefined;
    const title = titles.get(id);
    if (year && title?.year && Math.abs(year - title.year) > 1) return undefined;
    const type = anilistFormatToType(format?.toUpperCase());
    const actual = anilistFormatToType(title?.type?.toUpperCase());
    if (type && actual && type !== actual) return undefined;
    return id;
  };
}
