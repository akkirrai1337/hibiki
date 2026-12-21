import { useState } from "react";
import { Link } from "@tanstack/react-router";
import { useTranslation } from "react-i18next";
import { AnimatePresence, motion } from "motion/react";
import * as ContextMenu from "@radix-ui/react-context-menu";
import * as Tooltip from "@radix-ui/react-tooltip";
import { Check, ChevronRight, Clock, Download, Loader2, Eraser, Eye, Heart, Pause, Play, Trash2, TriangleAlert, X } from "lucide-react";
import { hibiki } from "@/lib/hibiki";
import { cn } from "@/lib/cn";
import { formatDate } from "@/lib/dateFormat";
import { isMobile } from "@/lib/mobile";
import { episodeFavoriteKey, useEpisodeFavoritesStore } from "@/stores/episodeFavoritesStore";
import type { DownloadProgress, Episode, WatchProgress } from "@shared/types";
import { startDownloads, useDownloadOptions, useVariantSizes, type DownloadVariant } from "../download/useDownloadOptions";

export const GENERIC_EPISODE_TITLE = /^(эпизод|серия|серія|episode|ep\.?)\s*\d+$/i;

export function EpisodeChip({
  sourceId,
  animeId,
  groupId,
  episode,
  hoverPreview,
  isNext,
  view,
  progress,
  download,
  isDownloaded,
  onDownload,
  onRemoveDownload,
  onMarkWatched,
  onClearProgress,
  picking,
  downloadMeta,
  dragPick,
}: {
  sourceId: string;
  animeId: string;
  groupId: string;
  episode: Episode;
  hoverPreview: boolean;
  // Set while the grid picks episodes to download: a click then picks instead of playing.
  picking?: { selected: boolean; pickable: boolean; onToggle: (range: boolean) => void };
  // The episode "continue" leads to: where the viewer left off.
  isNext: boolean;
  view: "tiles" | "list";
  progress?: WatchProgress;
  download?: DownloadProgress;
  // Persisted (survives a reload, a re-visit, this component never having mounted before) -
  // distinct from `download`, which only ever reflects an in-flight or just-now-finished transfer
  // this browsing session actually saw happen. Without this, the context menu had no way to know
  // an episode was already downloaded and just kept offering "Download" for it every time.
  isDownloaded: boolean;
  onDownload: () => void;
  onRemoveDownload: () => void;
  onMarkWatched: () => void;
  onClearProgress: () => void;
  /** Desktop: lets the menu start a download itself, in a quality picked from a submenu. */
  downloadMeta?: { animeTitle: string; posterUrl: string | null };
  /** Desktop: picking by dragging over episodes (with Shift, or anyhow while picking). */
  dragPick?: { start: () => void; extend: () => void };
}) {
  const { t, i18n } = useTranslation();
  const watched = progress?.watched ?? false;
  const percent = !watched && progress && progress.durationMs > 0 ? Math.min(100, (progress.positionMs / progress.durationMs) * 100) : 0;

  const favoriteKey = episodeFavoriteKey(sourceId, animeId, episode.id);
  const isFavorite = useEpisodeFavoritesStore((s) => !!s.favorites[favoriteKey]);
  const toggleFavorite = useEpisodeFavoritesStore((s) => s.toggleFavorite);

  const downloading = download?.status === "downloading";
  const paused = download?.status === "paused";
  const queued = download?.status === "queued";
  const downloadPercent = download?.percent ?? 0;
  const [menuOpen, setMenuOpen] = useState(false);
  // The big number already says "episode N", so a title that only repeats it is not worth a line.
  const subtitle = episode.title && !GENERIC_EPISODE_TITLE.test(episode.title.trim()) ? episode.title : null;
  // What the source tells about the episode itself, shown in the list: when it came out and whose it is.
  const aired = episode.airedAt ? formatDate(episode.airedAt, i18n.language, { day: "numeric", month: "short", year: "numeric" }) : null;
  const status = watched ? t("detail.episodeStatus.watched")
    : percent > 0 ? t("detail.episodeStatus.progress", { percent: Math.round(percent) })
    : isNext ? t("detail.episodeStatus.next")
    : (isDownloaded || download?.status === "done") ? t("detail.episodeStatus.downloaded")
    : null;
  const details = [status, aired, episode.team?.trim() || null].filter(Boolean).join(" · ");
  const [previewFailed, setPreviewFailed] = useState(false);
  const preview = episode.previewUrl && !previewFailed ? episode.previewUrl : null;
  const summary = episode.summary?.trim() || null;

  // Both the pause button (below) and the context menu's "cancel" item are nested inside the
  // whole-card <Link> - without stopping the click here it'd also fire the Link's own navigation
  // to the watch page underneath whatever was actually clicked.
  const onTogglePause = (e: React.MouseEvent) => {
    e.preventDefault();
    e.stopPropagation();
    if (downloading) hibiki.downloads.pause(sourceId, animeId, episode.id);
    else hibiki.downloads.resume(sourceId, animeId, episode.id);
  };

  return (
    <ContextMenu.Root onOpenChange={setMenuOpen}>
      <SummaryTooltip summary={view === "list" && !isMobile && !picking ? summary : null}>
      <ContextMenu.Trigger asChild disabled={!!picking}>
        <Link
          to="/watch/$sourceId/$animeId/$groupId/$episodeId"
          params={{ sourceId, animeId, groupId, episodeId: episode.id }}
          onClick={dragPick
            // Desktop: the press already picked it (onMouseDown); a Shift+click must not open a window either.
            ? (e) => { if (picking || e.shiftKey) e.preventDefault(); }
            : picking ? (e) => { e.preventDefault(); picking.onToggle(e.shiftKey); } : undefined}
          onMouseDown={dragPick ? (e) => {
            if (e.button !== 0 || !(picking || e.shiftKey)) return;
            e.preventDefault();
            dragPick.start();
          } : undefined}
          onMouseEnter={dragPick?.extend}
          // Phone: a long press picks the range up to the last one tapped, as Shift+click does.
          onContextMenu={picking && isMobile ? (e) => { e.preventDefault(); picking.onToggle(true); } : undefined}
          aria-pressed={picking ? picking.selected : undefined}
          className={cn(
            "relative flex overflow-hidden rounded-xl border transition-colors",
            // Without "group" the play button and the sliding icons stay put: a click picks here.
            hoverPreview && !picking && "group",
            picking && "select-none",
            picking && !picking.pickable && "pointer-events-none opacity-35",
            picking?.selected && "border-accent! bg-accent/[.14]! opacity-100!",
            picking?.pickable && !picking.selected && "hover:border-text/30",
            view === "tiles" ? "h-[76px] flex-col items-center justify-center px-2 text-center" : "h-[62px] items-center gap-3.5 px-3.5 mobile:h-[50px] mobile:gap-3 mobile:px-2.5",
            isNext ? "border-accent/70 bg-accent/9" : watched ? "border-border bg-text/2 opacity-60 hover:opacity-100" : "border-border bg-text/4 hover:border-accent/40 hover:bg-text/[.07]",
          )}
        >
          {view === "list" && preview ? (
            // The episode's own frame, when the source has one, with its number on it.
            <span className="relative h-10 w-[71px] shrink-0 overflow-hidden rounded-lg bg-text/[.07] mobile:h-8 mobile:w-[57px]">
              <img src={preview} alt="" loading="lazy" draggable={false} onError={() => setPreviewFailed(true)} className={cn("h-full w-full object-cover", watched && "grayscale-[.6]")} />
              <span className={cn("absolute bottom-0.5 left-0.5 rounded-md px-1 text-[10px] font-bold leading-[14px] tabular-nums", isNext || percent > 0 ? "bg-accent text-accent-fg" : "bg-black/70 text-white")}>{episode.number}</span>
            </span>
          ) : view === "list" ? (
            <span className={cn("flex h-10 w-10 shrink-0 items-center justify-center rounded-xl text-base font-bold tabular-nums mobile:h-8 mobile:w-8 mobile:rounded-lg mobile:text-sm transition-colors", isNext || percent > 0 ? "bg-accent/20 text-accent-text" : "bg-text/[.07] text-text/80 group-hover:bg-accent/15 group-hover:text-accent-text")}>{episode.number}</span>
          ) : (
            // The number gives way to a play button under the pointer, in the same spot.
            <span className="relative flex h-9 w-full items-center justify-center">
              <span className={cn("text-xl font-bold leading-none tabular-nums transition-[opacity,scale] duration-200 group-hover:scale-75 group-hover:opacity-0", isNext || percent > 0 ? "text-accent-text" : watched ? "text-muted" : "text-text")}>{episode.number}</span>
              {hoverPreview && !picking && <span className="absolute flex h-9 w-9 scale-75 items-center justify-center rounded-full bg-accent text-accent-fg opacity-0 shadow-lg transition-[opacity,scale] duration-200 group-hover:scale-100 group-hover:opacity-100">
                <Play className="ml-0.5 h-4 w-4 fill-current" strokeWidth={0} />
              </span>}
            </span>
          )}
          {view === "list" && (
            <span className="flex min-w-0 flex-1 flex-col text-left">
              <span className="flex min-w-0 items-center gap-1.5">
                <span className="line-clamp-1 min-w-0 select-text text-sm font-semibold text-text/90">{subtitle ?? t("detail.episodeFallback", { number: episode.number })}</span>
                {episode.filler && <span className="shrink-0 rounded-md bg-text/[.08] px-1.5 text-[10px] font-semibold leading-4 text-text/60">{t("detail.filler")}</span>}
              </span>
              {/* What became of it, then when it came out and whose it is: one short line. */}
              {details && <span className="mt-0.5 line-clamp-1 text-[11px] text-muted mobile:mt-0 mobile:leading-tight">{details}</span>}
            </span>
          )}
          {/* In tiles, its own corner badge; in list, folded into the icon group below instead of
              sitting here as its own flex child - this row's gap is meant for its two or three
              real sections (number, title, icon group), not one icon on its own, which is what
              was leaving it looking oddly far from the rest. */}
          {picking?.pickable && (
            <span className={cn(
              "absolute flex h-[18px] w-[18px] items-center justify-center rounded-full border transition-colors",
              view === "tiles" ? "left-1.5 top-1.5" : "right-3.5 top-1/2 -translate-y-1/2",
              picking.selected ? "border-accent bg-accent text-accent-fg" : "border-text/35 bg-black/20",
            )}>
              {picking.selected && <Check className="h-3 w-3" strokeWidth={3} />}
            </span>
          )}
          {episode.filler && view === "tiles" && <span title={t("detail.filler")} className="absolute bottom-1.5 left-1/2 h-1 w-1 -translate-x-1/2 rounded-full bg-text/45" />}
          {isFavorite && view === "tiles" && !picking && <Heart className="absolute left-1.5 top-1.5 h-3 w-3 shrink-0 fill-rose-400 text-rose-400" strokeWidth={0} />}
          <span
            className={cn(
              "flex items-center gap-1.5 transition-transform duration-200",
              view === "tiles" ? "absolute right-1.5 top-1.5 gap-1" : "shrink-0",
              // Pinned to the row's right edge same as always; on hover they just make room for
              // the play button rather than it landing on top of them or them vanishing outright.
              view === "list" && !downloading && !paused && "group-hover:-translate-x-8",
              // The pick circle takes this spot in a row.
              view === "list" && picking?.pickable && "invisible",
            )}
          >
            {isFavorite && view === "list" && <Heart className="h-3 w-3 shrink-0 fill-rose-400 text-rose-400" strokeWidth={0} />}
            {queued && <Clock className="h-3 w-3 text-muted" strokeWidth={2.25} />}
            {(download?.status === "error" || download?.status === "unsupported") && <TriangleAlert className="h-3 w-3 text-rose-400" strokeWidth={2.5} />}
            {(downloading || paused) && (
              <>
                <span className="text-[10px] font-semibold tabular-nums text-accent-text">{downloadPercent}%</span>
                <button
                  type="button"
                  onClick={onTogglePause}
                  aria-label={downloading ? t("detail.episodeMenu.pauseDownload") : t("detail.episodeMenu.resumeDownload")}
                  title={downloading ? t("detail.episodeMenu.pauseDownload") : t("detail.episodeMenu.resumeDownload")}
                  className="flex h-4 w-4 items-center justify-center rounded-full bg-accent/15 text-accent-text transition-colors hover:bg-accent/25"
                >
                  {downloading ? <Pause className="h-2.5 w-2.5 fill-current" strokeWidth={0} /> : <Play className="h-2.5 w-2.5 fill-current" strokeWidth={0} />}
                </button>
              </>
            )}
            {!downloading && !paused && (isDownloaded || download?.status === "done") && <Download className="h-3 w-3 text-emerald-400" strokeWidth={2.5} />}
            {watched && <Check className="h-3 w-3 text-muted" strokeWidth={2.5} />}
          </span>
          {/* The list's own affordance: takes the spot the icons above just made room for by
              sliding left, rather than covering them or a spot of its own further out. */}
          {hoverPreview && !picking && view === "list" && !downloading && !paused && (
            <span className="absolute right-3.5 top-1/2 flex h-7 w-7 -translate-y-1/2 items-center justify-center rounded-full bg-accent text-accent-fg opacity-0 transition-opacity duration-200 group-hover:opacity-100">
              <Play className="h-3 w-3 fill-current" strokeWidth={0} />
            </span>
          )}
          {(downloading || paused) ? (
            <div className="absolute inset-x-0 bottom-0 h-[3px] bg-text/10"><div className={cn("h-full bg-accent transition-[width]", paused && "opacity-50")} style={{ width: `${downloadPercent}%` }} /></div>
          ) : percent > 0 ? (
            <div className="absolute inset-x-0 bottom-0 h-[3px] bg-text/10"><div className="h-full bg-accent" style={{ width: `${percent}%` }} /></div>
          ) : null}
        </Link>
      </ContextMenu.Trigger>
      </SummaryTooltip>
      <AnimatePresence>
        {/* `forceMount` on both Portal and Content hands the actual mount/unmount timing to our
            own AnimatePresence instead of Radix's default (instant show/hide) - same "no `scale`"
            reasoning as the LibraryButton dropdown above (Chromium re-rasterizes scaled text at a
            slightly different subpixel size every frame), just a plain fade+slide instead. */}
        {menuOpen && (
          <ContextMenu.Portal key="menu" forceMount>
            <ContextMenu.Content asChild forceMount>
              <motion.div
                initial={{ opacity: 0, y: -4 }}
                animate={{ opacity: 1, y: 0 }}
                exit={{ opacity: 0, y: -4 }}
                transition={{ type: "spring", stiffness: 500, damping: 45 }}
                className="z-50 w-56 overflow-hidden rounded-xl border border-border bg-surface shadow-2xl"
              >
                {/* The phone has no hover: a long press shows the episode's story above what can be done with it. */}
                {isMobile && summary && <p className="max-h-40 overflow-y-auto border-b border-border px-3.5 py-2.5 text-xs leading-relaxed text-text/75">{summary}</p>}
                {(downloading || paused || queued) ? (
                  <>
                    {!queued && (
                      <ContextMenu.Item
                        onSelect={() => (downloading ? hibiki.downloads.pause(sourceId, animeId, episode.id) : hibiki.downloads.resume(sourceId, animeId, episode.id))}
                        className="flex cursor-default items-center gap-2.5 px-3.5 py-2.5 text-sm text-text outline-hidden transition-colors data-highlighted:bg-text/6"
                      >
                        {downloading ? <Pause className="h-4 w-4 shrink-0 text-muted" strokeWidth={2} /> : <Play className="h-4 w-4 shrink-0 text-muted" strokeWidth={2} />}
                        {(downloading ? t("detail.episodeMenu.pauseDownload") : t("detail.episodeMenu.resumeDownload"))} · {downloadPercent}%
                      </ContextMenu.Item>
                    )}
                    <ContextMenu.Item
                      onSelect={() => hibiki.downloads.cancel(sourceId, animeId, episode.id)}
                      className="flex cursor-default items-center gap-2.5 px-3.5 py-2.5 text-sm text-rose-300 outline-hidden transition-colors data-highlighted:bg-text/6"
                    >
                      <X className="h-4 w-4 shrink-0" strokeWidth={2} />
                      {t("detail.episodeMenu.cancelDownload")}
                    </ContextMenu.Item>
                  </>
                ) : isDownloaded ? (
                  <ContextMenu.Item
                    onSelect={onRemoveDownload}
                    className="flex cursor-default items-center gap-2.5 px-3.5 py-2.5 text-sm text-rose-300 outline-hidden transition-colors data-highlighted:bg-text/6"
                  >
                    <Trash2 className="h-4 w-4 shrink-0" strokeWidth={2} />
                    {t("detail.episodeMenu.removeDownload")}
                  </ContextMenu.Item>
                ) : downloadMeta && !isMobile ? (
                  // Desktop: the qualities open beside the item and a click on one starts it, no dialog.
                  <ContextMenu.Sub>
                    <ContextMenu.SubTrigger className="flex cursor-default items-center gap-2.5 px-3.5 py-2.5 text-sm text-text outline-hidden transition-colors data-highlighted:bg-text/6 data-[state=open]:bg-text/6">
                      <Download className="h-4 w-4 shrink-0 text-muted" strokeWidth={2} />
                      <span className="flex-1">{t("detail.episodeMenu.download")}</span>
                      <ChevronRight className="h-4 w-4 shrink-0 text-muted" strokeWidth={2} />
                    </ContextMenu.SubTrigger>
                    <ContextMenu.Portal>
                      <ContextMenu.SubContent sideOffset={4} className="z-50 min-w-44 overflow-hidden rounded-xl border border-border bg-surface py-1 shadow-2xl">
                        <DownloadQualityItems sourceId={sourceId} animeId={animeId} groupId={groupId} episode={episode} {...downloadMeta} />
                      </ContextMenu.SubContent>
                    </ContextMenu.Portal>
                  </ContextMenu.Sub>
                ) : (
                  <ContextMenu.Item
                    onSelect={onDownload}
                    className="flex cursor-default items-center gap-2.5 px-3.5 py-2.5 text-sm text-text outline-hidden transition-colors data-highlighted:bg-text/6"
                  >
                    <Download className="h-4 w-4 shrink-0 text-muted" strokeWidth={2} />
                    {t("detail.episodeMenu.download")}
                  </ContextMenu.Item>
                )}
                <ContextMenu.Item
                  onSelect={() => toggleFavorite(favoriteKey)}
                  className="flex cursor-default items-center gap-2.5 px-3.5 py-2.5 text-sm text-text outline-hidden transition-colors data-highlighted:bg-text/6"
                >
                  <Heart className={cn("h-4 w-4 shrink-0", isFavorite ? "fill-rose-400 text-rose-400" : "text-muted")} strokeWidth={2} />
                  {isFavorite ? t("detail.episodeMenu.favoriteRemove") : t("detail.episodeMenu.favoriteAdd")}
                </ContextMenu.Item>
                {/* Marking is offered only while the episode isn't already marked, and clearing
                    only while there is something to clear - an item that does nothing is worse
                    than an item that isn't there. */}
                {!watched && (
                  <ContextMenu.Item
                    onSelect={onMarkWatched}
                    className="flex cursor-default items-center gap-2.5 px-3.5 py-2.5 text-sm text-text outline-hidden transition-colors data-highlighted:bg-text/6"
                  >
                    <Eye className="h-4 w-4 shrink-0 text-muted" strokeWidth={2} />
                    {t("detail.episodeMenu.markWatched")}
                  </ContextMenu.Item>
                )}
                {progress && (
                  <ContextMenu.Item
                    onSelect={onClearProgress}
                    className="flex cursor-default items-center gap-2.5 px-3.5 py-2.5 text-sm text-rose-300 outline-hidden transition-colors data-highlighted:bg-text/6"
                  >
                    <Eraser className="h-4 w-4 shrink-0" strokeWidth={2} />
                    {t("detail.episodeMenu.clearProgress")}
                  </ContextMenu.Item>
                )}
              </motion.div>
            </ContextMenu.Content>
          </ContextMenu.Portal>
        )}
      </AnimatePresence>
    </ContextMenu.Root>
  );
}

