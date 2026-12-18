// The in-player episode picker (panel + loading skeleton).
import type { TFunction } from "i18next";
import { memo, useLayoutEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { useEpisodeWindow } from "@/lib/useEpisodeWindow";
import { Check } from "lucide-react";
import type { Episode, WatchProgress } from "@shared/types";
import { cn } from "@/lib/cn";
import { formatDate } from "@/lib/dateFormat";
import { GENERIC_EPISODE_TITLE } from "@/features/title/episodes/EpisodeChip";

// The episode picker's own panel - a plain scrollable list rather than the settings menu's
// drill-down, since there's only ever this one page of it. Each row: "N. Title", or "Episode N"
// without a title of its own, and a line of what is known about it - where you are in it, when
// it came out, filler. Watched ones step back, a started one shows how far, the one playing is
// lit. Rows are all one height: the list is windowed (useEpisodeWindow) by one measured row.
export const EpisodeListPanel = memo(function EpisodeListPanel({ episodes, currentEpisodeId, onSelect, title, progress, t }: {
  episodes: Episode[];
  currentEpisodeId: string | undefined;
  onSelect: (episodeId: string) => void;
  title: string;
  /** Saved progress by episode id; empty while it loads. */
  progress: ReadonlyMap<string, WatchProgress>;
  t: TFunction;
}) {
  const range = useEpisodeWindow(episodes.length, "player", episodes.findIndex(ep => ep.id === currentEpisodeId));
  const listRef = useRef<HTMLDivElement>(null);
  // A picture column only when the source gives pictures at all; then every row keeps the slot.
  const withPreviews = episodes.some((episode) => episode.previewUrl);
  // Nothing known about any episode but its name: one line a row, its status at the end of it.
  const compact = !withPreviews && !episodes.some((episode) => episode.airedAt || episode.filler);
  // Opens already scrolled to wherever you actually are, not the top of a list that can run into
  // the hundreds - this mounts fresh every time the panel opens, so there's no stale scroll
  // position to carry over. useLayoutEffect, so it happens before the first paint, not as a jump.
  // Only the list's own vertical scroller moves: scrollIntoView would also scroll every ancestor,
  // the (overflow-hidden) player included.
  useLayoutEffect(() => {
    if (range.enabled) return;
    const item = listRef.current?.querySelector<HTMLElement>('[data-selected="true"]');
    let box = item?.parentElement ?? null;
    // The first box that actually scrolls: on the phone the list has no height cap of its own and
    // the whole window scrolls instead.
    while (box && !(/(auto|scroll)/.test(getComputedStyle(box).overflowY) && box.scrollHeight > box.clientHeight)) box = box.parentElement;
    if (!item || !box) return;
    const offset = item.getBoundingClientRect().top - box.getBoundingClientRect().top;
    box.scrollTop += offset - (box.clientHeight - item.offsetHeight) / 2;
  }, []);
  return <div className="w-80 p-1.5 mobile:w-full mobile:p-2">
    <div className="flex items-baseline gap-2 px-3.5 py-1.5 mobile:py-2.5">
      <span className="text-sm font-semibold text-white mobile:text-base">{title}</span>
      <span className="text-xs font-medium tabular-nums text-white/40 mobile:text-sm">{episodes.length}</span>
    </div>
    <div ref={listRef} className="max-h-96 overflow-y-auto mobile:max-h-none">
      <div ref={range.ref} style={range.style}>
        {episodes.slice(range.start, range.end).map((episode) => (
          <EpisodeRow
            key={episode.id}
            episode={episode}
            current={episode.id === currentEpisodeId}
            progress={progress.get(episode.id)}
            withPreview={withPreviews}
            compact={compact}
            onSelect={onSelect}
            t={t}
          />
        ))}
      </div>
    </div>
  </div>;
});

function EpisodeRow({ episode, current, progress, withPreview, compact, onSelect, t }: {
  episode: Episode;
  current: boolean;
  progress: WatchProgress | undefined;
  withPreview: boolean;
  compact: boolean;
  onSelect: (episodeId: string) => void;
  t: TFunction;
}) {
  const { i18n } = useTranslation();
  const [previewFailed, setPreviewFailed] = useState(false);
  const watched = !current && (progress?.watched ?? false);
  const percent = !progress?.watched && progress && progress.durationMs > 0 ? Math.min(100, (progress.positionMs / progress.durationMs) * 100) : 0;
  const name = episode.title && !GENERIC_EPISODE_TITLE.test(episode.title.trim()) ? `${episode.number}. ${episode.title}` : t("detail.episodeFallback", { number: episode.number });
  const aired = episode.airedAt ? formatDate(episode.airedAt, i18n.language, { day: "numeric", month: "short", year: "numeric" }) : null;
  const status = current ? t("watch.player.nowPlaying")
    : watched ? t("detail.episodeStatus.watched")
    : percent >= 1 ? t("detail.episodeStatus.progress", { percent: Math.round(percent) })
    : null;
  const preview = episode.previewUrl && !previewFailed ? episode.previewUrl : null;
  return (
    <button
      data-selected={current}
      onClick={() => onSelect(episode.id)}
      className={cn(
        "relative flex w-full items-center gap-3 rounded-xl px-3.5 text-left transition-colors",
        compact ? "h-11 mobile:h-12" : "h-14 mobile:h-16",
        current ? "bg-white/9" : "hover:bg-white/6 active:bg-white/8",
      )}
    >
      {current && <span aria-hidden="true" className="absolute inset-y-3 left-0 w-[3px] rounded-full bg-accent" />}
      {withPreview && (
        <span className="relative h-11 w-[4.75rem] shrink-0 overflow-hidden rounded-md bg-white/6 mobile:h-12 mobile:w-[5.25rem]">
          {preview && <img src={preview} alt="" loading="lazy" onError={() => setPreviewFailed(true)} className={cn("h-full w-full object-cover", watched && "opacity-45")} />}
          {percent >= 1 && <span className="absolute inset-x-0 bottom-0 h-[3px] bg-black/50"><span className="block h-full bg-accent" style={{ width: `${percent}%` }} /></span>}
        </span>
      )}
      <span className={cn("flex min-w-0 flex-1", compact ? "items-center justify-between gap-3" : "flex-col gap-0.5")}>
        <span className={cn("truncate text-sm font-medium mobile:text-[15px]", current ? "text-white" : watched ? "text-white/45" : "text-zinc-100")}>{name}</span>
        <span className={cn("flex min-w-0 items-center gap-1.5 text-xs text-white/45 mobile:text-[13px]", compact && "shrink-0")}>
          {watched && <Check className="h-3.5 w-3.5 shrink-0" strokeWidth={2.5} />}
          {status && <span className={cn("shrink-0", current && "font-semibold text-accent-text")}>{status}</span>}
          {/* Started and not finished: how far, beside the status when there is no picture to carry it. */}
          {!withPreview && percent >= 1 && (
            <span className="h-[3px] w-12 shrink-0 overflow-hidden rounded-full bg-white/12">
              <span className="block h-full rounded-full bg-accent" style={{ width: `${percent}%` }} />
            </span>
          )}
          {status && aired && <span aria-hidden="true">·</span>}
          {aired && <span className="truncate">{aired}</span>}
          {episode.filler && <span className="shrink-0 rounded px-1.5 py-px text-[11px] font-semibold text-amber-300/90 ring-1 ring-inset ring-amber-300/30">{t("detail.filler")}</span>}
        </span>
      </span>
    </button>
  );
}

export function EpisodeListSkeleton({ title }: { title: string }) {
  return <div className="w-80 p-1.5 mobile:w-full mobile:p-2">
    <div className="px-3.5 py-1.5 text-sm font-semibold text-white mobile:py-2.5 mobile:text-base">{title}</div>
    <div className="space-y-1.5 p-1">
      {Array.from({ length: 7 }, (_, index) => <div key={index} className="h-12 animate-shimmer rounded-xl" />)}
    </div>
  </div>;
}
