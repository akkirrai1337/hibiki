// New-episode notices: which titles are watched, asking their sources when it is time, and what
// to tell the person. The decisions themselves are logic.ts.
//
// Watched: every ongoing title in "Watching", plus any title whose bell is on, minus any whose bell
// is off. Each check is two steps, so a title with nothing new costs only its light details:
//  1. the details (released episode count, next date, status) - unchanged count, nothing to do;
//  2. otherwise the episode list (from the title's snapshot when it still holds - titleSnapshots.ts),
//     looked at in the dub the last episode was watched in.
import { and, desc, eq, inArray, isNotNull, lt } from "drizzle-orm";
import type { AnimeTitle, EpisodeBell, NewEpisodeNotice, PlaybackGroup, StoredEpisodeNotice } from "@shared/types";
import type { ExtensionRuntime } from "../extensions/runtime";
import { episodeNotice, episodeWatch, library, watchProgress } from "../db/schema";
import { cacheAnime, getCachedAnime } from "../offlineCache";
import { logger } from "../logger";
import { getPlatform } from "../platform";
import { isFinished, nextCheckAt, nothingNewByDetails, withArrival, type NewEpisodes, type WatchState } from "./logic";

const getDb = () => getPlatform().db.get();
/** A title that has finished is not looked at again (its bell can still be turned on by hand). */
const NEVER = Number.MAX_SAFE_INTEGER;
/** At most this many titles per run: a run has to fit in the few minutes it is given. */
const PER_RUN = 12;
const MAX_LINK_CHECKS = 12;
const LIST_REFRESH_MS = 3 * 24 * 60 * 60_000;

type Row = typeof episodeWatch.$inferSelect;
type Runtime = Pick<ExtensionRuntime, "getById" | "getPlaybackGroups" | "list" | "hasPlayableLink">;

const toState = (row: Row): WatchState => ({
  groupId: row.groupId,
  knownCount: row.knownCount,
  knownMax: row.knownMax,
  arrivals: (() => {
    try {
      const parsed = JSON.parse(row.arrivals) as unknown;
      return Array.isArray(parsed) ? parsed.filter((at): at is number => typeof at === "number") : [];
    } catch {
      return [];
    }
  })(),
  waitingSince: row.waitingSince,
  nextEpisodeAt: row.nextEpisodeAt,
  failures: row.failures,
});

function titleOf(anime: AnimeTitle | null, fallback: string): string {
  return anime?.russianName || anime?.englishName || anime?.originalName || fallback;
}

/** Still to have new episodes, by what is known of it (the details cached last, else the library's
 * own copy): an ongoing, or an announced title whose first episode is still to come. */
function isOngoing(anime: AnimeTitle | null): boolean {
  if (!anime) return false;
  return !isFinished(anime.status ?? null, anime.availableEpisodeCount ?? null, anime.episodeCount ?? null);
}

async function rowFor(sourceId: string, animeId: string): Promise<Row | undefined> {
  return getDb().select().from(episodeWatch).where(and(eq(episodeWatch.sourceId, sourceId), eq(episodeWatch.animeId, animeId))).get();
}

/** The titles watched for new episodes right now, each with a state row (made due at once if new). */
async function watchedTitles(runtime: Runtime, now: number): Promise<Array<{ row: Row; anime: AnimeTitle | null }>> {
  const installed = new Set(runtime.list().map((source) => source.id));
  const rows = await getDb().select().from(episodeWatch).all();
  const bySource = new Map(rows.map((row) => [`${row.sourceId}\n${row.animeId}`, row]));
  const watching = await getDb().select().from(library).where(eq(library.category, "watching")).all();
  const result: Array<{ row: Row; anime: AnimeTitle | null }> = [];
  const seen = new Set<string>();
  const consider = async (sourceId: string, animeId: string, libraryJson: string | null) => {
    const key = `${sourceId}\n${animeId}`;
    if (seen.has(key) || !installed.has(sourceId)) return;
    seen.add(key);
    const existing = bySource.get(key);
    if (existing?.bell === "off") return;
    const anime = (await getCachedAnime(sourceId, animeId).catch(() => null)) ?? (libraryJson ? (JSON.parse(libraryJson) as AnimeTitle) : null);
    // A title still waiting for its last episode to turn up playable stays watched even once its
    // details say it has finished: the wait is what is left to do.
    if (existing?.bell !== "on" && existing?.waitingSince == null && !isOngoing(anime)) return;
    let row = existing;
    if (!row) {
      await getDb().insert(episodeWatch).values({ sourceId, animeId, nextCheckAt: now }).onConflictDoNothing().run();
      row = await rowFor(sourceId, animeId);
    }
    if (row) result.push({ row, anime });
  };
  for (const entry of watching) await consider(entry.sourceId, entry.animeId, entry.animeJson);
  for (const row of rows) if (row.bell === "on") await consider(row.sourceId, row.animeId, null);
  return result;
}

