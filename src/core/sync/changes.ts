// Device sync, the data half: what changed here since a point, and folding in what changed elsewhere.
//
// Every synced table carries a change number (change_seq) that triggers set on each write, from one
// counter per database (migration 0018). "Everything after N" is then a plain query, whoever made the
// change - this device, or another one whose change was applied here (it travels on, so a third
// device gets it too). Deletions leave a tombstone, written by the same triggers.
//
// Merging is per row and needs no shared clock beyond each change's own time:
// - library: the later category change wins (updated_at, set only when the category changes);
// - progress: the later save wins, but "watched" never goes back to unwatched;
// - ratings: the later rating wins;
// - xp: events are added once each (by uid);
// - daily activity: each device's own row per day only grows, so the larger value is the right one;
// - a deletion beats a change made before it, and loses to one made after.
import { and, asc, eq, gt, sql } from "drizzle-orm";
import { cachedAnime, dailyActivity, library, syncState, syncTombstones, titleRatings, watchProgress, xpEvents } from "../db/schema";
import { encodeCompletedEpisodeKeys, parseCompletedEpisodeKeys } from "../db/completedEpisodeKeys";
import { getPlatform } from "../platform";
import { syncedResumePosition, thumbnailMatchesPosition } from "@shared/resumePositions";

const getDb = () => getPlatform().db.get();
const SEP = "\u001f";

export type LibraryRow = Omit<typeof library.$inferSelect, "changeSeq">;
export type ProgressRow = Omit<typeof watchProgress.$inferSelect, "changeSeq" | "resumeState" | "thumbnailPositionMs"> & {
  resumeState?: string | null;
  thumbnailPositionMs?: number | null;
};
export type RatingRow = Omit<typeof titleRatings.$inferSelect, "changeSeq">;
export type XpRow = Omit<typeof xpEvents.$inferSelect, "changeSeq" | "id">;
export type ActivityRow = Omit<typeof dailyActivity.$inferSelect, "changeSeq" | "completedEpisodeKeys"> & { completedEpisodeKeys?: string | null };
export interface Tombstone {
  tbl: SyncedTable;
  key: string;
  deletedAt: number;
}
export type SyncedTable = "library" | "watch_progress" | "title_ratings" | "xp_events" | "daily_activity";

/** One batch of changes, in change-number order up to `upTo`. */
export interface ChangeSet {
  /** The highest change number this batch covers; the next batch asks for what comes after it. */
  upTo: number;
  /** More changes are waiting after `upTo`. */
  more: boolean;
  library: LibraryRow[];
  progress: ProgressRow[];
  ratings: RatingRow[];
  xp: XpRow[];
  activity: ActivityRow[];
  tombstones: Tombstone[];
  /**
   * The cached card data (name, poster, ...) of the titles this batch's progress and ratings are
   * about. Not a synced table - a cache rides along so the other device can draw those titles before,
   * or without, asking a source it may not have. Absent from batches of builds that predate it.
   */
  titles?: TitleCacheRow[];
}

export type TitleCacheRow = typeof cachedAnime.$inferSelect;

/** A batch with nothing in it, standing at `upTo`: a request that only asks. */
export const noChanges = (upTo: number): ChangeSet => ({ upTo, more: false, library: [], progress: [], ratings: [], xp: [], activity: [], tombstones: [] });

// Per table and batch. Progress rows can carry a frame thumbnail (tens of kilobytes), so fewer.
const BATCH_ROWS = 400;
const BATCH_PROGRESS_ROWS = 80;

export async function deviceId(): Promise<string> {
  const row = await getDb().select({ value: syncState.value }).from(syncState).where(eq(syncState.key, "device_id")).get();
  if (!row) throw new Error("This database has no device id - migration 0018 has not run");
  return row.value;
}

export async function currentSeq(): Promise<number> {
  const row = await getDb().select({ value: syncState.value }).from(syncState).where(eq(syncState.key, "seq")).get();
  return Number(row?.value ?? 0);
}

