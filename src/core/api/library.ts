import { eq, and, or, gte, gt, desc, getTableColumns, notExists, sql } from "drizzle-orm";
import { alias } from "drizzle-orm/sqlite-core";
import type { HibikiApi } from "@shared/hibikiApi";
import { activityDate } from "@shared/activityDate";
import { MAX_HISTORY_THUMBNAIL_DRIFT_MS, resumePositionOptions, saveResumePosition, thumbnailMatchesPosition } from "@shared/resumePositions";
import type { DailyActivity, LibraryEntry, RatingSyncResult, SourceAccount, SourceInfo, SourceLibraryEntry, StatsEpisode, TitleRatingEntry, WatchProgress } from "@shared/types";
import { library, watchProgress, dailyActivity, titleRatings } from "../db/schema";
import { parseCompletedEpisodeKeys } from "../db/completedEpisodeKeys";
import { logger } from "../logger";
import { getPlatform } from "../platform";
import { deviceId } from "../sync/changes";
import { requestSync } from "../sync/client";
import { onEpisodeWatched, onLibraryChanged } from "../tracking/hooks";

const getDb = () => getPlatform().db.get();
const { thumbnailDataUrl, thumbnailPositionMs, resumeState: _resumeState, ...progressColumns } = getTableColumns(watchProgress);

/** What the library needs from the extension runtime: mirroring changes to a source's account. */
export interface LibrarySyncRuntime {
  list(): SourceInfo[];
  isLibrarySyncEnabled(sourceId: string): Promise<boolean>;
  getAccount(sourceId: string): Promise<SourceAccount | null>;
  listLibrary(sourceId: string): Promise<SourceLibraryEntry[]>;
  syncLibraryEntry(sourceId: string, request: { animeId: string; category: string | null; rating?: number | null }): Promise<void>;
}

// Caps a single progress-save's contribution to "time watched today" - saves land every few
// seconds during real playback, so a legitimate delta is small; without a cap, seeking far
// forward would inflate watch-time stats by the size of the seek instead of time actually spent.
const MAX_WATCHED_DELTA_MS = 30_000;

const accountWrites = new Map<string, Promise<unknown>>();

function queueAccountWrite<T>(sourceId: string, animeId: string, write: () => Promise<T>): Promise<T> {
  const key = JSON.stringify([sourceId, animeId]);
  const operation = (accountWrites.get(key) ?? Promise.resolve()).catch(() => undefined).then(write);
  accountWrites.set(key, operation);
  const release = () => {
    if (accountWrites.get(key) === operation) accountWrites.delete(key);
  };
  void operation.then(release, release);
  return operation;
}

/**
 * Mirrors one library change to the source's account, when that source syncs.
 *
 * Here rather than in the screens that change the library: there are already four callers and
 * every future one would have to remember. Deliberately not awaited and never allowed to throw -
 * a library change is local and must succeed whether or not a website is reachable, and a failed
 * push is a log line, not a refused edit. The next change to that title pushes the current state
 * anyway, so nothing needs a retry queue to stay eventually correct.
 */
function pushToAccount(
  runtime: LibrarySyncRuntime,
  sourceId: string,
  animeId: string,
  category: string | null,
): void {
  void queueAccountWrite(sourceId, animeId, async () => {
      if (!await runtime.isLibrarySyncEnabled(sourceId)) return;
      await runtime.syncLibraryEntry(sourceId, { animeId, category });
      logger.info("account", `${sourceId}/${animeId} -> ${category ?? "removed"}`);
    })
    .catch((error: unknown) => {
      logger.warn("account", `${sourceId}/${animeId} not synced: ${error instanceof Error ? error.message : String(error)}`);
    });
}

