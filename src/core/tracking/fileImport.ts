// Reading a list out of an exported file: MyAnimeList's XML export, or a JSON export as the sites
// and third-party tools write them. Pure - the caller reads the file, this only understands its
// text.
//
// JSON is accepted in the shapes that actually circulate: MAL's API dump ({ node, list_status }),
// a flat MAL-style array (id/title/num_watched_episodes/status/score) and Shikimori-style user
// rates (target_id/target_type/episodes/status, with an embedded anime). Unknown keys are ignored,
// and rows without a title are dropped.
import type { TrackerStatus } from "@shared/types";

export interface FileListEntry {
  /** MAL id when the file carries one. Shikimori's own ids are not MAL ids and are never used as such. */
  malId: number | null;
  title: string;
  /** Release year and format (TV, Movie...) when the file has them: they settle a match by name. */
  year: number | null;
  format: string | null;
  progress: number;
  status: TrackerStatus | null;
  score: number | null;
}

const STATUSES: Record<string, TrackerStatus> = {
  watching: "watching",
  "1": "watching",
  reading: "watching",
  completed: "completed",
  "2": "completed",
  "on hold": "on_hold",
  "on-hold": "on_hold",
  on_hold: "on_hold",
  "3": "on_hold",
  dropped: "dropped",
  "4": "dropped",
  "plan to watch": "planned",
  "plan to read": "planned",
  plan_to_watch: "planned",
  plan_to_read: "planned",
  planned: "planned",
  "6": "planned",
  rewatching: "rewatching",
  rereading: "rewatching",
};

function statusOf(value: unknown): TrackerStatus | null {
  if (value == null) return null;
  return STATUSES[String(value).trim().toLowerCase()] ?? null;
}

function numberOf(value: unknown): number | null {
  if (typeof value === "number" && Number.isFinite(value)) return value;
  if (typeof value === "string" && value.trim() !== "") {
    const parsed = Number(value);
    if (Number.isFinite(parsed)) return parsed;
  }
  return null;
}

