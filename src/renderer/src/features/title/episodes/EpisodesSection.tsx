import { startTransition, useEffect, useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import { useTranslation } from "react-i18next";
import { ArrowDown01, ArrowDown10, ArrowUpDown, ChevronDown, Download, LayoutGrid, List, Mic, SlidersHorizontal } from "lucide-react";
import { BottomSheet, SheetOption } from "@/components/BottomSheet";
import { GroupDropdown } from "@/components/GroupDropdown";
import { hibiki } from "@/lib/hibiki";
import { invalidateDownloads } from "@/lib/downloadQueries";
import { isGenericDubTitle } from "@/lib/dubTitle";
import { cn } from "@/lib/cn";
import { useEpisodeWindow } from "@/lib/useEpisodeWindow";
import { useHoverPreview } from "@/lib/useHoverPreview";
import { isMobile } from "@/lib/mobile";
import type { usePlaybackGroups } from "@/lib/playbackGroups";
import type { DownloadProgress, Episode, PlaybackGroup, WatchProgress } from "@shared/types";
import { resumeTarget, type ContinueTarget } from "../continue";
import { ErrorBanner } from "../ErrorBanner";
import { EpisodeChip } from "./EpisodeChip";
import { FOLDED_COUNT, foldEpisodes } from "./episodeOrder";
import { DesktopPickerBar } from "./PickerBars";
import type { useEpisodePicking } from "./useEpisodePicking";

let phoneGridHasOpened = false;

/** The episode list: its heading and controls (dub, view, order, the download picker), the grid, and the phone's fold. */
export function EpisodesSection({
  sourceId, animeId, groups, activeGroup, groupsQuery, groupLoading, groupError, setActiveGroupId, continueTarget, progressByEpisode, invalidateProgress,
  downloads, downloadedEpisodeIds, episodesView, setEpisodesView, episodesNewestFirst, setEpisodesNewestFirst, episodesExpanded, setEpisodesExpanded,
  picking, orderedEpisodes, setDownloadEpisode, animeTitle, posterUrl, restoreScroll,
}: {
  sourceId: string;
  animeId: string;
  groups: PlaybackGroup[];
  activeGroup: PlaybackGroup | undefined;
  groupsQuery: ReturnType<typeof usePlaybackGroups>;
  /** The open group's episodes are still being asked for (a season listed on its own). */
  groupLoading: boolean;
  groupError: Error | null;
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
  animeTitle: string;
  posterUrl: string | null;
  restoreScroll: boolean;
}) {
  const { t } = useTranslation();
  const hoverPreview = useHoverPreview();
  const queryClient = useQueryClient();
  const [gridReady, setGridReady] = useState(() => !isMobile || phoneGridHasOpened || restoreScroll);
  const showGrid = gridReady || restoreScroll;
  useEffect(() => {
    if (!activeGroup) return;
    if (showGrid) {
      if (isMobile) phoneGridHasOpened = true;
      return;
    }
    // Give the title header and its Watch button a frame before building the first grid of
    // episode links and context menus. The reserved rows keep the rest of the page in place.
    let frame = requestAnimationFrame(() => {
      frame = requestAnimationFrame(() => startTransition(() => setGridReady(true)));
    });
    return () => cancelAnimationFrame(frame);
  }, [activeGroup, showGrid]);
  const episodes = foldEpisodes(orderedEpisodes, episodesExpanded);
  const range = useEpisodeWindow(episodes.length, episodesView);
  const { selecting, setSelecting, selectedIds, stopSelecting, canPick, toggleEpisode, startDrag, extendDrag } = picking;
  const alternate = activeGroup?.episodes.flatMap((episode) => {
    const progress = progressByEpisode.get(episode.id);
    return episode.id !== continueTarget?.episode.id && progress && !progress.watched && progress.positionMs > 0
      ? [{ episode, progress }] : [];
  }).sort((a, b) => b.progress.updatedAt - a.progress.updatedAt)[0];
  return (
    // `relative`: the header above is its own layer (`relative isolate`), and its art and the dark
    // wash under its text run lower than a short header does. Unpositioned, this section was painted
    // under that layer and its heading came out dimmed; positioned, it is painted after it, on top.
    <div className="relative px-(--page-pad-x) pt-6 mobile:px-4 mobile:pt-5">
      {activeGroup && alternate && !selecting && <Link
        to="/watch/$sourceId/$animeId/$groupId/$episodeId"
        params={{ sourceId, animeId, groupId: activeGroup.id, episodeId: alternate.episode.id }}
        className="mb-3 inline-flex rounded-lg bg-text/6 px-3 py-2 text-xs font-semibold text-text hover:bg-text/10"
      >{resumeTarget(alternate.episode, alternate.progress, t).label}</Link>}
      {isMobile ? (
        // Phone: the heading, the dub as a chip beside it, and two icons: the view and order (one sheet,
        // named in words) and the picking of episodes to download.
        <div className="mb-3">
          <div className="flex items-center gap-2">
            <h2 className="flex shrink-0 items-baseline gap-2 text-lg font-bold tracking-[-.02em] text-text">
              {t("detail.episodes")}
              {activeGroup && <span className="text-sm font-semibold tabular-nums text-muted">{activeGroup.episodes.length}</span>}
            </h2>
            <div className="flex min-w-0 flex-1">
              {groups.length > 1 && <GroupDropdown groups={groups} activeGroupId={activeGroup?.id} onSelect={setActiveGroupId} />}
              {groups.length === 1 && !isGenericDubTitle(groups[0].title) && (
                <span className="inline-flex min-w-0 max-w-full items-center gap-1.5 rounded-full bg-text/6 px-3 py-1.5 text-[13px] font-semibold text-muted">
                  <Mic className="h-3.5 w-3.5 shrink-0" strokeWidth={2} />
                  <span className="truncate">{groups[0].title}{groups[0].qualityLabel ? ` · ${groups[0].qualityLabel}` : ""}</span>
                </span>
              )}
            </div>
            {activeGroup && activeGroup.episodes.length > 0 && (
              <div className="flex shrink-0 items-center">
                {activeGroup.episodes.length > 1 && <EpisodeOptions view={episodesView} setView={setEpisodesView} newestFirst={episodesNewestFirst} setNewestFirst={setEpisodesNewestFirst} />}
                <button onClick={() => (selecting ? stopSelecting() : setSelecting(true))} aria-label={t("detail.downloadDialog.pick")} aria-pressed={selecting} className={cn("flex h-10 w-10 items-center justify-center rounded-full", selecting ? "bg-accent text-accent-fg" : "text-muted active:bg-text/8")}>
                  <Download className="h-[18px] w-[18px]" strokeWidth={2} />
                </button>
              </div>
            )}
          </div>
        </div>
      ) : <div className="mb-4 flex flex-wrap items-center gap-x-5 gap-y-3 mobile:mb-3 mobile:gap-2">
        <h2 className="flex items-baseline gap-2 text-xl font-bold tracking-[-.02em] text-text">
          {t("detail.episodes")}
          {activeGroup && <span className="text-sm font-semibold tabular-nums text-muted">{activeGroup.episodes.length}</span>}
        </h2>
        <div className="flex items-center gap-2">
          {groups.length > 1 && <GroupDropdown groups={groups} activeGroupId={activeGroup?.id} onSelect={setActiveGroupId} align="left" />}
          {/* One dub is not a choice: named, but not something to press. */}
          {groups.length === 1 && !isGenericDubTitle(groups[0].title) && (
            <span className="flex items-center gap-2 rounded-lg bg-text/6 px-3.5 py-2 text-sm font-semibold text-muted">
              <Mic className="h-4 w-4" strokeWidth={2} />
              {groups[0].title}{groups[0].qualityLabel ? ` · ${groups[0].qualityLabel}` : ""}
            </span>
          )}
          {activeGroup && activeGroup.episodes.length > 1 && (
            <div className="flex rounded-lg bg-text/6 p-0.5">
              {([["tiles", LayoutGrid], ["list", List]] as const).map(([view, Icon]) => (
                <button
                  key={view}
                  onClick={() => setEpisodesView(view)}
                  aria-label={t(`detail.episodesView.${view}`)}
                  title={t(`detail.episodesView.${view}`)}
                  className={cn("flex h-8 w-9 items-center justify-center rounded-md transition-colors", episodesView === view ? "bg-text/12 text-text" : "text-muted hover:text-text")}
                >
                  <Icon className="h-4 w-4" strokeWidth={2} />
                </button>
              ))}
            </div>
          )}
          {activeGroup && activeGroup.episodes.length > 1 && (
            <button
              onClick={() => setEpisodesNewestFirst(!episodesNewestFirst)}
              className="flex items-center gap-2 rounded-lg bg-text/6 px-3.5 py-2 text-sm font-semibold text-muted transition-colors hover:bg-text/10 hover:text-text"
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
              className={cn("flex h-9 w-9 items-center justify-center rounded-lg transition-colors", selecting ? "bg-accent text-accent-fg" : "bg-text/6 text-muted hover:bg-text/10 hover:text-text")}
            >
              <Download className="h-4 w-4" strokeWidth={2} />
            </button>
          )}
        </div>
      </div>}
      {(groupsQuery.isLoading || groupLoading) && <div className="text-sm text-muted">{t("detail.loadingEpisodes")}</div>}
      {groupsQuery.isError && <ErrorBanner message={(groupsQuery.error as Error).message} />}
      {!groupsQuery.isError && groupError && <ErrorBanner message={groupError.message} />}
      {groups.length === 0 && !groupsQuery.isLoading && !groupsQuery.isError && <div className="text-sm text-muted">{t("detail.noEpisodesYet")}</div>}
      {activeGroup && <div ref={range.ref} style={range.style} aria-busy={!showGrid || undefined} className={cn("grid gap-2.5 mobile:gap-1.5", episodesView === "tiles" ? "grid-cols-[repeat(auto-fill,minmax(112px,1fr))] mobile:grid-cols-[repeat(auto-fill,minmax(72px,1fr))]" : "grid-cols-[repeat(auto-fill,minmax(300px,1fr))]")}>
        {showGrid ? episodes.slice(range.start, range.end).map((ep) => (
          <EpisodeChip
            key={ep.id}
            hoverPreview={hoverPreview}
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
              invalidateDownloads(queryClient);
            }}
            onDownload={() => setDownloadEpisode(ep)}
            downloadMeta={{ animeTitle, posterUrl }}
            dragPick={isMobile ? undefined : { start: () => startDrag(ep), extend: () => extendDrag(ep) }}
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
        )) : episodes.slice(0, FOLDED_COUNT).map((episode) => (
          <div key={episode.id} aria-hidden className={cn("rounded-xl border border-border bg-text/4", episodesView === "tiles" ? "h-[76px]" : "h-[50px]")} />
        ))}
      </div>}
        {selecting && activeGroup && !isMobile && <DesktopPickerBar picking={picking} orderedEpisodes={orderedEpisodes} sourceId={sourceId} animeId={animeId} groupId={activeGroup.id} animeTitle={animeTitle} posterUrl={posterUrl} />}
      {isMobile && activeGroup && activeGroup.episodes.length > FOLDED_COUNT && (
        <button
          onClick={() => setEpisodesExpanded((open) => !open)}
          className="mt-2.5 flex w-full items-center justify-center gap-1.5 rounded-xl border border-text/15 bg-text/6 py-2.5 text-[13px] font-semibold text-text/85 active:bg-text/10"
        >
          {episodesExpanded ? t("detail.relatedShowLess") : t("detail.relatedShowMore", { count: activeGroup.episodes.length - FOLDED_COUNT })}
          <ChevronDown className={cn("h-4 w-4 transition-transform", episodesExpanded && "rotate-180")} strokeWidth={2.25} />
        </button>
      )}
    </div>
  );
}