/**
 * The changes made after change number `since`, at most one batch of them.
 *
 * Each table is read up to its own limit in change order. When a table fills its limit, its last
 * change number is a cut: every table's rows past the lowest such cut wait for the next batch, so a
 * batch is always "everything up to `upTo`" and nothing is skipped between batches.
 *
 * `upTo` never exceeds the counter as it stood *before* the tables were read. A write that lands
 * while they are being read gets a number above that, so it is left for the next batch; reading the
 * counter afterwards would put the bound past a change this batch does not contain, and the cursor
 * would move over it for good. The same bound also pulls back a cursor that is ahead of this
 * database's counter (a database restored from an older copy), so what it changes next is sent.
 */
export async function collectChanges(since: number): Promise<ChangeSet> {
  const db = getDb();
  const head = await currentSeq();
  const read = async <T extends { changeSeq: number }>(rows: T[] | Promise<T[]>, limit: number) => {
    const list = await rows;
    return { list, full: list.length >= limit, last: list.at(-1)?.changeSeq ?? 0 };
  };
  const [lib, prog, rat, xp, act, tomb] = await Promise.all([
    read(db.select().from(library).where(gt(library.changeSeq, since)).orderBy(asc(library.changeSeq)).limit(BATCH_ROWS).all(), BATCH_ROWS),
    read(db.select().from(watchProgress).where(gt(watchProgress.changeSeq, since)).orderBy(asc(watchProgress.changeSeq)).limit(BATCH_PROGRESS_ROWS).all(), BATCH_PROGRESS_ROWS),
    read(db.select().from(titleRatings).where(gt(titleRatings.changeSeq, since)).orderBy(asc(titleRatings.changeSeq)).limit(BATCH_ROWS).all(), BATCH_ROWS),
    read(db.select().from(xpEvents).where(gt(xpEvents.changeSeq, since)).orderBy(asc(xpEvents.changeSeq)).limit(BATCH_ROWS).all(), BATCH_ROWS),
    read(db.select().from(dailyActivity).where(gt(dailyActivity.changeSeq, since)).orderBy(asc(dailyActivity.changeSeq)).limit(BATCH_ROWS).all(), BATCH_ROWS),
    read(db.select().from(syncTombstones).where(gt(syncTombstones.changeSeq, since)).orderBy(asc(syncTombstones.changeSeq)).limit(BATCH_ROWS).all(), BATCH_ROWS),
  ]);
  const all = [lib, prog, rat, xp, act, tomb];
  const cuts = all.filter((part) => part.full).map((part) => part.last);
  const upTo = Math.min(head, ...cuts);
  const keep = <T extends { changeSeq: number }>(rows: T[]) => rows.filter((row) => row.changeSeq <= upTo);
  const strip = <T extends { changeSeq: number }>({ changeSeq: _seq, ...rest }: T) => rest;
  const progress = keep(prog.list).map(strip);
  const ratings = keep(rat.list).map(strip);
  return {
    upTo,
    more: cuts.length > 0,
    library: keep(lib.list).map(strip),
    progress,
    ratings,
    titles: await cachedTitlesFor([...progress.map((row) => ({ sourceId: row.sourceId, animeId: row.titleId })), ...ratings]),
    xp: keep(xp.list).map(({ id: _id, ...row }) => strip(row)),
    activity: keep(act.list).map(strip),
    tombstones: keep(tomb.list).map(({ tbl, key, deletedAt }) => ({ tbl: tbl as SyncedTable, key, deletedAt })),
  };
}

/** The cached cards of these titles, each once; titles never cached are left out. */
async function cachedTitlesFor(titles: Array<{ sourceId: string; animeId: string }>): Promise<TitleCacheRow[]> {
  const db = getDb();
  const seen = new Set<string>();
  const rows: TitleCacheRow[] = [];
  for (const { sourceId, animeId } of titles) {
    const key = `${sourceId}${SEP}${animeId}`;
    if (seen.has(key)) continue;
    seen.add(key);
    const row = await db.select().from(cachedAnime).where(and(eq(cachedAnime.sourceId, sourceId), eq(cachedAnime.animeId, animeId))).get();
    if (row) rows.push(row);
  }
  return rows;
}