function decodeEntities(value: string): string {
  return value
    .replace(/&#(\d+);/g, (_, code: string) => String.fromCodePoint(Number(code)))
    .replace(/&#x([0-9a-f]+);/gi, (_, code: string) => String.fromCodePoint(parseInt(code, 16)))
    .replace(/&amp;/g, "&")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'");
}

/** A tag's text. MAL's export wraps the free-text ones (titles, comments) in CDATA, whose content
 * is taken as it is; anything else is entity-decoded. */
function xmlTag(block: string, name: string): string | null {
  const match = new RegExp(`<${name}>([\\s\\S]*?)</${name}>`).exec(block);
  if (!match) return null;
  const text = match[1].trim();
  const cdata = /^<!\[CDATA\[([\s\S]*)\]\]>$/.exec(text);
  return cdata ? cdata[1].trim() : decodeEntities(text);
}

/** MAL's XML export: <myanimelist><anime><series_animedb_id>...</anime></myanimelist>. */
export function parseMalXml(xml: string): FileListEntry[] {
  const entries: FileListEntry[] = [];
  for (const block of xml.match(/<anime>[\s\S]*?<\/anime>/g) ?? []) {
    const malId = numberOf(xmlTag(block, "series_animedb_id"));
    const title = xmlTag(block, "series_title") ?? "";
    if (!title) continue;
    entries.push({
      malId: malId && malId > 0 ? malId : null,
      title,
      year: null,
      format: formatOf(xmlTag(block, "series_type")),
      progress: numberOf(xmlTag(block, "my_watched_episodes")) ?? 0,
      status: statusOf(xmlTag(block, "my_status")),
      score: numberOf(xmlTag(block, "my_score")) || null,
    });
  }
  return entries;
}

/** A release year out of a number or a date ("1998", "1998-04-03"); null when it is no year. */
function yearOf(...values: unknown[]): number | null {
  for (const value of values) {
    const text = typeof value === "number" ? String(value) : typeof value === "string" ? value.trim() : "";
    const match = /^(\d{4})(?:$|-)/.exec(text);
    if (match) {
      const year = Number(match[1]);
      if (year >= 1900 && year <= 2100) return year;
    }
  }
  return null;
}

/** The format as AniList spells it (TV, MOVIE, OVA...), which the matcher compares against. */
function formatOf(...values: unknown[]): string | null {
  for (const value of values) {
    if (typeof value !== "string") continue;
    const format = FORMATS[value.trim().toLowerCase().replace(/[\s-]+/g, "_")];
    if (format) return format;
  }
  return null;
}

const FORMATS: Record<string, string> = {
  tv: "TV",
  tv_short: "TV_SHORT",
  movie: "MOVIE",
  ova: "OVA",
  ona: "ONA",
  special: "SPECIAL",
  tv_special: "SPECIAL",
  music: "MUSIC",
};

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function record(value: unknown): Record<string, unknown> {
  return isRecord(value) ? value : {};
}

function firstString(...values: unknown[]): string | null {
  for (const value of values) {
    if (typeof value === "string" && value.trim().length > 0) return value.trim();
  }
  return null;
}

function firstNumber(...values: unknown[]): number | null {
  for (const value of values) {
    const parsed = numberOf(value);
    if (parsed != null) return parsed;
  }
  return null;
}

function rowFrom(value: unknown): FileListEntry | null {
  const row = record(value);
  // MAL's API dump wraps the media in node and the user's data in list_status.
  const node = record(row.node);
  const listStatus = record(row.list_status);
  // Shikimori's user rates carry target_id (a Shikimori id) and sometimes the anime itself.
  const shikimori = "target_id" in row || "target_type" in row;
  const anime = record(row.anime);
  const media = record(row.media);

  const title = firstString(
    node.title,
    anime.name,
    anime.russian,
    media.title,
    row.title,
    row.name,
    row.anime_title,
    row.series_title,
  );
  if (!title) return null;

  const malId = shikimori
    ? firstNumber(row.mal_id, row.malId, anime.mal_id, anime.malId)
    : firstNumber(row.mal_id, row.malId, row.anime_id, row.series_animedb_id, node.id, row.id);

  return {
    malId: malId && malId > 0 ? malId : null,
    title,
    year: yearOf(record(node.start_season).year, node.start_date, anime.aired_on, media.seasonYear, record(media.startDate).year, row.year, row.start_year, row.aired_on, row.start_date),
    format: formatOf(node.media_type, anime.kind, media.format, row.media_type, row.format, row.kind, row.type, row.series_type),
    progress:
      firstNumber(
        listStatus.num_watched_episodes,
        row.num_watched_episodes,
        row.my_watched_episodes,
        row.watched_episodes,
        row.episodes,
        row.progress,
      ) ?? 0,
    status: statusOf(listStatus.status ?? row.my_status ?? row.status),
    score: firstNumber(listStatus.score, row.my_score, row.score) || null,
  };
}

/** A JSON export: an array of rows, or an object holding one under a common key. */
export function parseJsonList(json: string): FileListEntry[] {
  const data = JSON.parse(json) as unknown;
  const rows = Array.isArray(data)
    ? data
    : isRecord(data) && Array.isArray(data.anime)
      ? data.anime
      : isRecord(data) && Array.isArray(data.data)
        ? data.data
        : isRecord(data) && Array.isArray(data.entries)
          ? data.entries
          : null;
  if (!rows) throw new Error("no list in the file");
  return rows.map(rowFrom).filter((entry): entry is FileListEntry => entry !== null);
}

/** Either format, decided by the text itself rather than the extension. */
export function parseListFile(fileName: string, content: string): FileListEntry[] {
  const trimmed = content.trim();
  if (trimmed.startsWith("<")) return parseMalXml(trimmed);
  try {
    return parseJsonList(trimmed);
  } catch {
    throw new Error(`${fileName} is neither a MyAnimeList XML export nor a JSON list`);
  }
}
