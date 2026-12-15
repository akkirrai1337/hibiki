// A source account's own watch history folded into this app's: the episodes watched on the site show up in
// History and Continue watching with the place they stopped at. They are not this app's viewing, so they
// count towards no statistics: the rows are marked `imported` and no day's activity is written.
import { and, eq } from "drizzle-orm";
import type { SourceWatch } from "@shared/types";
import type { ExtensionRuntime } from "./extensions/runtime";
import { syncState, syncTombstones, watchProgress } from "./db/schema";
import { logger } from "./logger";
import { getPlatform } from "./platform";
import { requestSync } from "./sync/client";

const getDb = () => getPlatform().db.get();
const PAGE = 100;
/** No further back than this many entries, the first time. */
const MAX_ENTRIES = 2000;
const KEY_SEPARATOR = "\u001f";
/** What was played here is reported to the site and comes back from it: the same moment, give or take. */
const SAME_WATCH_MS = 2 * 60_000;

type Runtime = Pick<ExtensionRuntime, "isHistorySyncEnabled" | "getAccount" | "listWatched">;

const markKey = (sourceId: string, accountId: string) => `history:${sourceId}:${accountId}`;

async function readMark(key: string): Promise<number> {
  const row = await getDb().select({ value: syncState.value }).from(syncState).where(eq(syncState.key, key)).get();
  return Number(row?.value ?? 0);
}

async function writeMark(key: string, at: number): Promise<void> {
  await getDb().insert(syncState).values({ key, value: String(at) }).onConflictDoUpdate({ target: syncState.key, set: { value: String(at) } }).run();
}

/** Takes one entry in; false when this app already knows as much or more. */
async function takeIn(sourceId: string, entry: SourceWatch, watchedShare: number): Promise<boolean> {
  if (!entry.episodeId || entry.watchedAt <= 0) return false;
  const db = getDb();
  const here = and(eq(watchProgress.sourceId, sourceId), eq(watchProgress.titleId, entry.animeId), eq(watchProgress.episodeId, entry.episodeId));
  const local = await db.select().from(watchProgress).where(here).get();
  if (local && local.updatedAt + SAME_WATCH_MS >= entry.watchedAt) return false;
  if (!local) {
    // Deleted from the history here since: it stays deleted.
    const key = [sourceId, entry.animeId, entry.episodeId].join(KEY_SEPARATOR);
    const gone = await db.select({ at: syncTombstones.deletedAt }).from(syncTombstones).where(and(eq(syncTombstones.tbl, "watch_progress"), eq(syncTombstones.key, key))).get();
    if (gone && gone.at >= entry.watchedAt) return false;
  }
  const watched = entry.durationMs > 0 && entry.positionMs >= entry.durationMs * watchedShare;
  if (local) {
    await db.update(watchProgress).set({
      positionMs: entry.positionMs,
      durationMs: entry.durationMs || local.durationMs,
      watched: local.watched || watched,
      updatedAt: entry.watchedAt,
      groupId: entry.groupId ?? local.groupId,
    }).where(here).run();
  } else {
    await db.insert(watchProgress).values({
      sourceId,
      titleId: entry.animeId,
      episodeId: entry.episodeId,
      episodeNumber: entry.episodeNumber,
      groupId: entry.groupId,
      positionMs: entry.positionMs,
      durationMs: entry.durationMs,
      watched,
      updatedAt: entry.watchedAt,
      imported: true,
    }).run();
  }
  return true;
}

const running = new Map<string, Promise<number>>();

/**
 * Brings in what is new on the site since the last time; how many episodes changed here. Does nothing
 * while the source's switch is off or nobody is signed in.
 */
export function syncWatchHistory(runtime: Runtime, sourceId: string, watchedShare: number): Promise<number> {
  const current = running.get(sourceId);
  if (current) return current;
  const run = (async () => {
    try {
      if (!(await runtime.isHistorySyncEnabled(sourceId))) return 0;
      const account = await runtime.getAccount(sourceId);
      if (!account) return 0;
      const mark = markKey(sourceId, account.id);
      const since = await readMark(mark);
      let newest = since;
      let changed = 0;
      for (let offset = 0; offset < MAX_ENTRIES; offset += PAGE) {
        const entries = await runtime.listWatched(sourceId, { offset, limit: PAGE });
        for (const entry of entries) {
          if (entry.watchedAt <= since) continue;
          newest = Math.max(newest, entry.watchedAt);
          if (await takeIn(sourceId, entry, watchedShare)) changed++;
        }
        if (entries.length < PAGE || entries.some((entry) => entry.watchedAt <= since)) break;
      }
      // Only once everything is in: an interrupted run starts from the same place again.
      if (newest > since) await writeMark(mark, newest);
      if (changed > 0) {
        logger.info("account", `${sourceId}: ${changed} episode(s) taken from the site's watch history`);
        requestSync();
      }
      return changed;
    } finally {
      running.delete(sourceId);
    }
  })();
  running.set(sourceId, run);
  return run;
}