async function followedGroup(sourceId: string, animeId: string): Promise<string | null> {
  const last = await getDb()
    .select({ groupId: watchProgress.groupId })
    .from(watchProgress)
    .where(and(eq(watchProgress.sourceId, sourceId), eq(watchProgress.titleId, animeId), isNotNull(watchProgress.groupId)))
    .orderBy(desc(watchProgress.updatedAt))
    .limit(1)
    .get();
  return last?.groupId ?? null;
}

async function watchedNumbers(sourceId: string, animeId: string): Promise<Set<number>> {
  const rows = await getDb()
    .select({ number: watchProgress.episodeNumber })
    .from(watchProgress)
    .where(and(eq(watchProgress.sourceId, sourceId), eq(watchProgress.titleId, animeId), eq(watchProgress.watched, true)))
    .all();
  return new Set(rows.map((row) => row.number));
}

interface EpisodeMemory {
  checkedAt: number;
  groups: string[];
  episodes: string[];
  cursor: number;
}

function readEpisodeMemory(raw: string | null): EpisodeMemory {
  if (raw) {
    try {
      const saved = JSON.parse(raw) as EpisodeMemory | null;
      if (saved && Array.isArray(saved.groups) && Array.isArray(saved.episodes)) return saved;
    } catch {
      // Fall back to the earlier database's episode-number watermark.
    }
  }
  return { checkedAt: 0, groups: [], episodes: [], cursor: 0 };
}

async function findPlayableNew(
  runtime: Runtime,
  sourceId: string,
  animeId: string,
  groups: PlaybackGroup[],
  groupId: string | null,
  knownMax: number | null,
  watched: ReadonlySet<number>,
  memory: EpisodeMemory,
): Promise<{ max: number | null; found: NewEpisodes | null; waiting: boolean; sawRelease: boolean }> {
  const followed = groupId ? groups.find((group) => group.id === groupId) : undefined;
  const furthest = (group: PlaybackGroup) => group.episodes.reduce((max, episode) => Math.max(max, episode.number), -Infinity);
  const candidates = followed ? [followed] : [...groups].sort((a, b) => furthest(b) - furthest(a));
  const max = candidates.reduce((top, group) => Math.max(top, furthest(group)), knownMax ?? -Infinity);
  const knownGroups = new Set(memory.groups);
  const seen = new Set(memory.episodes);
  const keyOf = (group: PlaybackGroup, id: string) => JSON.stringify([group.id, id]);
  const fresh: Array<{ group: PlaybackGroup; id: string; number: number; key: string }> = [];
  let sawRelease = false;
  for (const group of candidates) {
    for (const episode of group.episodes) {
      const key = keyOf(group, episode.id);
      if (seen.has(key)) continue;
      const baseline = !knownGroups.has(group.id) && (knownMax === null || episode.number <= knownMax);
      const alreadyWatched = watched.has(episode.number);
      if (baseline || alreadyWatched) {
        seen.add(key);
        if (!baseline) sawRelease = true;
      } else {
        sawRelease = true;
        fresh.push({ group, id: episode.id, number: episode.number, key });
      }
    }
    knownGroups.add(group.id);
  }
  const announced = new Set<number>();
  let chosen: PlaybackGroup | undefined;
  let firstEpisodeId = "";
  fresh.sort((a, b) => candidates.indexOf(a.group) - candidates.indexOf(b.group) || a.number - b.number);
  const start = fresh.length ? (memory.cursor || 0) % fresh.length : 0;
  let attempts = 0;
  for (let step = 0; step < Math.min(fresh.length, MAX_LINK_CHECKS); step++) {
    const entry = fresh[(start + step) % fresh.length];
    if (!entry) break;
    if (chosen && entry.group.id !== chosen.id) break;
    attempts++;
    if (!await runtime.hasPlayableLink(sourceId, animeId, entry.group.id, entry.id).catch(() => false)) continue;
    if (!chosen) {
      chosen = entry.group;
      firstEpisodeId = entry.id;
    }
    if (entry.number < (chosen.episodes.find((episode) => episode.id === firstEpisodeId)?.number ?? Infinity)) firstEpisodeId = entry.id;
    announced.add(entry.number);
    seen.add(entry.key);
  }
  if (!followed) {
    for (const entry of fresh) if (entry.group.id !== chosen?.id && announced.has(entry.number)) seen.add(entry.key);
  }
  memory.groups = [...knownGroups];
  memory.episodes = [...seen];
  memory.cursor = start + attempts;
  const numbers = [...announced].sort((a, b) => a - b);
  return {
    max: Number.isFinite(max) ? max : null,
    found: chosen ? { group: chosen, numbers, firstEpisodeId } : null,
    waiting: fresh.some((entry) => !seen.has(entry.key))
      || (!!followed && groups.some((group) => furthest(group) > furthest(followed))),
    sawRelease,
  };
}

