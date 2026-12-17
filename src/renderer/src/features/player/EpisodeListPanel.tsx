// The in-player episode picker (panel + loading skeleton).
import { memo, useLayoutEffect, useRef } from "react";
import { useEpisodeWindow } from "@/lib/useEpisodeWindow";
import { Check } from "lucide-react";
import type { Episode } from "@shared/types";
import { cn } from "@/lib/cn";

// The episode picker's own panel - a plain scrollable list rather than the settings menu's
// drill-down, since there's only ever this one page of it. Numbered rows (not just titles) so a
// title-less episode ("Episode 7" everywhere) is still distinguishable at a glance.
export const EpisodeListPanel = memo(function EpisodeListPanel({ episodes, currentEpisodeId, onSelect, title, t }: {
  episodes: Episode[];
  currentEpisodeId: string | undefined;
  onSelect: (episodeId: string) => void;
  title: string;
  t: (key: string, options?: Record<string, unknown>) => string;
}) {
  const range = useEpisodeWindow(episodes.length, "player", episodes.findIndex(ep => ep.id === currentEpisodeId));
  const listRef = useRef<HTMLDivElement>(null);
  // Opens already scrolled to wherever you actually are, not the top of a list that can run into
  // the hundreds - this mounts fresh every time the panel opens (see episodeListOpen below), so
  // there's no stale scroll position to worry about carrying over from a previous open.
  // useLayoutEffect, not useEffect, so this happens before the panel's first paint instead of as a
  // visible jump right after it.
  // Only the list's own vertical scroller moves: scrollIntoView would also scroll every ancestor,
  // and on the phone the panel mounts still slid off to the right, so it scrolled the whole
  // (overflow-hidden) player sideways for a moment - the jerk when the episode list opened.
  useLayoutEffect(() => {
    if (range.enabled) return;
    const item = listRef.current?.querySelector<HTMLElement>('[data-selected="true"]');
    let box = item?.parentElement ?? null;
    // The first box that actually scrolls: on the phone the list has no height cap of its own and
    // the whole side panel scrolls instead.
    while (box && !(/(auto|scroll)/.test(getComputedStyle(box).overflowY) && box.scrollHeight > box.clientHeight)) box = box.parentElement;
    if (!item || !box) return;
    const offset = item.getBoundingClientRect().top - box.getBoundingClientRect().top;
    box.scrollTop += offset - (box.clientHeight - item.offsetHeight) / 2;
  }, []);
  return <div className="w-72 p-1.5 mobile:w-full mobile:p-2">
    <div className="px-2.5 py-1.5 text-sm font-semibold text-white mobile:py-2.5 mobile:text-base">{title}</div>
    <div ref={listRef} className="max-h-72 overflow-y-auto mobile:max-h-none">
      <div ref={range.ref} style={range.style}>
        {episodes.slice(range.start, range.end).map((episode) => {
          const selected = episode.id === currentEpisodeId;
          return (
            <button
              key={episode.id}
              data-selected={selected}
              onClick={() => onSelect(episode.id)}
              className={cn(
                "flex w-full items-center justify-between gap-2 rounded-lg px-2.5 py-2 text-left text-sm mobile:py-3 mobile:text-[15px] transition-colors",
                selected ? "text-white" : "text-zinc-200 hover:bg-white/[.06]",
              )}
            >
              <span className="truncate">{episode.title || t("detail.episodeFallback", { number: episode.number })}</span>
              {selected && <Check className="h-4 w-4 shrink-0 text-accent-text" strokeWidth={2.5} />}
            </button>
          );
        })}
      </div>
    </div>
  </div>;
});

export function EpisodeListSkeleton({ title }: { title: string }) {
  return <div className="w-72 p-1.5 mobile:w-full mobile:p-2">
    <div className="px-2.5 py-1.5 text-sm font-semibold text-white">{title}</div>
    <div className="space-y-1.5 p-1">
      {Array.from({ length: 7 }, (_, index) => <div key={index} className="h-8 animate-shimmer rounded-lg" />)}
    </div>
  </div>;
}
