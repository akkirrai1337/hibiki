import { useQueryClient } from "@tanstack/react-query";
import { useTranslation } from "react-i18next";
import { ArrowDown01, ArrowDown10, ArrowUpDown, ChevronDown, Download, LayoutGrid, List, Mic } from "lucide-react";
import { GroupDropdown } from "@/components/GroupDropdown";
import { hibiki } from "@/lib/hibiki";
import { isGenericDubTitle } from "@/lib/dubTitle";
import { cn } from "@/lib/cn";
import { isMobile } from "@/lib/mobile";
import type { usePlaybackGroups } from "@/lib/playbackGroups";
import type { DownloadProgress, Episode, PlaybackGroup, WatchProgress } from "@shared/types";
import type { ContinueTarget } from "../continue";
import { ErrorBanner } from "../ErrorBanner";
import { EpisodeChip } from "./EpisodeChip";
import { foldedCount, foldEpisodes, orderEpisodes } from "./episodeOrder";
import { DesktopPickerBar } from "./PickerBars";
import type { useEpisodePicking } from "./useEpisodePicking";

/** The episode list: its heading and controls (dub, view, order, the download picker), the grid, and the phone's fold. */
export function EpisodesSection({
  sourceId, animeId, groups, activeGroup, groupsQuery, setActiveGroupId, continueTarget, progressByEpisode, invalidateProgress,
  downloads, downloadedEpisodeIds, episodesView, setEpisodesView, episodesNewestFirst, setEpisodesNewestFirst, episodesExpanded, setEpisodesExpanded,
  picking, orderedEpisodes, setDownloadEpisode,
}: {
  sourceId: string;
  animeId: string;
  groups: PlaybackGroup[];
  activeGroup: PlaybackGroup | undefined;
  groupsQuery: ReturnType<typeof usePlaybackGroups>;
  setActiveGroupId: (id: string) => void;
  continueTarget: ContinueTarget | null;
  progressByEpisode: Map<string, WatchProgress>;
  invalidateProgress: (episodeId: string) => void;
  downloads: Record<string, DownloadProgress>;
  downloadedEpisodeIds: ReadonlySet<string>;
  episodesView: "tiles" | "list";
  setEpisodesView: (view: "tiles" | "list") => void;
  episodesNewestFirst: boolean;
  setEpisodesNewestFirst: (newestFirst: boolean) => void;
  episodesExpanded: boolean;
  setEpisodesExpanded: React.Dispatch<React.SetStateAction<boolean>>;
  picking: ReturnType<typeof useEpisodePicking>;
  orderedEpisodes: Episode[];
  setDownloadEpisode: (episodes: Episode | Episode[]) => void;
}) {
  const { t } = useTranslation();
  const queryClient = useQueryClient();
  const { selecting, setSelecting, selectedIds, stopSelecting, canPick, toggleEpisode } = picking;
  return (
    <div className="px-8 pt-6 mobile:px-4 mobile:pt-5">
      {isMobile ? (
        // Phone: the heading with the view and order as two small icons beside it, and the dub as a
        // chip under it - controls the size of what they control, not the size of buttons.
        <div className="mb-3">
          <div className="flex items-center gap-2">
            <h2 className="flex shrink-0 items-baseline gap-2 text-lg font-bold tracking-[-.02em] text-text">
              {t("detail.episodes")}
              {activeGroup && <span className="text-sm font-semibold tabular-nums text-muted">{activeGroup.episodes.length}</span>}
            </h2>
            <div className="flex min-w-0 flex-1">
              {groups.length > 1 && <GroupDropdown groups={groups} activeGroupId={activeGroup?.id} onSelect={setActiveGroupId} />}
              {groups.length === 1 && !isGenericDubTitle(groups[0].title) && (
                <span className="inline-flex min-w-0 max-w-full items-center gap-1.5 rounded-full bg-text/[.06] px-3 py-1.5 text-[13px] font-semibold text-muted">
                  <Mic className="h-3.5 w-3.5 shrink-0" strokeWidth={2} />
                  <span className="truncate">{groups[0].title}{groups[0].qualityLabel ? ` · ${groups[0].qualityLabel}` : ""}</span>
                </span>
              )}
            </div>
            {activeGroup && activeGroup.episodes.length > 0 && (
              <div className="flex shrink-0 items-center">
                {activeGroup.episodes.length > 1 && <>
                {([["tiles", LayoutGrid], ["list", List]] as const).map(([view, Icon]) => (
                  <button key={view} onClick={() => setEpisodesView(view)} aria-label={t(`detail.episodesView.${view}`)} className={cn("flex h-8 w-8 items-center justify-center rounded-full", episodesView === view ? "bg-text/[.1] text-text" : "text-muted")}>
                    <Icon className="h-[18px] w-[18px]" strokeWidth={2} />
                  </button>
                ))}
                <button onClick={() => setEpisodesNewestFirst(!episodesNewestFirst)} aria-label={episodesNewestFirst ? t("detail.episodesNewestFirst") : t("detail.episodesOldestFirst")} className="flex h-8 w-8 items-center justify-center rounded-full text-muted active:bg-text/[.08]">
                  {episodesNewestFirst ? <ArrowDown10 className="h-[18px] w-[18px]" strokeWidth={2} /> : <ArrowDown01 className="h-[18px] w-[18px]" strokeWidth={2} />}
                </button>
                </>}
                <button onClick={() => (selecting ? stopSelecting() : setSelecting(true))} aria-label={t("detail.downloadDialog.pick")} aria-pressed={selecting} className={cn("flex h-8 w-8 items-center justify-center rounded-full", selecting ? "bg-accent text-accent-fg" : "text-muted active:bg-text/[.08]")}>
                  <Download className="h-[18px] w-[18px]" strokeWidth={2} />
                </button>
              </div>
            )}
          </div>
        </div>
      ) : <div className="mb-4 flex flex-wrap items-center justify-between gap-3 mobile:mb-3 mobile:gap-2">
        <h2 className="flex items-baseline gap-2 text-xl font-bold tracking-[-.02em] text-text">
          {t("detail.episodes")}
          {activeGroup && <span className="text-sm font-semibold tabular-nums text-muted">{activeGroup.episodes.length}</span>}
        </h2>
        <div className="flex items-center gap-2">
          {groups.length > 1 && <GroupDropdown groups={groups} activeGroupId={activeGroup?.id} onSelect={setActiveGroupId} align="right" />}
          {/* One dub is not a choice: named, but not something to press. */}
          {groups.length === 1 && !isGenericDubTitle(groups[0].title) && (
            <span className="flex items-center gap-2 rounded-lg bg-text/[.06] px-3.5 py-2 text-sm font-semibold text-muted">
              <Mic className="h-4 w-4" strokeWidth={2} />
              {groups[0].title}{groups[0].qualityLabel ? ` · ${groups[0].qualityLabel}` : ""}
            </span>
          )}
          {activeGroup && activeGroup.episodes.length > 1 && (
            <div className="flex rounded-lg bg-text/[.06] p-0.5">
              {([["tiles", LayoutGrid], ["list", List]] as const).map(([view, Icon]) => (
                <button
                  key={view}
                  onClick={() => setEpisodesView(view)}
                  aria-label={t(`detail.episodesView.${view}`)}
                  title={t(`detail.episodesView.${view}`)}
                  className={cn("flex h-8 w-9 items-center justify-center rounded-md transition-colors", episodesView === view ? "bg-text/[.12] text-text" : "text-muted hover:text-text")}
                >
                  <Icon className="h-4 w-4" strokeWidth={2} />
                </button>
              ))}
            </div>
          )}
          {activeGroup && activeGroup.episodes.length > 1 && (
            <button
              onClick={() => setEpisodesNewestFirst(!episodesNewestFirst)}
              className="flex items-center gap-2 rounded-lg bg-text/[.06] px-3.5 py-2 text-sm font-semibold text-muted transition-colors hover:bg-text/[.1] hover:text-text"
            >
              <ArrowUpDown className="h-4 w-4" strokeWidth={2} />
              {episodesNewestFirst ? t("detail.episodesNewestFirst") : t("detail.episodesOldestFirst")}
            </button>
          )}
          {activeGroup && activeGroup.episodes.length > 0 && (
            <button
              onClick={() => (selecting ? stopSelecting() : setSelecting(true))}
              aria-label={t("detail.downloadDialog.pick")}
              title={t("detail.downloadDialog.pick")}
              aria-pressed={selecting}
              className={cn("flex h-9 w-9 items-center justify-center rounded-lg transition-colors", selecting ? "bg-accent text-accent-fg" : "bg-text/[.06] text-muted hover:bg-text/[.1] hover:text-text")}
            >
              <Download className="h-4 w-4" strokeWidth={2} />
            </button>
          )}
        </div>
      </div>}
      {groupsQuery.isLoading && <div className="text-sm text-muted">{t("detail.loadingEpisodes")}</div>}
      {groupsQuery.isError && <ErrorBanner message={(groupsQuery.error as Error).message} />}
      {groups.length === 0 && !groupsQuery.isLoading && !groupsQuery.isError && <div className="text-sm text-muted">{t("detail.noEpisodesYet")}</div>}
      {activeGroup && <div className={cn("grid gap-2.5 mobile:gap-2", episodesView === "tiles" ? "grid-cols-[repeat(auto-fill,minmax(112px,1fr))] mobile:grid-cols-[repeat(auto-fill,minmax(72px,1fr))]" : "grid-cols-[repeat(auto-fill,minmax(300px,1fr))]")}>
        {foldEpisodes(orderEpisodes(activeGroup.episodes, episodesNewestFirst), episodesView, episodesExpanded).map((ep) => (
          <EpisodeChip
            key={ep.id}
            sourceId={sourceId}
            animeId={animeId}
            groupId={activeGroup.id}
            episode={ep}
            isNext={continueTarget?.episode.id === ep.id}
            view={episodesView}
            progress={progressByEpisode.get(ep.id)}
            download={downloads[ep.id]}
            isDownloaded={downloadedEpisodeIds.has(ep.id)}
            picking={selecting ? { selected: selectedIds.has(ep.id), pickable: canPick(ep), onToggle: (range) => toggleEpisode(ep, range) } : undefined}
            onRemoveDownload={async () => {
              await hibiki.downloads.remove(sourceId, animeId, ep.id);
              queryClient.invalidateQueries({ queryKey: ["downloadedEpisodes"] });
            }}
            onDownload={() => setDownloadEpisode(ep)}
            onMarkWatched={async () => {
              const existing = progressByEpisode.get(ep.id);
              await hibiki.progress.upsert({
                ...existing,
                sourceId,
                titleId: animeId,
                episodeId: ep.id,
                episodeNumber: ep.number,
                groupId: activeGroup.id,
                positionMs: existing?.positionMs ?? 0,
                durationMs: existing?.durationMs ?? 0,
                watched: true,
                updatedAt: Date.now(),
                // Nothing was played to get here. The episode counts as completed, which the
                // upsert books on its own, but the time never happened and must not be invented.
                watchedDeltaMs: 0,
              });
              invalidateProgress(ep.id);
            }}
            onClearProgress={async () => {
              await hibiki.progress.removeEpisode(sourceId, animeId, ep.id);
              invalidateProgress(ep.id);
            }}
          />
        ))}
      </div>}
        {selecting && activeGroup && !isMobile && <DesktopPickerBar picking={picking} orderedEpisodes={orderedEpisodes} setDownloadEpisode={setDownloadEpisode} />}
      {isMobile && activeGroup && activeGroup.episodes.length > foldedCount(episodesView) && (
        <button
          onClick={() => setEpisodesExpanded((open) => !open)}
          className="mt-2.5 flex w-full items-center justify-center gap-1.5 rounded-xl border border-text/15 bg-text/[.06] py-2.5 text-[13px] font-semibold text-text/85 active:bg-text/[.1]"
        >
          {episodesExpanded ? t("detail.relatedShowLess") : t("detail.relatedShowMore", { count: activeGroup.episodes.length - foldedCount(episodesView) })}
          <ChevronDown className={cn("h-4 w-4 transition-transform", episodesExpanded && "rotate-180")} strokeWidth={2.25} />
        </button>
      )}
    </div>
  );
}