// --- Not sending back what was just received ------------------------------------------------------------

/** Cheap 32-bit hash (FNV-1a): enough to tell two frame thumbnails apart without keeping them. */
function hashText(text: string | null): string {
  if (!text) return "0";
  let hash = 0x811c9dc5;
  for (let i = 0; i < text.length; i++) hash = Math.imul(hash ^ text.charCodeAt(i), 0x01000193);
  return `${text.length}:${(hash >>> 0).toString(36)}`;
}

const versionOf = {
  library: (r: LibraryRow) => `L${SEP}${libraryKey(r)}${SEP}${r.updatedAt}${SEP}${r.category}`,
  progress: (r: ProgressRow) => `P${SEP}${progressKey(r)}${SEP}${r.updatedAt}${SEP}${r.watched ? 1 : 0}${SEP}${hashText(r.thumbnailDataUrl)}${SEP}${r.thumbnailPositionMs ?? ""}${SEP}${hashText(r.resumeState ?? null)}${SEP}${progressRank(r).join(SEP)}`,
  ratings: (r: RatingRow) => `R${SEP}${libraryKey({ sourceId: r.sourceId, animeId: r.animeId })}${SEP}${r.ratedAt}${SEP}${r.rating}`,
  xp: (r: XpRow) => `X${SEP}${r.uid}${SEP}${r.createdAt}${SEP}${r.xp}`,
  activity: (r: ActivityRow) => `A${SEP}${r.date}${SEP}${r.deviceId}${SEP}${r.watchedMs}${SEP}${r.completedCount}${SEP}${hashText(encodeCompletedEpisodeKeys(parseCompletedEpisodeKeys(r.completedEpisodeKeys)))}`,
  tombstones: (r: Tombstone) => `T${SEP}${r.tbl}${SEP}${r.key}${SEP}${r.deletedAt}`,
};

/**
 * Versions of rows another device has just sent, so they are not sent straight back to it.
 *
 * Applying a row here gives it a new change number, which is how it would travel on to a third
 * device - but to the device it came from it is the same row it already has. Only an exact match is
 * left out: a row that differs in any way (this device holds a newer version, or the merge produced
 * something of its own) is still sent, and so is a row changed here a moment after it arrived. The
 * cursors are not touched - a batch still covers everything up to its `upTo`.
 */
export class KnownVersions {
  private seen = new Set<string>();

  remember(changes: ChangeSet): void {
    // Bounded: a long-lived device would otherwise collect every version it was ever sent.
    if (this.seen.size > 50_000) this.seen.clear();
    for (const [kind, rows] of Object.entries({ library: changes.library, progress: changes.progress, ratings: changes.ratings, xp: changes.xp, activity: changes.activity, tombstones: changes.tombstones })) {
      for (const row of rows) this.seen.add((versionOf[kind as keyof typeof versionOf] as (row: unknown) => string)(row));
    }
  }

  clear(): void {
    this.seen.clear();
  }

  /** `changes` without the rows already known. Same `upTo` and `more`. */
  without(changes: ChangeSet): ChangeSet {
    const fresh = <T,>(rows: T[], version: (row: T) => string) => rows.filter((row) => !this.seen.has(version(row)));
    const progress = fresh(changes.progress, versionOf.progress);
    const ratings = fresh(changes.ratings, versionOf.ratings);
    // The cards ride along with the rows they are about: no row left, no card.
    const needed = new Set([...progress.map((r) => libraryKey({ sourceId: r.sourceId, animeId: r.titleId })), ...ratings.map((r) => libraryKey(r))]);
    return {
      ...changes,
      library: fresh(changes.library, versionOf.library),
      progress,
      ratings,
      xp: fresh(changes.xp, versionOf.xp),
      activity: fresh(changes.activity, versionOf.activity),
      tombstones: fresh(changes.tombstones, versionOf.tombstones),
      ...(changes.titles ? { titles: changes.titles.filter((card) => needed.has(libraryKey({ sourceId: card.sourceId, animeId: card.animeId }))) } : {}),
    };
  }
}