/** Epoch ms, whatever the source sent (some send seconds). */
const asMs = (at: number | null | undefined) => (at == null || at <= 0 ? null : at < 1e12 ? at * 1000 : at);

async function checkOne(runtime: Runtime, row: Row, now: number): Promise<NewEpisodeNotice | null> {
  const { sourceId, animeId } = row;
  const state = toState(row);
  const memory = readEpisodeMemory(row.knownEpisodes);
  state.groupId = await followedGroup(sourceId, animeId);
  let notice: NewEpisodeNotice | null = null;
  let outcome: "new" | "nothing" | "waiting" | "failed" = "nothing";
  let finished = false;
  try {
    const details = await runtime.getById(sourceId, animeId);
    // Cached as the title page would: the snapshot's freshness is read from it.
    await cacheAnime(sourceId, animeId, details).catch(() => undefined);
    const count = details.availableEpisodeCount ?? null;
    state.nextEpisodeAt = asMs(details.nextEpisodeAt);
    const countRose = count !== null && state.knownCount !== null && count > state.knownCount;
    if (countRose) state.arrivals = withArrival(state.arrivals, now);
    if (state.groupId !== row.groupId || state.knownMax === null || !nothingNewByDetails(state, count)
      || !memory.checkedAt || now - memory.checkedAt >= LIST_REFRESH_MS) {
      const groups: PlaybackGroup[] = await runtime.getPlaybackGroups(sourceId, animeId);
      const { max, found, waiting, sawRelease } = await findPlayableNew(runtime, sourceId, animeId, groups, state.groupId, state.knownMax, await watchedNumbers(sourceId, animeId), memory);
      const knownBefore = state.knownMax;
      state.knownMax = max;
      memory.checkedAt = now;
      const waitingForDub = knownBefore !== null && !!state.groupId && !sawRelease && countRose;
      state.waitingSince = waiting || waitingForDub ? state.waitingSince ?? now : null;
      if (state.waitingSince !== null) outcome = "waiting";
      if (found) {
        if (!countRose && count === null) state.arrivals = withArrival(state.arrivals, now);
        outcome = "new";
        notice = {
          sourceId,
          animeId,
          title: titleOf(details, animeId),
          posterUrl: details.posterUrl ?? null,
          groupId: found.group.id,
          groupTitle: found.group.title,
          episodeId: found.firstEpisodeId,
          numbers: found.numbers,
        };
      }
    }
    if (count !== null) state.knownCount = count;
    finished = isFinished(details.status ?? null, count, details.episodeCount ?? null) && state.waitingSince === null;
    state.failures = 0;
  } catch (error) {
    outcome = "failed";
    state.failures += 1;
    logger.warn("episodes", `${sourceId}/${animeId}: check failed (${error instanceof Error ? error.message : String(error)})`);
  }
  const next = finished && row.bell !== "on" ? NEVER : nextCheckAt(state, now, outcome);
  await getDb()
    .update(episodeWatch)
    .set({
      groupId: state.groupId,
      knownCount: state.knownCount,
      knownMax: state.knownMax,
      knownEpisodes: JSON.stringify(memory),
      arrivals: JSON.stringify(state.arrivals),
      waitingSince: state.waitingSince,
      nextEpisodeAt: state.nextEpisodeAt,
      failures: state.failures,
      nextCheckAt: next,
      checkedAt: now,
    })
    .where(and(eq(episodeWatch.sourceId, sourceId), eq(episodeWatch.animeId, animeId)))
    .run();
  logger.info(
    "episodes",
    `${sourceId}/${animeId}: ${outcome}${notice ? ` (episodes ${notice.numbers.join(", ")})` : ""}, known up to ${state.knownMax ?? "?"}` +
      `${state.groupId ? ` in ${state.groupId}` : ""}, next check ${next === NEVER ? "never (finished)" : new Date(next).toISOString()}`,
  );
  return notice;
}

