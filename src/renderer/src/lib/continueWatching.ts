import { useMemo, useRef } from "react";
import { keepPreviousData, useMutation, useQueries, useQuery, useQueryClient } from "@tanstack/react-query";
import { hibiki } from "@/lib/hibiki";
import type { AnimeTitle, CachedAnimeEntry, EpisodeKey, HistoryRow, WatchProgress } from "@shared/types";

const RECENT_FETCH_LIMIT = 12;

export interface ContinueWatchingSlot {
  progress: WatchProgress;
  // undefined = title metadata still loading, null = resolved but failed (dead source, removed
  // title, ...) and should be skipped, AnimeTitle = ready to render.
  anime: AnimeTitle | null | undefined;
}

/** How long a cached title stays good enough to draw a card from without asking the source again.
 * A day, because the fields a card shows don't change - this is "check back eventually in case a
 * source rewrote a title's name or artwork", not a freshness requirement. */
const CARD_METADATA_STALE_MS = 24 * 60 * 60_000;

/** Distinct titles among a set of progress rows, in the order they first appear. */
function distinctTitles(rows: WatchProgress[]): WatchProgress[] {
  const seen = new Set<string>();
  return rows.filter((row) => {
    const key = `${row.sourceId}:${row.titleId}`;
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}

/**
 * Title metadata for a set of progress rows, keyed "sourceId:titleId".
 *
 * A card shows
 * four things - name, poster, type, year - and none of them change over a title's life, while
 * fetching them costs a full getById: three requests and ~56KB per card, on every launch.
 *
 * So the cache is read first and handed to react-query as initialData *with the time it was
 * written*, letting react-query's own staleness rule decide: a recent entry is used as-is and no
 * request is made at all, an older one refetches exactly as before. Measured with twelve cards:
 * twelve getById calls before, zero when the cache is fresh, and still twelve when it is stale.
 *
 * The queries are not created until the lookup has answered - initialData is read once, when a
 * query is first created, so building them while the lookup was in flight had every one of them
 * start a request and then receive the cached copy far too late to matter. That lookup is a local
 * SQLite read behind one IPC hop; waiting a frame for it is the whole difference.
 *
 * The detail and watch pages share the per-title query, including its freshness timestamp.
 */
function useCachedTitles(rows: WatchProgress[]) {
  const unique = useMemo(() => distinctTitles(rows), [rows]);
  const keys = unique.map((row) => `${row.sourceId}:${row.titleId}`);
  const cached = useQuery({
    queryKey: ["cached-titles", keys.join(",")],
    queryFn: () => hibiki.sources.cachedTitles(unique.map((row) => ({ sourceId: row.sourceId, animeId: row.titleId }))),
    enabled: unique.length > 0,
    staleTime: Infinity,
    // A key with no answer yet used to empty everything below, un-creating every per-title query and
    // turning the whole row into skeletons until the new lookup landed - on "delete watch data" that
    // happened twice, once for the removal and again when the refetch pulled in the next-oldest title.
    // Holding the previous answer keeps the surviving cards on screen (see `active`).
    placeholderData: keepPreviousData,
  });
  // Titles the last real (non-placeholder) answer was fetched for.
  const answeredKeys = useRef<Set<string>>(new Set());
  if (cached.isSuccess && !cached.isPlaceholderData) answeredKeys.current = new Set(keys);
  const cachedTitles = cached.data;
  // A title's query is only created once a lookup that covers it has answered - initialData is read
  // once, when a query is first created, so creating it earlier means fetching live instead of using
  // the cache. Every title the previous answer covered is ready right away; a new one waits for its own
  // lookup, and until then is the only skeleton in the row.
  const ready = (key: string) => cached.isError || (!!cachedTitles && (!cached.isPlaceholderData || answeredKeys.current.has(key)));
  return { unique, cachedTitles, ready };
}

export function cardTitleQuery({ sourceId, titleId }: WatchProgress, entry?: CachedAnimeEntry) {
  return {
    // Same key the detail and watch pages fetch a title's full record under (["anime",
    // sourceId, id]) - not a card-only key of its own. Clicking straight from this row into
    // an episode used to skip the detail page's own warm cache entirely, so the watch page's
    // title bar sat blank for a beat while it redid the exact getById this row just made.
    queryKey: ["anime", sourceId, titleId],
    // Each title resolves independently - a slow or dead source shouldn't block the others.
    queryFn: () => hibiki.sources.getById(sourceId, titleId),
    ...(entry ? { initialData: entry.title, initialDataUpdatedAt: entry.cachedAt } : {}),
    staleTime: CARD_METADATA_STALE_MS,
  };
}

function useCardTitles(rows: WatchProgress[]): Record<string, AnimeTitle | null | undefined> {
  const { unique, cachedTitles, ready } = useCachedTitles(rows);
  const active = unique.filter(row => ready(`${row.sourceId}:${row.titleId}`));
  const queries = useQueries({
    queries: active.map(row => cardTitleQuery(row, cachedTitles?.[`${row.sourceId}:${row.titleId}`])),
  });
  const result: Record<string, AnimeTitle | null | undefined> = {};
  active.forEach((row, index) => {
    const query = queries[index];
    result[`${row.sourceId}:${row.titleId}`] = query?.data ?? (query?.isError ? null : undefined);
  });
  return result;
}

export function useContinueWatching(limit: number = RECENT_FETCH_LIMIT, enabled = true): { slots: ContinueWatchingSlot[]; hasHistory: boolean } {
  const recent = useQuery({ queryKey: ["recent-progress", limit], queryFn: () => hibiki.progress.listRecent(limit), enabled, networkMode: "always" });
  // Progress is tracked per episode, so recently-watched episodes of the same title show up as
  // separate rows - dedupe on the title identity alone, before firing any network calls.
  const recentUnique = useMemo(() => enabled ? distinctTitles(recent.data ?? []) : [], [recent.data, enabled]);
  const titles = useCardTitles(recentUnique);
  // Cheap enough (12 items, no work per item) to just recompute on every render rather than reach
  // for useMemo with an awkward dependency key over the per-item query results.
  const slots = recentUnique.map((progress) => ({ progress, anime: titles[`${progress.sourceId}:${progress.titleId}`] }));
  return { slots, hasHistory: enabled && !!recent.data?.length };
}

// Adjacent virtual cells share a frame query. Keep the full identity in its key so
// reordering or removing an episode cannot attach its picture to another row.
function groupHistory(rows: HistoryRow[]) {
  const items: { progress: HistoryRow; batch: EpisodeKey[] }[] = [];
  const size = 12;
  for (let i = 0; i < rows.length; i += size) {
    const group = rows.slice(i, i + size);
    const batch = group.filter(row => row.hasThumbnail)
      .map(({ sourceId, titleId, episodeId }) => ({ sourceId, titleId, episodeId }));
    for (const progress of group) items.push({ progress, batch });
  }
  return items;
}

// React Query deduplicates episodes by title. Combine the distinct titles mounted
// in one render into a single SQLite call, without reading off-screen metadata.
function createTitleReader() {
  type Key = { sourceId: string; animeId: string };
  let pending: { keys: Key[]; result: Promise<Record<string, CachedAnimeEntry>> } | undefined;
  return async ({ sourceId, titleId }: HistoryRow) => {
    if (!pending) {
      const keys: Key[] = [];
      const result = Promise.resolve().then(() => {
        pending = undefined;
        return hibiki.sources.cachedTitles(keys);
      });
      pending = { keys, result };
    }
    pending.keys.push({ sourceId, animeId: titleId });
    const entries = await pending.result;
    return entries[`${sourceId}:${titleId}`] ?? null;
  };
}

export function useWatchHistory(limit: number) {
  const recent = useQuery({ queryKey: ["recent-progress", "history", limit], queryFn: () => hibiki.progress.listHistory(limit), placeholderData: keepPreviousData, networkMode: "always" });
  const readTitle = useMemo(createTitleReader, []);
  const rows = useMemo(() => groupHistory(recent.data ?? []), [recent.data]);
  return { rows, loading: recent.isLoading, error: recent.isError, retry: recent.refetch, readTitle, canLoadMore: rows.length >= limit && !recent.isPlaceholderData };
}

export function useRemoveWatchProgress(sourceId: string, titleId: string, episodeId?: string) {
  const client = useQueryClient();
  return useMutation({
    networkMode: "always",
    mutationFn: async () => {
      if (episodeId !== undefined) await hibiki.progress.removeEpisode(sourceId, titleId, episodeId);
      else await hibiki.progress.removeForAnime(sourceId, titleId);
      const recentKey = ["recent-progress"];
      const titleKey = ["progress-all", sourceId, titleId];
      const episodeKey = episodeId === undefined ? ["progress", sourceId, titleId] : ["progress", sourceId, titleId, episodeId];
      await Promise.all([recentKey, titleKey, episodeKey].map((queryKey) => client.cancelQueries({ queryKey })));
      const removeFrom = (rows: WatchProgress[] | undefined) => rows?.filter((row) =>
        row.sourceId !== sourceId || row.titleId !== titleId || (episodeId !== undefined && row.episodeId !== episodeId));
      client.setQueriesData<WatchProgress[]>({ queryKey: recentKey, predicate: (query) => query.queryKey[1] !== "frames" }, removeFrom);
      client.setQueriesData<WatchProgress[]>({ queryKey: titleKey }, removeFrom);
      client.setQueriesData({ queryKey: episodeKey }, () => null);
      for (const queryKey of [recentKey, titleKey, episodeKey, ["recommendations", sourceId]]) void client.invalidateQueries({ queryKey });
    },
  });
}