// --- Merge decisions (pure) -------------------------------------------------------------------------

/** The later of two versions by their own change time. On a tie the greater `value` wins: which one
 * hardly matters, but both devices have to pick the same, or they would stay different for good. */
export function newer<T, V extends string | number>(local: T | undefined, incoming: T, time: (row: T) => number, value: (row: T) => V): boolean {
  if (!local || time(incoming) !== time(local)) return !local || time(incoming) > time(local);
  return value(incoming) > value(local);
}

/** What tells two saves of one episode at the same moment apart: the further position first. */
function progressRank(row: ProgressRow): [number, number, number, string] {
  return [row.positionMs, row.durationMs, row.episodeNumber, JSON.stringify([row.groupId ?? null, row.quality ?? null, row.translation ?? null, row.playerName ?? null, row.imported ?? false])];
}

function laterProgress(local: ProgressRow, incoming: ProgressRow): ProgressRow {
  if (incoming.updatedAt !== local.updatedAt) return incoming.updatedAt > local.updatedAt ? incoming : local;
  const mine = progressRank(local);
  const theirs = progressRank(incoming);
  const at = theirs.findIndex((value, i) => value !== mine[i]);
  return at >= 0 && theirs[at] > mine[at] ? incoming : local;
}

/** Use the later position and keep a frame only from a save at that position. */
export function mergeProgress(local: ProgressRow | undefined, incoming: ProgressRow): ProgressRow | null {
  if (!local) return incoming;
  const positions = syncedResumePosition(local, incoming);
  const later = local.resumeState && incoming.resumeState && positions.localMatches !== positions.incomingMatches
    ? positions.localMatches ? local : incoming
    : laterProgress(local, incoming);
  const other = later === incoming ? local : incoming;
  // Two frames of the same moment: the same one on both devices, as above.
  const samePosition = later.positionMs === other.positionMs && later.groupId === other.groupId
    && later.translation === other.translation && later.playerName === other.playerName;
  const frames = (samePosition ? [later, other] : [later]).filter((row) => row.thumbnailDataUrl
    && thumbnailMatchesPosition(row.thumbnailPositionMs ?? row.positionMs, later.positionMs));
  const frame = local.updatedAt === incoming.updatedAt ? frames.sort((a, b) => {
    if (a.thumbnailDataUrl !== b.thumbnailDataUrl) return (a.thumbnailDataUrl ?? "") < (b.thumbnailDataUrl ?? "") ? 1 : -1;
    return (b.thumbnailPositionMs ?? b.positionMs) - (a.thumbnailPositionMs ?? a.positionMs);
  })[0] : frames[0];
  const merged: ProgressRow = {
    ...later,
    watched: local.watched || incoming.watched,
    // Absent from devices that predate it: they only have what was watched in the app.
    imported: later.imported ?? false,
    thumbnailDataUrl: frame?.thumbnailDataUrl ?? null,
    thumbnailPositionMs: frame?.thumbnailPositionMs ?? null,
    resumeState: later.resumeState ? positions.encoded : null,
  };
  const same = later === local && merged.watched === local.watched && merged.thumbnailDataUrl === local.thumbnailDataUrl
    && merged.thumbnailPositionMs === (local.thumbnailPositionMs ?? null)
    && merged.resumeState === (local.resumeState ?? null);
  return same ? null : merged;
}

/** A deletion wins over a version that is not newer than it. */
export function deletedAfter(tombstoneAt: number | undefined, changedAt: number): boolean {
  return tombstoneAt !== undefined && tombstoneAt >= changedAt;
}

// --- Applying -------------------------------------------------------------------------------------

const libraryKey = (row: { sourceId: string; animeId: string }) => `${row.sourceId}${SEP}${row.animeId}`;
const progressKey = (row: { sourceId: string; titleId: string; episodeId: string }) => `${row.sourceId}${SEP}${row.titleId}${SEP}${row.episodeId}`;

