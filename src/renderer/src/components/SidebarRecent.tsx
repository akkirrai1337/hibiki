import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { Link } from "@tanstack/react-router";
import { useTranslation } from "react-i18next";
import { Info, Play } from "lucide-react";
import { animeTitle } from "@/components/AnimeCard";
import { PosterImage } from "@/components/PosterImage";
import { useContinueWatching, type ContinueWatchingSlot } from "@/lib/continueWatching";

// How many of the last watched titles the rail shows under its icons.
const RECENT_COUNT = 4;

/**
 * The last watched titles as small posters under the rail's icons, each with its progress. Hovering
 * one opens a card beside the rail: the episode, the time left and two ways in (resume in the player,
 * or the title's page, which its name leads to as well). Same data as the home page's "continue watching" row (useContinueWatching).
 *
 * The posters scroll: the rail is clipped to the window height (see Sidebar), and a scrolling
 * column keeps every recent reachable, where hiding the ones that no longer fit did not.
 */
export function SidebarRecent() {
  const { slots } = useContinueWatching();
  const visible = slots.filter((slot) => slot.anime).slice(0, RECENT_COUNT);
  // One card for the whole rail: with a card per poster, moving from one poster to the next left the
  // first card up for its close delay, and the two stacked.
  const [open, setOpen] = useState<{ key: string; top: number; left: number } | null>(null);
  const closeTimer = useRef<number | null>(null);
  const cancelClose = () => {
    if (closeTimer.current !== null) window.clearTimeout(closeTimer.current);
    closeTimer.current = null;
  };
  // Crossing the gap between the poster and the card leaves the poster before it enters the
  // card, so the close is delayed just long enough for that trip.
  const scheduleClose = () => {
    cancelClose();
    closeTimer.current = window.setTimeout(() => setOpen(null), 180);
  };
  useEffect(() => cancelClose, []);
  // A card pinned to coordinates would hang beside the wrong poster once the list scrolls under
  // the pointer: close it instead (capture, so the rail's own scroller counts too).
  useEffect(() => {
    if (!open) return;
    const close = () => setOpen(null);
    window.addEventListener("scroll", close, true);
    return () => window.removeEventListener("scroll", close, true);
  }, [open]);
  if (visible.length === 0) return null;
  return (
    <div className="no-scrollbar mt-3 flex min-h-0 flex-1 flex-col items-center gap-2.5 overflow-y-auto border-y border-border py-4">
      {visible.map((slot) => {
        const key = `${slot.progress.sourceId}:${slot.progress.titleId}`;
        return (
          <RecentPoster
            key={key}
            slot={slot}
            anchor={open?.key === key ? open : null}
            onOpen={(element) => {
              cancelClose();
              const rect = element.getBoundingClientRect();
              // Clear of the rail (72px, the poster centred in it): closer, the card cut across its edge line.
              setOpen({ key, top: rect.top + rect.height / 2, left: rect.right + 23 });
            }}
            onCancelClose={cancelClose}
            onScheduleClose={scheduleClose}
            onClose={() => setOpen(null)}
          />
        );
      })}
    </div>
  );
}

interface RecentPosterProps {
  slot: ContinueWatchingSlot;
  anchor: { top: number; left: number } | null;
  onOpen: (element: HTMLElement) => void;
  onCancelClose: () => void;
  onScheduleClose: () => void;
  onClose: () => void;
}

function RecentPoster({ slot, anchor, onOpen, onCancelClose: cancelClose, onScheduleClose: scheduleClose, onClose }: RecentPosterProps) {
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
  // Centred on the poster, inside the window, and on whole screen pixels: a -50% translate put a card
  // of odd height half a pixel off, which smeared its outline.
  const cardRef = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const card = cardRef.current;
    if (!card || !anchor) return;
    const snap = (value: number) => Math.round(value * window.devicePixelRatio) / window.devicePixelRatio;
    const height = card.offsetHeight;
    card.style.left = `${snap(anchor.left)}px`;
    card.style.top = `${snap(Math.max(8, Math.min(anchor.top - height / 2, window.innerHeight - height - 8)))}px`;
  }, [anchor]);
  return (
    <>
      <Link
        {...(resume as any)}
        aria-label={title}
        onMouseEnter={(event) => onOpen(event.currentTarget)}
        onMouseLeave={scheduleClose}
        className="app-no-drag relative block h-[58px] w-[42px] shrink-0 overflow-hidden rounded-lg bg-text/6 group"
      >
        {anime.posterUrl && <PosterImage src={anime.posterUrl} alt="" className="h-full w-full object-cover" />}
        <span className="absolute inset-x-1 bottom-1 h-[3px] overflow-hidden rounded-full bg-black/55">
          <span className="block h-full bg-accent" style={{ width: `${percent}%` }} />
        </span>
        {/* The outline lies over the picture and inside its box: around a scaled box it came out uneven. */}
        <span aria-hidden="true" className="absolute inset-0 rounded-[inherit] ring-1 ring-inset ring-white/10 transition-shadow duration-200 group-hover:ring-2 group-hover:ring-accent" />
      </Link>
      {anchor && createPortal(
        <div
          ref={cardRef}
          onMouseEnter={cancelClose}
          onMouseLeave={scheduleClose}
          className="fixed z-40 w-72 overflow-hidden rounded-2xl bg-app-popover shadow-[0_24px_60px_rgba(0,0,0,.55)] backdrop-blur-xl"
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
            <Link to="/anime/$sourceId/$animeId" params={{ sourceId, animeId: titleId }} onClick={() => onClose()} className="app-no-drag line-clamp-2 text-[15px] font-semibold leading-[21px] text-text decoration-text/40 underline-offset-[3px] hover:underline">{title}</Link>
            {meta && <p className="mt-1 text-xs text-muted">{meta}</p>}
            <div className="mt-3 h-1 overflow-hidden rounded-full bg-text/10"><div className="h-full rounded-full bg-accent" style={{ width: `${percent}%` }} /></div>
            <div className="mt-4 grid grid-cols-2 gap-2">
              <Link {...(resume as any)} onClick={() => onClose()} className="app-no-drag inline-flex h-9 items-center justify-center gap-1.5 whitespace-nowrap rounded-full bg-text px-2 text-xs font-bold text-bg transition-opacity hover:opacity-90">
                <Play className="h-3.5 w-3.5 shrink-0 fill-current" strokeWidth={0} />
                {t("nav.continue")}
              </Link>
              <Link to="/anime/$sourceId/$animeId" params={{ sourceId, animeId: titleId }} onClick={() => onClose()} className="app-no-drag inline-flex h-9 items-center justify-center gap-1.5 whitespace-nowrap rounded-full border border-text/15 bg-text/[.07] px-2 text-xs font-semibold text-text/85 transition-colors hover:bg-text/[.14] hover:text-text">
                <Info className="h-3.5 w-3.5 shrink-0" strokeWidth={2.25} />
                {t("catalog.openTitle")}
              </Link>
            </div>
          </div>
          {/* Over the picture too, so the outline is one line all the way round. */}
          <span aria-hidden="true" className="pointer-events-none absolute inset-0 rounded-[inherit] ring-1 ring-inset ring-text/12" />
        </div>,
        document.body,
      )}
    </>
  );
}
