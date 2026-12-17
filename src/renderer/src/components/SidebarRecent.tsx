import { Link } from "@tanstack/react-router";
import { useTranslation } from "react-i18next";
import { Play } from "lucide-react";
import { animeTitle } from "@/components/AnimeCard";
import { PosterImage } from "@/components/PosterImage";
import { useContinueWatching, type ContinueWatchingSlot } from "@/lib/continueWatching";

// How many of the last watched titles the rail shows under its icons.
const RECENT_COUNT = 4;

// The rail clips its column instead of scrolling (see Sidebar), so everything in it has to fit
// above the bottom buttons (settings, profile) - and the recent posters are the only part that
// can give way. Each extra poster appears only once the window is tall enough to hold it AND the
// buttons: the title bar is 40px, the nav 284px, the bottom buttons 104px, the rail's own padding
// 32px and this block's margin/border/padding 29px, so one poster needs ~550px of window height,
// two ~620px, three ~690px, four ~760px.
const RECENT_POSTER_CLASSES = [
  "",
  "hidden [@media(min-height:620px)]:block",
  "hidden [@media(min-height:690px)]:block",
  "hidden [@media(min-height:760px)]:block",
];

/**
 * The last watched titles as small posters under the rail's icons, each with its progress. Hovering
 * one opens a card beside the rail: the episode, the time left and two ways in (resume in the player,
 * or the title's page). Same data as the home page's "continue watching" row (useContinueWatching).
 */
export function SidebarRecent() {
  const { slots } = useContinueWatching();
  const visible = slots.filter((slot) => slot.anime).slice(0, RECENT_COUNT);
  if (visible.length === 0) return null;
  return (
    <div className="mt-3 hidden flex-col items-center gap-2.5 border-t border-border pt-4 [@media(min-height:550px)]:flex">
      {visible.map((slot, index) => (
        <div key={`${slot.progress.sourceId}:${slot.progress.titleId}`} className={RECENT_POSTER_CLASSES[index]}>
          <RecentPoster slot={slot} />
        </div>
      ))}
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

  return (
    <div className="group/recent relative">
      <Link
        {...(resume as any)}
        aria-label={title}
        className="app-no-drag relative block h-[58px] w-[42px] overflow-hidden rounded-lg bg-text/6 ring-1 ring-white/10 transition-[transform,box-shadow] duration-200 hover:scale-105 hover:ring-2 hover:ring-accent"
      >
        {anime.posterUrl && <PosterImage src={anime.posterUrl} alt="" className="h-full w-full object-cover" />}
        <span className="absolute inset-x-1 bottom-1 h-[3px] overflow-hidden rounded-full bg-black/55">
          <span className="block h-full bg-accent" style={{ width: `${percent}%` }} />
        </span>
      </Link>
      <div className="invisible absolute left-full top-1/2 z-40 ml-3 w-72 -translate-x-1 -translate-y-1/2 overflow-hidden rounded-2xl border border-white/10 bg-app-popover opacity-0 shadow-[0_24px_60px_rgba(0,0,0,.55)] backdrop-blur-xl transition-[opacity,transform,visibility] duration-150 group-hover/recent:visible group-hover/recent:translate-x-0 group-hover/recent:opacity-100">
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
      </div>
    </div>
  );
}