async function tombstoneAt(tbl: SyncedTable, key: string): Promise<number | undefined> {
  const row = await getDb().select({ at: syncTombstones.deletedAt }).from(syncTombstones).where(and(eq(syncTombstones.tbl, tbl), eq(syncTombstones.key, key))).get();
  return row?.at;
}

/** Re-dates a tombstone the delete trigger just wrote "now" to the deletion's real time. */
async function keepDeletionTime(tbl: SyncedTable, key: string, deletedAt: number): Promise<void> {
  await getDb().update(syncTombstones).set({ deletedAt }).where(and(eq(syncTombstones.tbl, tbl), eq(syncTombstones.key, key))).run();
}

/**
 * Clears every synced table, for a replacement picked at pairing: this device's data gives way to
 * another's. The deletions are not kept as tombstones - they would travel to the other device and
 * delete what is about to come from it - so a third paired device keeps its copy and syncs it back.
 */
export async function wipeSyncedData(): Promise<void> {
  const db = getDb();
  for (const table of [library, watchProgress, titleRatings, xpEvents, dailyActivity]) await db.delete(table).run();
  await db.delete(syncTombstones).run();
}

// Replacements run one at a time: SQLite has no transaction inside a transaction.
let replacing: Promise<unknown> = Promise.resolve();

/**
 * Clears the synced tables and folds in `batches` as one transaction: if a write fails, the data
 * that was here stays as it was and the replacement is simply made again on the next sync.
 */
export class ReplacementConflict extends Error {}

export function replaceSyncedData(batches: ChangeSet[], options: { expectedSeq?: number; finish?: () => Promise<void> } = {}): Promise<ApplyResult> {
  const run = replacing.catch(() => undefined).then(async () => {
    const db = getDb();
    await db.run(sql`BEGIN IMMEDIATE`);
    try {
      if (options.expectedSeq !== undefined && options.expectedSeq !== await currentSeq()) throw new ReplacementConflict();
      await wipeSyncedData();
      let changed = 0;
      for (const batch of batches) changed += (await applyChanges(batch)).changed;
      await options.finish?.();
      await db.run(sql`COMMIT`);
      return { changed };
    } catch (error) {
      try {
        await db.run(sql`ROLLBACK`);
      } catch {
        // Already rolled back by SQLite itself.
      }
      throw error;
    }
  });
  replacing = run;
  return run;
}

/** A batch in a few words, for the log: "library 2, progress 14 (up to 913, more)". */
export function describeChanges(changes: ChangeSet): string {
  const parts = ([
    ["library", changes.library.length],
    ["progress", changes.progress.length],
    ["ratings", changes.ratings.length],
    ["xp", changes.xp.length],
    ["activity", changes.activity.length],
    ["deletions", changes.tombstones.length],
  ] as const).filter(([, count]) => count > 0).map(([name, count]) => `${name} ${count}`);
  return `${parts.join(", ") || "nothing"} (up to ${changes.upTo}${changes.more ? ", more" : ""})`;
}

export function changeCount(changes: ChangeSet): number {
  return changes.library.length + changes.progress.length + changes.ratings.length + changes.xp.length + changes.activity.length + changes.tombstones.length;
}

export interface ApplyResult {
  changed: number;
}