/**
 * Mirrors a rating to the source's account, carrying the category the title already has there.
 *
 * The category matters: a source reads `syncLibraryEntry` as one statement about a title, and
 * YummyAnime removes it from its lists when that statement carries no category. So a rating sent
 * without one would quietly un-list a title the user only meant to score. The local library answers
 * that for anything in it, and for anything else the source's own list is asked once.
 *
 * Deliberately not gated on the library-sync switch, unlike the library pushes above. That switch
 * is about mirroring lists in the background, and this is someone pressing a number: an explicit
 * act deserves to reach the account it is obviously meant for. What it does need is the transport
 * (a source that syncs libraries at all) and an account to send it to - and it says which of those
 * was missing rather than failing silently, which is how a rating that never left this machine
 * looked exactly like one that did.
 */
async function pushRating(
  runtime: LibrarySyncRuntime,
  sourceId: string,
  animeId: string,
  rating: number,
): Promise<RatingSyncResult> {
  const source = runtime.list().find((candidate) => candidate.id === sourceId);
  if (!source?.capabilities.includes("LIBRARY_SYNC")) return { synced: false, reason: "unsupported" };
  const account = await runtime.getAccount(sourceId);
  if (!account) return { synced: false, reason: "signed-out" };

  const local = await runtime.isLibrarySyncEnabled(sourceId) ? await getDb()
    .select()
    .from(library)
    .where(and(eq(library.sourceId, sourceId), eq(library.animeId, animeId)))
    .get() : null;
  let category = local?.category ?? null;
  if (!category) {
    category = (await runtime.listLibrary(sourceId)).find((entry) => entry.animeId === animeId)?.category ?? null;
  }
  await runtime.syncLibraryEntry(sourceId, { animeId, category, rating });
  logger.info("account", `${sourceId}/${animeId} rated ${rating}`);
  return { synced: true };
}

/** The ratings, library and watch-progress parts of `window.hibiki`. */
const saves = new Map<string, Promise<void>>();

function oneSaveAtATime({ sourceId, titleId, episodeId }: WatchProgress, save: () => Promise<void>): Promise<void> {
  const key = JSON.stringify([sourceId, titleId, episodeId]);
  const run = (saves.get(key) ?? Promise.resolve()).catch(() => undefined).then(save);
  saves.set(key, run);
  void run.catch(() => undefined).finally(() => {
    if (saves.get(key) === run) saves.delete(key);
  });
  return run;
}