/** The qualities an episode can be saved in, as menu items; the one used last is marked. */
function DownloadQualityItems({ sourceId, animeId, groupId, episode, animeTitle, posterUrl }: {
  sourceId: string; animeId: string; groupId: string; episode: Episode; animeTitle: string; posterUrl: string | null;
}) {
  const { t } = useTranslation();
  const { linksQuery, variants, preferred, unsupported } = useDownloadOptions({ sourceId, animeId, groupId, probe: episode });
  const sizes = useVariantSizes(variants);
  const item = "flex cursor-default items-center gap-2.5 px-3.5 py-2 text-sm outline-hidden transition-colors data-highlighted:bg-text/6";
  const start = (variant: DownloadVariant | null, target: Element) =>
    startDownloads({ sourceId, animeId, groupId, animeTitle, posterUrl, episodes: [episode], variant, from: target.getBoundingClientRect(), t });
  if (linksQuery.isLoading) return <p className="flex items-center gap-2 px-3.5 py-2 text-sm text-muted"><Loader2 className="h-4 w-4 animate-spin" strokeWidth={2} />{t("detail.downloadDialog.loadingQualities")}</p>;
  if (linksQuery.isError) return <p className="max-w-60 px-3.5 py-2 text-sm text-rose-300">{t("detail.downloadDialog.qualityFailed")}</p>;
  if (unsupported) return <p className="max-w-60 px-3.5 py-2 text-sm text-rose-300">{t("detail.episodeMenu.downloadUnsupported")}</p>;
  if (variants.length === 0) return (
    <ContextMenu.Item onSelect={(e) => start(null, e.currentTarget as Element)} className={cn(item, "text-text")}>{t("detail.episodeMenu.download")}</ContextMenu.Item>
  );
  return <>
    <p className="px-3.5 pb-1 pt-1.5 text-xs font-medium text-muted">{t("detail.downloadDialog.quality")}</p>
    {variants.map((variant, index) => (
      <ContextMenu.Item key={variant.id} onSelect={(e) => start(variant, e.currentTarget as Element)} className={cn(item, "font-semibold text-text")}>
        <span className="flex-1 tabular-nums">{variant.label}</span>
        {variant.badge && <span className="text-[11px] font-medium text-muted">{variant.badge}</span>}
        {sizes[index] && <span className="whitespace-nowrap text-[11px] font-medium tabular-nums text-muted">{sizes[index]}</span>}
        <Check className={cn("h-4 w-4 shrink-0", variant.id === preferred?.id ? "text-text" : "invisible")} strokeWidth={2.5} />
      </ContextMenu.Item>
    ))}
  </>;
}

/** The episode's story beside its row, on hover; the row as it is when there is none. */
function SummaryTooltip({ summary, children }: { summary: string | null; children: React.ReactElement }) {
  if (!summary) return children;
  return (
    <Tooltip.Provider delayDuration={450} skipDelayDuration={150}>
      <Tooltip.Root>
        <Tooltip.Trigger asChild>{children}</Tooltip.Trigger>
        <Tooltip.Portal>
          <Tooltip.Content side="top" align="start" sideOffset={6} collisionPadding={12} className="z-50 max-w-sm rounded-xl border border-border bg-app-popover px-3.5 py-2.5 text-xs leading-relaxed text-text/85 shadow-2xl">
            <span className="line-clamp-8">{summary}</span>
          </Tooltip.Content>
        </Tooltip.Portal>
      </Tooltip.Root>
    </Tooltip.Provider>
  );
}