/** Folds another device's batch into this database. Returns how many rows actually changed here. */
export async function applyChanges(changes: ChangeSet): Promise<ApplyResult> {
  const db = getDb();
  let changed = 0;

  // Cards first, so whatever the rows below make appear can already be drawn. The fresher copy wins.
  for (const row of changes.titles ?? []) {
    const local = await db.select({ cachedAt: cachedAnime.cachedAt }).from(cachedAnime).where(and(eq(cachedAnime.sourceId, row.sourceId), eq(cachedAnime.animeId, row.animeId))).get();
    if (local && local.cachedAt >= row.cachedAt) continue;
    await db.insert(cachedAnime).values(row).onConflictDoUpdate({
      target: [cachedAnime.sourceId, cachedAnime.animeId],
      set: { animeJson: row.animeJson, cachedAt: row.cachedAt },
    }).run();
  }

  for (const row of changes.library) {
    const local = await db.select().from(library).where(and(eq(library.sourceId, row.sourceId), eq(library.animeId, row.animeId))).get();
    if (deletedAfter(await tombstoneAt("library", libraryKey(row)), row.updatedAt)) continue;
    if (!newer(local, row, (r) => r.updatedAt, (r) => r.category)) continue;
    await db.insert(library).values(row).onConflictDoUpdate({
      target: [library.sourceId, library.animeId],
      set: { category: row.category, animeJson: row.animeJson, addedAt: row.addedAt, updatedAt: row.updatedAt },
    }).run();
    // A category changed under the same time looks to the trigger like a change made here, dated now.
    if (local && local.updatedAt === row.updatedAt) {
      await db.update(library).set({ updatedAt: row.updatedAt }).where(and(eq(library.sourceId, row.sourceId), eq(library.animeId, row.animeId))).run();
    }
    changed++;
  }

  for (const row of changes.progress) {
    if (deletedAfter(await tombstoneAt("watch_progress", progressKey(row)), row.updatedAt)) continue;
    const local = await db.select().from(watchProgress).where(and(eq(watchProgress.sourceId, row.sourceId), eq(watchProgress.titleId, row.titleId), eq(watchProgress.episodeId, row.episodeId))).get();
    const merged = mergeProgress(local ? stripSeq(local) : undefined, row);
    if (!merged) continue;
    const { sourceId: _s, titleId: _t, episodeId: _e, ...fields } = merged;
    await db.insert(watchProgress).values(merged).onConflictDoUpdate({
      target: [watchProgress.sourceId, watchProgress.titleId, watchProgress.episodeId],
      set: fields,
    }).run();
    changed++;
  }

  for (const row of changes.ratings) {
    const local = await db.select().from(titleRatings).where(and(eq(titleRatings.sourceId, row.sourceId), eq(titleRatings.animeId, row.animeId))).get();
    if (deletedAfter(await tombstoneAt("title_ratings", libraryKey(row)), row.ratedAt)) continue;
    if (!newer(local, row, (r) => r.ratedAt, (r) => r.rating)) continue;
    await db.insert(titleRatings).values(row).onConflictDoUpdate({
      target: [titleRatings.sourceId, titleRatings.animeId],
      set: { rating: row.rating, ratedAt: row.ratedAt },
    }).run();
    changed++;
  }

  for (const row of changes.xp) {
    if (!row.uid || (await tombstoneAt("xp_events", row.uid)) !== undefined) continue;
    const local = await db.select({ id: xpEvents.id, createdAt: xpEvents.createdAt, xp: xpEvents.xp }).from(xpEvents).where(eq(xpEvents.uid, row.uid)).get();
    if (local) {
      if (local.createdAt < row.createdAt || (local.createdAt === row.createdAt && local.xp >= row.xp)) continue;
      await db.update(xpEvents).set({ createdAt: row.createdAt, xp: row.xp }).where(eq(xpEvents.id, local.id)).run();
    } else {
      await db.insert(xpEvents).values(row).run();
    }
    changed++;
  }

  for (const row of changes.activity) {
    const local = await db.select().from(dailyActivity).where(and(eq(dailyActivity.date, row.date), eq(dailyActivity.deviceId, row.deviceId))).get();
    const watchedMs = Math.max(local?.watchedMs ?? 0, row.watchedMs);
    const localKeys = parseCompletedEpisodeKeys(local?.completedEpisodeKeys);
    const mergedKeys = new Set([...localKeys, ...parseCompletedEpisodeKeys(row.completedEpisodeKeys)]);
    const completedCount = Math.max(local?.completedCount ?? 0, row.completedCount, mergedKeys.size);
    if (local && local.watchedMs === watchedMs && local.completedCount === completedCount && mergedKeys.size === localKeys.size) continue;
    const completedEpisodeKeys = encodeCompletedEpisodeKeys(mergedKeys);
    await db.insert(dailyActivity).values({ date: row.date, deviceId: row.deviceId, watchedMs, completedCount, completedEpisodeKeys }).onConflictDoUpdate({
      target: [dailyActivity.date, dailyActivity.deviceId],
      set: { watchedMs, completedCount, completedEpisodeKeys },
    }).run();
    changed++;
  }

  for (const tomb of changes.tombstones) {
    const parts = tomb.key.split(SEP);
    let deleted = false;
    if (tomb.tbl === "library" && parts.length === 2) {
      const local = await db.select({ updatedAt: library.updatedAt }).from(library).where(and(eq(library.sourceId, parts[0]), eq(library.animeId, parts[1]))).get();
      if (local && deletedAfter(tomb.deletedAt, local.updatedAt)) {
        await db.delete(library).where(and(eq(library.sourceId, parts[0]), eq(library.animeId, parts[1]))).run();
        deleted = true;
      }
    } else if (tomb.tbl === "watch_progress" && parts.length === 3) {
      const where = and(eq(watchProgress.sourceId, parts[0]), eq(watchProgress.titleId, parts[1]), eq(watchProgress.episodeId, parts[2]));
      const local = await db.select({ updatedAt: watchProgress.updatedAt }).from(watchProgress).where(where).get();
      if (local && deletedAfter(tomb.deletedAt, local.updatedAt)) {
        await db.delete(watchProgress).where(where).run();
        deleted = true;
      }
    } else if (tomb.tbl === "title_ratings" && parts.length === 2) {
      const where = and(eq(titleRatings.sourceId, parts[0]), eq(titleRatings.animeId, parts[1]));
      const local = await db.select({ ratedAt: titleRatings.ratedAt }).from(titleRatings).where(where).get();
      if (local && deletedAfter(tomb.deletedAt, local.ratedAt)) {
        await db.delete(titleRatings).where(where).run();
        deleted = true;
      }
    } else if (tomb.tbl === "xp_events") {
      const local = await db.select({ id: xpEvents.id }).from(xpEvents).where(eq(xpEvents.uid, tomb.key)).get();
      if (local) {
        await db.delete(xpEvents).where(eq(xpEvents.id, local.id)).run();
        deleted = true;
      }
    }
    if (deleted) {
      await keepDeletionTime(tomb.tbl, tomb.key, tomb.deletedAt);
      changed++;
      continue;
    }
    const known = await tombstoneAt(tomb.tbl, tomb.key);
    if (known !== undefined && known < tomb.deletedAt) {
      // Deleted again later: that is the time an old copy has to beat, and other devices must hear it.
      await keepDeletionTime(tomb.tbl, tomb.key, tomb.deletedAt);
      await bumpTombstone(tomb.tbl, tomb.key);
    } else if (known === undefined) {
      // Nothing here to delete (never synced, or already gone): remember the deletion anyway, so a
      // stale copy arriving later from somewhere else is not resurrected.
      await db.insert(syncTombstones).values({ tbl: tomb.tbl, key: tomb.key, deletedAt: tomb.deletedAt }).run();
      await bumpTombstone(tomb.tbl, tomb.key);
    }
  }

  return { changed };
}

function stripSeq<T extends { changeSeq: number }>({ changeSeq: _seq, ...rest }: T): Omit<T, "changeSeq"> {
  return rest;
}

/** A tombstone written directly (not by a delete trigger) still needs a change number to travel on. */
async function bumpTombstone(tbl: SyncedTable, key: string): Promise<void> {
  const db = getDb();
  // Through the update builder: it names the column bare in SET. A raw `SET "sync_state"."value" =`
  // is a syntax error to the older SQLite on Android (newer ones accept it, so tests did not notice).
  await db.update(syncState).set({ value: sql`CAST("value" AS INTEGER) + 1` }).where(eq(syncState.key, "seq")).run();
  const seq = await currentSeq();
  await db.update(syncTombstones).set({ changeSeq: seq }).where(and(eq(syncTombstones.tbl, tbl), eq(syncTombstones.key, key))).run();
}