/** Phone: how the list looks and which end it starts from, chosen by name in a sheet. */
function EpisodeOptions({ view, setView, newestFirst, setNewestFirst }: { view: "tiles" | "list"; setView: (view: "tiles" | "list") => void; newestFirst: boolean; setNewestFirst: (newestFirst: boolean) => void }) {
  const { t } = useTranslation();
  const [open, setOpen] = useState(false);
  const icon = "h-5 w-5";
  const heading = "px-3.5 pb-1 pt-3 text-xs font-semibold text-muted";
  return <>
    <button type="button" data-episode-options="" onClick={() => setOpen(true)} aria-label={t("detail.episodesOptions")} className="flex h-10 w-10 items-center justify-center rounded-full text-muted active:bg-text/8">
      <SlidersHorizontal className="h-[18px] w-[18px]" strokeWidth={2} />
    </button>
    <BottomSheet open={open} onClose={() => setOpen(false)} title={t("detail.episodesOptions")}>
      <p className={heading}>{t("detail.episodesViewLabel")}</p>
      <SheetOption icon={<LayoutGrid className={icon} strokeWidth={2} />} label={t("detail.episodesView.tiles")} selected={view === "tiles"} onClick={() => { setView("tiles"); setOpen(false); }} />
      <SheetOption icon={<List className={icon} strokeWidth={2} />} label={t("detail.episodesView.list")} selected={view === "list"} onClick={() => { setView("list"); setOpen(false); }} />
      <p className={heading}>{t("detail.episodesOrderLabel")}</p>
      <SheetOption icon={<ArrowDown01 className={icon} strokeWidth={2} />} label={t("detail.episodesOldestFirst")} selected={!newestFirst} onClick={() => { setNewestFirst(false); setOpen(false); }} />
      <SheetOption icon={<ArrowDown10 className={icon} strokeWidth={2} />} label={t("detail.episodesNewestFirst")} selected={newestFirst} onClick={() => { setNewestFirst(true); setOpen(false); }} />
    </BottomSheet>
  </>;
}
