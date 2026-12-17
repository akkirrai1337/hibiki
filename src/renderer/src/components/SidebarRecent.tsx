import { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { Link } from "@tanstack/react-router";
import { useTranslation } from "react-i18next";
import { Play } from "lucide-react";
import { animeTitle } from "@/components/AnimeCard";
import { PosterImage } from "@/components/PosterImage";
import { useContinueWatching, type ContinueWatchingSlot } from "@/lib/continueWatching";

// How many of the last watched titles the rail shows under its icons.
const RECENT_COUNT = 4;

/**
 * The last watched titles as small posters under the rail's icons, each with its progress. Hovering
 * one opens a card beside the rail: the episode, the time left and two ways in (resume in the player,
 * or the title's page). Same data as the home page's "continue watching" row (useContinueWatching).
 *
 * The posters scroll: the rail is clipped to the window height (see Sidebar), and a scrolling
 * column keeps every recent reachable, where hiding the ones that no longer fit did not.
 */
export function SidebarRecent() {
  const { slots } = useContinueWatching();
  const visible = slots.filter((slot) => slot.anime).slice(0, RECENT_COUNT);
  if (visible.length === 0) return null;
  return (
    <div className="no-scrollbar mt-3 flex min-h-0 flex-1 flex-col items-center gap-2.5 overflow-y-auto border-y border-border py-4">
      {visible.map((slot) => <RecentPoster key={`${slot.progress.sourceId}:${slot.progress.titleId}`} slot={slot} />)}
    </div>
  );
}

function RecentPoster({ slot }: { slot: ContinueWatchingSlot }) {
  const { t } = useTranslation();
  const anime = slot.anime!;
  const { progress } = slot;
  const { sourceId, titleId, episodeId, groupId } = progress;
  const title = animeTitle(anime);
  const percent = progress.durationMs ? Math.min(100, Math.max(0, (progress.positionMs / progress.durationMs) * 100)) : 0;
  const remainingMs = Number.isFinite(progress.durationMs) && progress.durationMs > 0
    ? Math.max(0, progress.durationMs - Math.max(0, progress.positionMs)) : null;
  const remainingLabel = remainingMs === null ? null : remainingMs === 0
    ? t("detail.playbackFinished")
    : remainingMs < 60000 ? t("detail.remainingUnderMinute")
    : t("detail.remainingMinutes", { minutes: Math.ceil(remainingMs / 60000) });
  const isMovie = anime.type?.toLowerCase() === "movie";
  const meta = [!isMovie && t("detail.episodeFallback", { number: progress.episodeNumber }), remainingLabel].filter(Boolean).join(" · ");
  // Same rule as the home row's frame card: straight into the player once the group is known.
  const resume = groupId
    ? { to: "/watch/$sourceId/$animeId/$groupId/$episodeId" as const, params: { sourceId, animeId: titleId, groupId, episodeId } }
    : { to: "/anime/$sourceId/$animeId" as const, params: { sourceId, animeId: titleId } };

  // The hover card is portaled to the body and pinned by coordinates: the posters sit in a scroll
  // container (see SidebarRecent), which would clip a card opening beside the 72px rail.
  const [anchor, setAnchor] = useState<{ top: number; left: number } | null>(null);
  const closeTimer = useRef<number | null>(null);
  const cancelClose = () => {
    if (closeTimer.current !== null) window.clearTimeout(closeTimer.current);
    closeTimer.current = null;
  };
  const openAt = (element: HTMLElement) => {
    cancelClose();
    const rect = element.getBoundingClientRect();
    setAnchor({ top: rect.top + rect.height / 2, left: rect.right + 12 });
  };
  // Crossing the gap between the poster and the card leaves the poster before it enters the
  // card, so the close is delayed just long enough for that trip.
  const scheduleClose = () => {
    cancelClose();
    closeTimer.current = window.setTimeout(() => setAnchor(null), 180);
  };
  useEffect(() => cancelClose, []);
  // A card pinned to coordinates would hang beside the wrong poster once the list scrolls under
  // the pointer: close it instead (capture, so the rail's own scroller counts too).
  useEffect(() => {
    if (!anchor) return;
    const close = () => setAnchor(null);
    window.addEventListener("scroll", close, true);
    return () => window.removeEventListener("scroll", close, true);
  }, [anchor]);

  return (
    <>
      <Link
        {...(resume as any)}
        aria-label={title}
        onMouseEnter={(event) => openAt(event.currentTarget)}
        onMouseLeave={scheduleClose}
        className="app-no-drag relative block h-[58px] w-[42px] shrink-0 overflow-hidden rounded-lg bg-text/6 ring-1 ring-white/10 transition-[transform,box-shadow] duration-200 hover:scale-105 hover:ring-2 hover:ring-accent"
      >
        {anime.posterUrl && <PosterImage src={anime.posterUrl} alt="" className="h-full w-full object-cover" />}
        <span className="absolute inset-x-1 bottom-1 h-[3px] overflow-hidden rounded-full bg-black/55">
          <span className="block h-full bg-accent" style={{ width: `${percent}%` }} />
        </span>
      </Link>
      {anchor && createPortal(
        <div
          onMouseEnter={cancelClose}
          onMouseLeave={scheduleClose}
          style={{ top: anchor.top, left: anchor.left }}
          className="fixed z-40 w-72 -translate-y-1/2 overflow-hidden rounded-2xl border border-white/10 bg-app-popover shadow-[0_24px_60px_rgba(0,0,0,.55)] backdrop-blur-xl"
        >
          {/* The frame the episode was left on, as the home page's row shows it; the poster only when
              no frame was captured. */}
          {progress.thumbnailDataUrl ? (
            <div className="relative aspect-video overflow-hidden">
              <img src={progress.thumbnailDataUrl} alt="" className="h-full w-full object-cover" />
              <div className="absolute inset-x-0 bottom-0 h-1/3 bg-linear-to-t from-[rgb(var(--color-surface))] to-transparent" />
            </div>
          ) : (
            <div className="relative h-28 overflow-hidden">
              {anime.posterUrl && <PosterImage src={anime.posterUrl} alt="" className="h-full w-full scale-110 object-cover object-[center_30%] blur-[1px]" />}
              <div className="absolute inset-0 bg-linear-to-t from-[rgb(var(--color-surface))] to-transparent" />
            </div>
          )}
          <div className="px-4 pb-4">
            <p className="line-clamp-2 text-[15px] font-semibold leading-snug text-text">{title}</p>
            {meta && <p className="mt-1 text-xs text-muted">{meta}</p>}
            <div className="mt-3 h-1 overflow-hidden rounded-full bg-text/10"><div className="h-full rounded-full bg-accent" style={{ width: `${percent}%` }} /></div>
            <div className="mt-3.5 flex gap-2">
              <Link {...(resume as any)} className="app-no-drag inline-flex items-center gap-1.5 rounded-lg bg-text px-3.5 py-2 text-xs font-bold text-bg transition-transform hover:scale-[1.03]">
                <Play className="h-3.5 w-3.5 fill-current" strokeWidth={0} />
                {t("nav.continue")}
              </Link>
              <Link to="/anime/$sourceId/$animeId" params={{ sourceId, animeId: titleId }} className="app-no-drag inline-flex items-center rounded-lg bg-text/10 px-3.5 py-2 text-xs font-semibold text-text transition-colors hover:bg-text/15">
                {t("catalog.openTitle")}
              </Link>
            </div>
          </div>
        </div>,
        document.body,
      )}
    </>
  );
}
