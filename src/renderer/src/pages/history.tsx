import { useMemo, useState } from "react";
import { isMobile } from "@/lib/mobile";
import { LibrarySegments } from "@/components/MobilePageHeader";
import { EmptyState } from "@/components/EmptyState";
import { PageWidth } from "@/components/PageWidth";
import { useQuery } from "@tanstack/react-query";
import { useTranslation } from "react-i18next";
import type { TFunction } from "i18next";
import { History as HistoryIcon } from "lucide-react";
import { hibiki } from "@/lib/hibiki";
import { cardTitleQuery, useWatchHistory } from "@/lib/continueWatching";
import { VirtualPosterGrid } from "@/components/VirtualPosterGrid";
import type { AnimeCardSource } from "@/components/AnimeCard";
import type { CachedAnimeEntry, EpisodeKey, HistoryRow } from "@shared/types";
import { WatchFrameCard } from "@/components/WatchFrameCard";
import { formatDate } from "@/lib/dateFormat";

// Rendered persistently from __root.tsx instead - see index.tsx for why.
// Deliberately generous - every episode with any saved progress at all, not just what fits the
// home page's "continue watching" row (12) - this page exists specifically to see everything.
const HISTORY_FETCH_LIMIT = 200;

function relativeDate(epochMs: number, t: TFunction, locale: string): string {
  const today = new Date(Date.now());
  const viewed = new Date(epochMs);
  const day = (date: Date) => Date.UTC(date.getFullYear(), date.getMonth(), date.getDate());
  const days = (day(today) - day(viewed)) / 86_400_000;
  if (days <= 0) return t("profile.today");
  if (days === 1) return t("profile.yesterday");
  if (days < 7) return t("profile.daysAgo", { count: days });
  return formatDate(epochMs, locale, { day: "numeric", month: "short" });
}

export function HistoryPage() {
  const { t, i18n } = useTranslation();
  const [limit, setLimit] = useState(HISTORY_FETCH_LIMIT);
  const { rows, loading, error, retry, readTitle, canLoadMore } = useWatchHistory(limit);
  // Same ["sources"] query the home page uses for its own source badges - a cache hit here, and
  // the map shape WatchFrameCard expects.
  const sources = useQuery({ queryKey: ["sources"], queryFn: () => hibiki.sources.list() });
  const sourceById = useMemo(() => new Map((sources.data ?? []).map((s) => [s.id, s])), [sources.data]);

  return (
    <div className="min-h-full bg-app-bg px-(--page-pad-x) py-8 pb-16 mobile:px-4 mobile:pb-6 mobile:pt-4">
      <PageWidth>
        {isMobile ? <LibrarySegments active="/history" /> : <h1 className="mb-6 text-xl font-bold tracking-[-.02em] text-text">{t("history.title")}</h1>}
        {loading ? null : rows.length === 0 ? (
          <EmptyState icon={HistoryIcon} text={t(error ? "history.loadFailed" : "history.empty")} noChips
            action={error && <button type="button" className="rounded-md bg-text/6 px-3 py-2 text-sm text-text" onClick={() => void retry()}>{t("common.retry")}</button>} />
        ) : (
          <VirtualPosterGrid layout="history" items={rows}>
            {({ progress, batch }) => {
              const { sourceId, titleId, episodeId } = progress;
              return <HistoryCard key={JSON.stringify([sourceId, titleId, episodeId])}
                progress={progress} batch={batch} readTitle={readTitle}
                sourceById={sourceById} dateLabel={relativeDate(progress.updatedAt, t, i18n.language)} />;
            }}
          </VirtualPosterGrid>
        )}
        {canLoadMore && <div className="mt-6 flex justify-center">
          <button type="button" className="rounded-xl border border-border px-5 py-2.5 text-sm font-semibold" onClick={() => setLimit((count) => count + HISTORY_FETCH_LIMIT)}>
            {t("catalogPage.loadMore")}
          </button>
        </div>}
      </PageWidth>
    </div>
  );
}

interface CardProps {
  progress: HistoryRow;
  sourceById: Map<string, AnimeCardSource>;
  dateLabel: string;
}

function HistoryCard({ progress, batch, readTitle, ...props }: CardProps & {
  batch: EpisodeKey[];
  readTitle: (row: HistoryRow) => Promise<CachedAnimeEntry | null>;
}) {
  const cached = useQuery({
    queryKey: ["cached-titles", "history", progress.sourceId, progress.titleId],
    queryFn: () => readTitle(progress),
    staleTime: Infinity,
    retry: false,
  });
  const frames = useQuery({
    queryKey: ["recent-progress", "frames", batch],
    // Let the title batch dispatch first, without waiting for its result.
    queryFn: () => Promise.resolve().then(() => hibiki.progress.listThumbnails(batch)),
    enabled: progress.hasThumbnail,
    gcTime: 60_000,
    retry: false,
  });
  // Mount the shared anime query only after the SQLite lookup can supply initialData.
  if (cached.isPending) return <WatchFrameCard slot={{ progress, anime: undefined }} />;
  const thumbnailDataUrl = frames.data?.find(frame =>
    frame.sourceId === progress.sourceId && frame.titleId === progress.titleId && frame.episodeId === progress.episodeId
  )?.thumbnailDataUrl;
  return <HistoryEntry {...props} progress={progress} cached={cached.data ?? undefined}
    thumbnailDataUrl={thumbnailDataUrl} framePending={progress.hasThumbnail && frames.isPending} />;
}

function HistoryEntry({ progress, cached, thumbnailDataUrl, ...props }: CardProps & {
  cached?: CachedAnimeEntry;
  thumbnailDataUrl?: string | null;
  framePending: boolean;
}) {
  const { data: anime, isError } = useQuery(cardTitleQuery(progress, cached));
  return <WatchFrameCard
    {...props}
    slot={{ progress: { ...progress, ...(thumbnailDataUrl !== undefined ? { thumbnailDataUrl } : {}) }, anime: anime ?? (isError ? null : undefined) }}
    showWatchedBadge
    showUnresolved
    episodeOnly
  />;
}