let running: Promise<NewEpisodeNotice[]> | null = null;

/** Checks every watched title whose time has come; the notices for what came out. One run at a time. */
export function checkDue(runtime: Runtime, now = Date.now()): Promise<NewEpisodeNotice[]> {
  running ??= (async () => {
    try {
      const titles = await watchedTitles(runtime, now);
      const due = titles.filter(({ row }) => row.nextCheckAt <= now).sort((a, b) => a.row.nextCheckAt - b.row.nextCheckAt).slice(0, PER_RUN);
      if (due.length > 0) logger.info("episodes", `checking ${due.length} of ${titles.length} watched title(s)`);
      const notices: NewEpisodeNotice[] = [];
      for (const { row } of due) {
        const notice = await checkOne(runtime, row, now);
        if (notice) notices.push(notice);
      }
      await keepNotices(notices, now);
      return notices;
    } finally {
      running = null;
    }
  })();
  return running;
}

/** How long the bell's list keeps what the checks found. */
const NOTICE_KEEP_MS = 30 * 24 * 60 * 60 * 1000;

/** Keeps what a check found for the bell's list, dropping what is older than a month. */
async function keepNotices(notices: NewEpisodeNotice[], now: number): Promise<void> {
  const db = getDb();
  if (notices.length > 0) {
    await db.insert(episodeNotice).values(notices.map((notice) => ({
      sourceId: notice.sourceId,
      animeId: notice.animeId,
      title: notice.title,
      posterUrl: notice.posterUrl,
      groupId: notice.groupId,
      groupTitle: notice.groupTitle,
      episodeId: notice.episodeId,
      numbers: JSON.stringify(notice.numbers),
      createdAt: now,
    }))).run();
  }
  await db.delete(episodeNotice).where(lt(episodeNotice.createdAt, now - NOTICE_KEEP_MS)).run();
}

/** What the checks found in the last month, newest first. */
export async function listNotices(now = Date.now()): Promise<StoredEpisodeNotice[]> {
  const rows = await getDb().select().from(episodeNotice).orderBy(desc(episodeNotice.createdAt), desc(episodeNotice.id)).all();
  const kept = rows.filter((row) => row.createdAt >= now - NOTICE_KEEP_MS);
  // The source gave no poster when it was found: the title's own, from the cache or the library.
  const posters = new Map<string, string | null>();
  for (const row of kept) {
    const key = `${row.sourceId}\n${row.animeId}`;
    if (row.posterUrl || posters.has(key)) continue;
    posters.set(key, await posterOf(row.sourceId, row.animeId).catch(() => null));
  }
  return kept.map((row) => ({
    ...row,
    posterUrl: row.posterUrl ?? posters.get(`${row.sourceId}\n${row.animeId}`) ?? null,
    numbers: JSON.parse(row.numbers) as number[],
  }));
}

async function posterOf(sourceId: string, animeId: string): Promise<string | null> {
  const cached = await getCachedAnime(sourceId, animeId);
  if (cached?.posterUrl) return cached.posterUrl;
  const entry = await getDb().select({ animeJson: library.animeJson }).from(library)
    .where(and(eq(library.sourceId, sourceId), eq(library.animeId, animeId))).get();
  return entry ? ((JSON.parse(entry.animeJson) as AnimeTitle).posterUrl ?? null) : null;
}

export async function markNoticesRead(ids: number[]): Promise<void> {
  if (ids.length === 0) return;
  await getDb().update(episodeNotice).set({ read: true }).where(inArray(episodeNotice.id, ids)).run();
}

/** The title page's bell: "auto" follows the library (an ongoing in "Watching"). */
export async function getBell(sourceId: string, animeId: string): Promise<EpisodeBell> {
  const row = await rowFor(sourceId, animeId);
  return row?.bell === "on" || row?.bell === "off" ? row.bell : "auto";
}

export async function setBell(sourceId: string, animeId: string, bell: EpisodeBell): Promise<void> {
  const value = bell === "auto" ? null : bell;
  await getDb()
    .insert(episodeWatch)
    .values({ sourceId, animeId, bell: value, nextCheckAt: Date.now() })
    .onConflictDoUpdate({ target: [episodeWatch.sourceId, episodeWatch.animeId], set: { bell: value, nextCheckAt: Date.now() } })
    .run();
}