export function createLibraryApi(runtime: LibrarySyncRuntime): Pick<HibikiApi, "ratings" | "library" | "progress"> {
  return {
    ratings: {
      async get(sourceId: string, animeId: string): Promise<number | null> {
        const row = await getDb()
          .select()
          .from(titleRatings)
          .where(and(eq(titleRatings.sourceId, sourceId), eq(titleRatings.animeId, animeId)))
          .get();
        return row?.rating ?? null;
      },

      async list(): Promise<TitleRatingEntry[]> {
        return await getDb()
          .select({ sourceId: titleRatings.sourceId, animeId: titleRatings.animeId, rating: titleRatings.rating, ratedAt: titleRatings.ratedAt })
          .from(titleRatings)
          .all();
      },

      async set(sourceId: string, animeId: string, rating: number | null): Promise<RatingSyncResult> {
        const db = getDb();
        if (rating == null) {
          await db.delete(titleRatings).where(and(eq(titleRatings.sourceId, sourceId), eq(titleRatings.animeId, animeId))).run();
        } else {
          const values = { sourceId, animeId, rating, ratedAt: Date.now() };
          await db
            .insert(titleRatings)
            .values(values)
            .onConflictDoUpdate({ target: [titleRatings.sourceId, titleRatings.animeId], set: { rating, ratedAt: values.ratedAt } })
            .run();
        }
        requestSync();
        // Kept local first and pushed after: a rating is this app's own record, and a source that is
        // unreachable, signed out, or simply slow must not cost the user their answer. Awaited, unlike
        // the library push, so the screen can say whether the account got it.
        if (rating == null) return { synced: false, reason: "unsupported" };
        return queueAccountWrite(sourceId, animeId, () => pushRating(runtime, sourceId, animeId, rating)).catch((error: unknown) => {
          logger.warn("account", `${sourceId}/${animeId} rating not synced: ${error instanceof Error ? error.message : String(error)}`);
          return { synced: false, reason: "failed" } as const;
        });
      },
    },

    library: {
      async list(): Promise<LibraryEntry[]> {
        const rows = await getDb().select().from(library).all();
        return rows.map((r) => ({
          animeId: r.animeId,
          sourceId: r.sourceId,
          category: r.category as LibraryEntry["category"],
          addedAt: r.addedAt,
          anime: JSON.parse(r.animeJson),
        }));
      },

      async upsert(entry: LibraryEntry): Promise<void> {
        // Read before the write: AniList hears only of a category that actually changed, not of every
        // refresh of a title's stored data (see tracking/tracker.ts).
        const previous = await getDb()
          .select({ category: library.category })
          .from(library)
          .where(and(eq(library.sourceId, entry.sourceId), eq(library.animeId, entry.animeId)))
          .get();
        await getDb()
          .insert(library)
          .values({
            animeId: entry.animeId,
            sourceId: entry.sourceId,
            category: entry.category,
            addedAt: entry.addedAt,
            animeJson: JSON.stringify(entry.anime),
          })
          .onConflictDoUpdate({
            target: [library.sourceId, library.animeId],
            set: { category: entry.category, animeJson: JSON.stringify(entry.anime) },
          })
          .run();
        pushToAccount(runtime, entry.sourceId, entry.animeId, entry.category);
        requestSync();
        onLibraryChanged({
          sourceId: entry.sourceId,
          animeId: entry.animeId,
          anime: entry.anime,
          previous: (previous?.category as LibraryEntry["category"] | undefined) ?? null,
          category: entry.category,
        });
      },

      async remove(sourceId: string, animeId: string): Promise<void> {
        await getDb()
          .delete(library)
          .where(and(eq(library.sourceId, sourceId), eq(library.animeId, animeId)))
          .run();
        pushToAccount(runtime, sourceId, animeId, null);
        requestSync();
      },
    },

    progress: {
      async get(sourceId: string, titleId: string, episodeId: string): Promise<WatchProgress | null> {
        const row = await getDb()
          .select()
          .from(watchProgress)
          .where(
            and(
              eq(watchProgress.sourceId, sourceId),
              eq(watchProgress.titleId, titleId),
              eq(watchProgress.episodeId, episodeId),
            ),
          )
          .get();
        return row ?? null;
      },

      // One save of an episode at a time: the read of `previous` and the writes that depend on it must
      // not interleave with another save, or on Android's asynchronous driver two of them both see the
      // episode unwatched and count it twice.
      upsert: (incoming: WatchProgress): Promise<void> => oneSaveAtATime(incoming, async () => {
        // Split off before the row is written: it describes this save, not the episode, and there is
        // no column for it.
        const { watchedDeltaMs: measuredWatchedMs, watchedByDay, completedAt, resumeState: _incomingResumeState, resumeBasis, thumbnailDataUrl: frame, thumbnailPositionMs: frameMs, ...progress } = incoming;
        const db = getDb();
        const previous = await db
          .select({ positionMs: watchProgress.positionMs, watched: watchProgress.watched, resumeState: watchProgress.resumeState })
          .from(watchProgress)
          .where(
            and(
              eq(watchProgress.sourceId, progress.sourceId),
              eq(watchProgress.titleId, progress.titleId),
              eq(watchProgress.episodeId, progress.episodeId),
            ),
          )
          .get();
        const device = await deviceId();
        const observedConflict = resumeBasis !== undefined && resumePositionOptions(previous?.resumeState).length > 1;
        const resumeState = !previous || previous.positionMs !== progress.positionMs || observedConflict
          ? saveResumePosition(previous?.resumeState, device, progress.positionMs, progress.durationMs, resumeBasis)
          : previous.resumeState;
        const selectedFramePosition = frameMs ?? progress.positionMs;
        const hasFrame = !!frame && thumbnailMatchesPosition(selectedFramePosition, progress.positionMs);
        const previousFramePosition = sql`coalesce(${thumbnailPositionMs}, ${watchProgress.positionMs})`;
        const canKeepFrame = sql`abs(${previousFramePosition} - ${progress.positionMs}) <= ${Math.min(MAX_HISTORY_THUMBNAIL_DRIFT_MS, progress.positionMs)}`;

        const writeProgress = db
          .insert(watchProgress)
          .values({ ...progress, resumeState, thumbnailDataUrl: hasFrame ? frame : null, thumbnailPositionMs: hasFrame ? selectedFramePosition : null })
          .onConflictDoUpdate({
            target: [watchProgress.sourceId, watchProgress.titleId, watchProgress.episodeId],
            set: {
              // 0 is also what a player opened without its episode list sends: the known number stays.
              episodeNumber: progress.episodeNumber || sql`${watchProgress.episodeNumber}`,
              groupId: progress.groupId,
              positionMs: progress.positionMs,
              durationMs: progress.durationMs,
              quality: progress.quality,
              translation: progress.translation,
              playerName: progress.playerName,
              // Sticky: once an episode is marked watched, a later rewind-and-stop shouldn't un-mark
              // it. Coerced to 0/1 — better-sqlite3 can't bind a raw JS boolean as a sql`` param (the
              // "watched" column itself round-trips fine through drizzle's own boolean mode, but a
              // value interpolated straight into a raw sql`` template bypasses that conversion).
              watched: sql`${watchProgress.watched} OR ${progress.watched ? 1 : 0}`,
              updatedAt: progress.updatedAt,
              resumeState,
              thumbnailDataUrl: hasFrame ? frame : sql`case when ${canKeepFrame} then ${thumbnailDataUrl} end`,
              thumbnailPositionMs: hasFrame ? selectedFramePosition : sql`case when ${thumbnailDataUrl} is not null and ${canKeepFrame} then ${previousFramePosition} end`,
              // Watched through here, it is this app's own (see the column).
              ...(progress.watched ? { imported: false } : {}),
            },
          });

        // Attribute this save to the local day it happened on, for the profile's activity stats.
        //
        // How far the position moved is only a stand-in for time watched, and a poor one: seeking
        // across a film books the whole jump as watched, capped at MAX_WATCHED_DELTA_MS per save but
        // still wrong every time. The player counts what actually played and sends it, so use that
        // whenever it is there; the fallback is for callers that only move the position.
        const watchedDeltaMs =
          measuredWatchedMs !== undefined
            ? Math.max(0, measuredWatchedMs)
            : Math.max(0, Math.min(progress.positionMs - (previous?.positionMs ?? 0), MAX_WATCHED_DELTA_MS));
        const newlyCompleted = progress.watched && !(previous?.watched ?? false);
        const activity = new Map<string, number>();
        for (const { date, watchedMs } of watchedByDay ?? []) {
          if (/^\d{4}-\d{2}-\d{2}$/.test(date) && Number.isFinite(watchedMs) && watchedMs > 0) {
            activity.set(date, (activity.get(date) ?? 0) + watchedMs);
          }
        }
        if (!activity.size && watchedDeltaMs > 0) activity.set(activityDate(progress.updatedAt), watchedDeltaMs);
        const completionDay = newlyCompleted ? activityDate(Number.isFinite(completedAt) ? completedAt! : progress.updatedAt) : null;
        if (completionDay && !activity.has(completionDay)) activity.set(completionDay, 0);
        if (activity.size) {
          const episodeKey = JSON.stringify([progress.sourceId, progress.titleId, progress.episodeId]);
          // The list is JSON, but read and added to as text: the SQLite of older Android versions may have no
          // JSON functions. Quotes inside a key are escaped, so a quoted key only matches a whole entry.
          const storedKeys = dailyActivity.completedEpisodeKeys;
          const listedKey = JSON.stringify(episodeKey);
          const writeActivity = [...activity].map(([date, watchedMs]) => {
            const completedCount = completionDay === date ? 1 : 0;
            const addCompletion = completedCount === 1 && sql`instr(coalesce(${storedKeys}, ''), ${listedKey}) = 0`;
            return db.insert(dailyActivity)
            .values({ date, deviceId: device, watchedMs, completedCount, completedEpisodeKeys: completedCount ? JSON.stringify([episodeKey]) : null })
            .onConflictDoUpdate({
              target: [dailyActivity.date, dailyActivity.deviceId],
              set: {
                watchedMs: sql`${dailyActivity.watchedMs} + ${watchedMs}`,
                ...(addCompletion ? {
                  completedCount: sql`${dailyActivity.completedCount} + case when ${addCompletion} then 1 else 0 end`,
                  completedEpisodeKeys: sql`case when not (${addCompletion}) then ${storedKeys} when length(${storedKeys}) > 2 then substr(${storedKeys}, 1, length(${storedKeys}) - 1) || ',' || ${listedKey} || ']' else '[' || ${listedKey} || ']' end`,
                } : {}),
              },
            }).toSQL();
          });
          await getPlatform().db.writeBatch([writeProgress.toSQL(), ...writeActivity]);
        } else {
          await writeProgress.run();
        }
        if (newlyCompleted) onEpisodeWatched(progress.sourceId, progress.titleId);
        requestSync();
      }),

      async listHistory(limit) {
        return getDb()
          .select({ ...progressColumns, hasThumbnail: sql<boolean>`${thumbnailDataUrl} is not null`.mapWith(Boolean) })
          .from(watchProgress)
          .orderBy(desc(watchProgress.updatedAt), watchProgress.sourceId, watchProgress.titleId, watchProgress.episodeId)
          .limit(limit)
          .all();
      },

      async listThumbnails(keys) {
        if (!keys.length) return [];
        // Three bindings per episode. Keep batches below SQLite's legacy variable limit.
        if (keys.length > 300) throw new RangeError("Too many history thumbnails");
        const { sourceId, titleId, episodeId } = watchProgress;
        return getDb()
          .select({ sourceId, titleId, episodeId, thumbnailDataUrl })
          .from(watchProgress)
          .where(or(...keys.map(key => and(
            eq(sourceId, key.sourceId), eq(titleId, key.titleId), eq(episodeId, key.episodeId),
          ))))
          .all();
      },

      async listRecent(limit: number) {
        const db = getDb();
        const other = alias(watchProgress, "other_episode");
        const newerEpisode = db.select({ id: other.episodeId }).from(other).where(and(
          eq(other.sourceId, watchProgress.sourceId),
          eq(other.titleId, watchProgress.titleId),
          or(
            gt(other.updatedAt, watchProgress.updatedAt),
            and(eq(other.updatedAt, watchProgress.updatedAt), gt(other.episodeId, watchProgress.episodeId)),
          ),
        ));
        return await db.select().from(watchProgress).where(notExists(newerEpisode))
          .orderBy(desc(watchProgress.updatedAt), watchProgress.sourceId, watchProgress.titleId).limit(limit).all();
      },

      async listForAnime(sourceId: string, titleId: string): Promise<WatchProgress[]> {
        return await getDb()
          .select(progressColumns)
          .from(watchProgress)
          .where(and(eq(watchProgress.sourceId, sourceId), eq(watchProgress.titleId, titleId)))
          .all();
      },

      async removeForAnime(sourceId: string, titleId: string): Promise<void> {
        await getDb()
          .delete(watchProgress)
          .where(and(eq(watchProgress.sourceId, sourceId), eq(watchProgress.titleId, titleId)))
          .run();
        requestSync();
      },

      // Same as removeForAnime but scoped to one episode - the history page (see
      // routes/history.tsx) shows one row per episode rather than per anime, so "delete this entry"
      // there means just this row, not every episode of the title.
      async removeEpisode(sourceId: string, titleId: string, episodeId: string): Promise<void> {
        await getDb()
          .delete(watchProgress)
          .where(and(eq(watchProgress.sourceId, sourceId), eq(watchProgress.titleId, titleId), eq(watchProgress.episodeId, episodeId)))
          .run();
        requestSync();
      },

      // Only ever updates an existing row (see VideoPlayer's onCaptureThumbnail, fired on pause/leave)
      // - a progress row for this episode should already exist by the time a real frame is worth
      // capturing; if one doesn't yet (playback just started), this is a harmless no-op update of 0
      // rows rather than inventing a progress row from just a thumbnail.
      async saveThumbnail(sourceId: string, titleId: string, episodeId: string, dataUrl: string, positionMs?: number): Promise<void> {
        await getDb()
          .update(watchProgress)
          .set({ thumbnailDataUrl: dataUrl, thumbnailPositionMs: positionMs ?? sql`${watchProgress.positionMs}` })
          .where(and(eq(watchProgress.sourceId, sourceId), eq(watchProgress.titleId, titleId), eq(watchProgress.episodeId, episodeId),
            positionMs === undefined ? undefined : sql`abs(${watchProgress.positionMs} - ${positionMs}) <= min(${MAX_HISTORY_THUMBNAIL_DRIFT_MS}, ${watchProgress.positionMs})`,
          ))
          .run();
      },

      // Watch style counts watched episodes. It also needs the last activity of those
      // titles (including unfinished episodes) to distinguish a pause from abandonment.
      async listForStats(): Promise<StatsEpisode[]> {
        const db = getDb();
        const started = db.select({ sourceId: watchProgress.sourceId, titleId: watchProgress.titleId })
          .from(watchProgress)
          .where(and(eq(watchProgress.imported, false), eq(watchProgress.watched, true)));
        return await db
          .select({
            sourceId: watchProgress.sourceId,
            titleId: watchProgress.titleId,
            groupId: watchProgress.groupId,
            episodeNumber: watchProgress.episodeNumber,
            durationMs: watchProgress.durationMs,
            watched: watchProgress.watched,
            updatedAt: watchProgress.updatedAt,
            translation: watchProgress.translation,
          })
          .from(watchProgress)
          .where(and(
            eq(watchProgress.imported, false),
            sql`(${watchProgress.sourceId}, ${watchProgress.titleId}) in ${started}`,
          ))
          .all();
      },

      async listDailyActivity(days: number): Promise<DailyActivity[]> {
        const today = new Date();
        today.setDate(today.getDate() - (days - 1));
        const since = activityDate(today.getTime());
        const rows = await getDb()
          .select()
          .from(dailyActivity)
          .where(gte(dailyActivity.date, since))
          .orderBy(dailyActivity.date)
          .all();
        const totals = new Map<string, { watchedMs: number; legacyCount: number; episodes: Set<string> }>();
        for (const row of rows) {
          const day = totals.get(row.date) ?? { watchedMs: 0, legacyCount: 0, episodes: new Set<string>() };
          const episodes = parseCompletedEpisodeKeys(row.completedEpisodeKeys);
          day.watchedMs += row.watchedMs;
          day.legacyCount += Math.max(0, row.completedCount - episodes.size);
          for (const key of episodes) day.episodes.add(key);
          totals.set(row.date, day);
        }
        return [...totals].map(([date, day]) => ({ date, watchedMs: day.watchedMs, completedCount: day.legacyCount + day.episodes.size }));
      },
    },
  };
}
