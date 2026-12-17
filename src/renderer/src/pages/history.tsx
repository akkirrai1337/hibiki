import { useMemo } from "react";
import { isMobile } from "@/lib/mobile";
import { LibrarySegments } from "@/components/MobilePageHeader";
import { EmptyState } from "@/components/EmptyState";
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
  const days = Math.floor((Date.now() - epochMs) / 86_400_000);
  if (days <= 0) return t("profile.today");
  if (days === 1) return t("profile.yesterday");
  if (days < 7) return t("profile.daysAgo", { count: days });
  return formatDate(epochMs, locale, { day: "numeric", month: "short" });
}

export function HistoryPage() {
  const { t, i18n } = useTranslation();
  const { rows, loading, cachedTitles, ready } = useWatchHistory(HISTORY_FETCH_LIMIT);
  // Same ["sources"] query the home page uses for its own source badges - a cache hit here, and
  // the map shape WatchFrameCard expects.
  const sources = useQuery({ queryKey: ["sources"], queryFn: () => hibiki.sources.list() });
  const sourceById = useMemo(() => new Map((sources.data ?? []).map((s) => [s.id, s])), [sources.data]);

  return (
    <div className="min-h-full bg-app-bg px-8 py-8 pb-16 mobile:px-4 mobile:pb-6 mobile:pt-4">
      {isMobile ? <LibrarySegments active="/history" /> : <h1 className="mb-6 text-xl font-bold tracking-[-.02em] text-text">{t("history.title")}</h1>}
      {loading ? null : rows.length === 0 ? (
        <EmptyState icon={HistoryIcon} text={t("history.empty")} noChips />
      ) : (
        <VirtualPosterGrid layout="history" items={rows}>
          {({ progress, batch }) => {
            const { sourceId, titleId, episodeId } = progress;
            const key = `${sourceId}:${titleId}`;
            return ready(key)
              ? <HistoryCard key={`${key}:${episodeId}`} progress={progress} batch={batch} cached={cachedTitles?.[key]}
                  sourceById={sourceById} dateLabel={relativeDate(progress.updatedAt, t, i18n.language)} />
              : <WatchFrameCard key={`${key}:${episodeId}`} slot={{ progress, anime: undefined }} />;
          }}
        </VirtualPosterGrid>
      )}
    </div>
  );
}

function HistoryCard({ progress, batch, cached, sourceById, dateLabel }: {
  progress: HistoryRow;
  batch: EpisodeKey[];
  cached?: CachedAnimeEntry;
  sourceById: Map<string, AnimeCardSource>;
  dateLabel: string;
}) {
  const { data: anime } = useQuery(cardTitleQuery(progress, cached));
  const frames = useQuery({
    queryKey: ["recent-progress", "frames", batch],
    queryFn: () => hibiki.progress.listThumbnails(batch),
    enabled: progress.hasThumbnail,
    gcTime: 60_000,
    retry: false,
  });
  const thumbnailDataUrl = frames.data?.find(frame =>
    frame.sourceId === progress.sourceId && frame.titleId === progress.titleId && frame.episodeId === progress.episodeId
  )?.thumbnailDataUrl;
  return <WatchFrameCard
    slot={{ progress: { ...progress, thumbnailDataUrl }, anime }}
    framePending={progress.hasThumbnail && frames.isPending}
    sourceById={sourceById}
    dateLabel={dateLabel}
    showWatchedBadge
    showUnresolved
    removeEpisode={() => hibiki.progress.removeEpisode(progress.sourceId, progress.titleId, progress.episodeId)}
  />;
}
