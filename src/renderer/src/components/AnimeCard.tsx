import { useHoverPreview } from "@/lib/useHoverPreview";
import { memo, useState } from "react";
import { PosterFallback } from "@/components/PosterFallback";
import { useNearViewport } from "@/lib/useNearViewport";
import { SmoothImage } from "@/components/SmoothImage";
import { posterSrcSet } from "@/components/PosterImage";
import { Link } from "@tanstack/react-router";
import { useTranslation } from "react-i18next";
import { Radio, Star, Trash2 } from "lucide-react";
import { cn } from "@/lib/cn";
import { isMobile } from "@/lib/mobile";
import { prettifyTypeLabel } from "@/lib/searchFilters";
import { posterColumnsForSize, useUiStore } from "@/stores/uiStore";
import type { AnimeTitle } from "@shared/types";

export function animeTitle(anime: AnimeTitle) { return anime.russianName || anime.englishName || anime.originalName || anime.id; }

// Same pick Android makes for a compact rating label (LocalProfileSnapshot.kt: `ratings.firstOrNull()`)
// - a source orders its own ratings list with its native rating first (see e.g. yummy-anime.js's
// toRatings()), ahead of cross-referenced ones (MAL, Shikimori, ...), rather than us trying to pick
// "the best" source ourselves.
function formatRating(value: number): string {
  return Number.isInteger(value) ? String(value) : value.toFixed(2);
}

/**
 * The one poster-grid rhythm used everywhere. Three columns on the phone; on the desktop the
 * shared column count from Settings > Desktop. `detailed`: the phone's two wider columns for browsing
 * (catalog, search), whose cards say more there.
 */
export function PosterGrid({ children, detailed }: { children: React.ReactNode; detailed?: boolean }) {
  const columns = posterColumnsForSize(useUiStore((s) => s.posterSize));
  return <div
    className={cn("grid gap-x-4 gap-y-6 mobile:gap-x-3", detailed ? "mobile:grid-cols-2 mobile:gap-y-6" : "mobile:grid-cols-3 mobile:gap-y-5")}
    style={isMobile ? undefined : { gridTemplateColumns: `repeat(${columns}, minmax(0, 1fr))` }}
  >{children}</div>;
}

/**
 * Phone only: posters in one row that scrolls sideways, running to the screen edges (the parent's
 * px-4 is undone and given back as scroll padding) with the next card peeking in.
 */
// Free scrolling with the system's own fling, no snapping: mandatory snap pulled every fling back to
// a card edge once it slowed, which read as the row jerking to a stop. overscroll-x-contain keeps a
// sideways swipe at the row's end from turning into the system's back gesture.
export function PosterRow({ children }: { children: React.ReactNode }) {
  return <div className="no-scrollbar -mx-4 flex gap-3 overflow-x-auto overscroll-x-contain px-4 *:w-[30vw] *:max-w-[150px] *:shrink-0">{children}</div>;
}

export function PosterGridSkeleton({ count = 12, detailed }: { count?: number; detailed?: boolean }) {
  return <PosterGrid detailed={detailed}>{Array.from({ length: count }).map((_, index) => <SkeletonCard key={index} detailed={detailed} />)}</PosterGrid>;
}

/** The phone's sideways row, loading: the same card slots the row will hold. */
export function PosterRowSkeleton({ count = 4 }: { count?: number }) {
  return <PosterRow>{Array.from({ length: count }).map((_, index) => <SkeletonCard key={index} />)}</PosterRow>;
}

// Matches AnimeCard's own poster/title/meta proportions so a grid mixing loaded cards and
// still-loading slots doesn't visibly hitch when a skeleton flips over to the real thing.
export function SkeletonCard({ detailed }: { detailed?: boolean }) {
  return <div>
    <div className="skeleton aspect-2/3 rounded-xl" />
    <div className="skeleton mt-2.5 h-3.5 w-4/5 rounded-sm" />
    <div className="skeleton mt-1.5 h-3 w-2/5 rounded-sm" />
    {detailed && isMobile && <div className="skeleton mt-1.5 h-3 w-3/5 rounded-sm" />}
  </div>;
}

// Which source a title came from - only worth showing where a list can mix titles from several
// installed sources at once (continue watching, library), same as the Android app's
// AnimeSourceBadge; a single-source grid (catalog, search, popular-on-this-source) doesn't need it.
export interface AnimeCardSource {
  name: string;
  iconUrl?: string | null;
  // The extension this title came from is no longer installed (see knownSourcesStore) - the badge
  // still shows its remembered name/icon (same as Android's AnimeSourceBadge), but flags it with
  // error-tinted styling and a trailing delete icon, and stays visible instead of only on hover so
  // it isn't missed on a card the source can no longer resolve fresh data for.
  missing?: boolean;
}

// Its own component rather than markup inlined in AnimeCard: the continue-watching row's frame
// cards (ContinueWatchingRow) aren't AnimeCards at all - they show a captured video frame - but
// need the exact same badge, in the same corner, revealed by the same hover.
//
// Positioned absolutely against whatever it's dropped into, and keyed off that container's own
// `group` hover - so the parent has to be `relative` and carry `group`.
export function SourceBadge({ source }: { source?: AnimeCardSource }) {
  if (!source) return null;
  return (
    <div
      className={cn(
        "pointer-events-none absolute left-2 top-2 z-10 flex max-w-[calc(100%-16px)] items-center gap-1.5 rounded-full py-1 pl-1 pr-2.5 shadow-xs backdrop-blur-xs transition-opacity duration-200",
        source.missing ? "bg-rose-500/20 opacity-100" : "bg-black/70 opacity-0 group-hover:opacity-100",
      )}
    >
      <span className={cn("flex h-4 w-4 shrink-0 items-center justify-center overflow-hidden rounded-full", source.missing ? "bg-rose-500/20" : "bg-white/15")}>
        {source.iconUrl ? <img src={source.iconUrl} alt="" className="h-full w-full object-cover" /> : <Radio className={cn("h-2.5 w-2.5", source.missing ? "text-rose-200" : "text-zinc-300")} strokeWidth={2} />}
      </span>
      <span className={cn("truncate text-[11px] font-medium", source.missing ? "text-rose-200" : "text-zinc-100")}>{source.name}</span>
      {source.missing && <Trash2 className="h-2.5 w-2.5 shrink-0 text-rose-200" strokeWidth={2.5} />}
    </div>
  );
}

interface PosterCardProps {
  title: string;
  posterUrl?: string | null;
  /** The poster's smaller sizes (posterSrcSet), so a card downloads only what it shows. */
  posterSrcSet?: string;
  type?: string | null;
  year?: number | null;
  episodeCount?: number | null;
  rating?: number | null;
  genres?: string[];
  description?: string | null;
  progress?: number;
  source?: AnimeCardSource;
  /** Drops episode count/rating from the meta line, keeping just the year - for a card given only
   * a narrow fixed-width column (profile's "continue watching" preview) rather than the usual
   * poster-grid width. The full line wrapped or truncated mid-word there once the type badge, year,
   * episode count and rating all had to share ~180px; the year alone always fits. */
  compact?: boolean;
  /** Phone, for browsing: the rating on the poster, and the type, year and genres under the title - there
   * is no hover there to tell them. The desktop draws one card everywhere. */
  detailed?: boolean;
  /** The line under the title, said by the caller instead of the year/episodes/rating one: a tracker
   * entry tells how far the viewer got ("3/26 ep.") rather than how long the show is. */
  meta?: string;
}

const GENRES_ON_CARD = 2;

/** Shared visual body for source titles and provider entries; navigation stays with each caller. */
export function PosterCard({ title, posterUrl, posterSrcSet, type, year, episodeCount, rating, genres, description, progress, source, compact, detailed: detailedOnPhone, meta: metaLine }: PosterCardProps) {
  const { t } = useTranslation();
  const preview = useHoverPreview();
  const detailed = isMobile && detailedOnPhone;
  // Desktop: the type, the year and the score are badges of their own (the home hero draws them the
  // same way), and this line is what is left - episodes, or the caller's text. The phone's narrow
  // cards have no room for badges: there the line says it all.
  const meta = metaLine ?? (detailed ? [
    type && prettifyTypeLabel(type, type.toUpperCase(), t),
    year,
    episodeCount && t("common.episodesShort", { count: episodeCount }),
  ].filter(Boolean).join(" · ") : compact
    ? [year].filter(Boolean).join(" · ")
    : isMobile ? [
      year,
      episodeCount && t("common.episodesShort", { count: episodeCount }),
      rating != null && `★ ${formatRating(rating)}`,
    ].filter(Boolean).join(" · ")
    : [episodeCount && t("common.episodesShort", { count: episodeCount })].filter(Boolean).join(" · "));
  const hasBadges = !isMobile && (type != null || year != null || (rating != null && rating > 0));
  // The poster downloads once its card nears the screen - see useNearViewport.
  const [frameRef, nearScreen, frameWidth] = useNearViewport<HTMLDivElement>();
  // Keyed by URL, so a card that gets a fresh poster URL tries again on its own instead of
  // keeping the fallback forever.
  const [failedPoster, setFailedPoster] = useState<string | null>(null);
  const [loadedPoster, setLoadedPoster] = useState<string | null>(null);
  return <>
    <div ref={frameRef} className={cn("relative aspect-2/3 overflow-hidden rounded-xl bg-surface ring-1 ring-border",
      preview && "transition-[translate,box-shadow] duration-300 ease-out group-hover:-translate-y-1.5 group-hover:shadow-[0_22px_44px_-8px_rgba(0,0,0,.6)] group-hover:ring-white/20")}>
      {/* Under the poster, not instead of it: it shows through while the picture loads, so a
          broken one never flashes before the fallback takes over. The caption belongs only to a
          poster that is really gone - a loading one shouldn't claim there is none. */}
      {(!posterUrl || failedPoster === posterUrl || loadedPoster !== posterUrl) && (
        <div className="absolute inset-0">
          <PosterFallback title={title} caption={!posterUrl || failedPoster === posterUrl ? t("common.noPoster") : undefined} />
        </div>
      )}
      {posterUrl && failedPoster !== posterUrl && <SmoothImage
        src={nearScreen ? posterUrl : undefined}
        srcSet={posterSrcSet}
        layoutWidth={frameWidth}
        alt={nearScreen ? title : ""}
        onLoad={() => setLoadedPoster(posterUrl)}
        onError={() => setFailedPoster(posterUrl)}
        // Hidden, not unmounted, until it has loaded: it has to stay in the document to keep
        // downloading, but painting it early is what shows the half-state this fallback covers.
        className={cn("h-full w-full", loadedPoster !== posterUrl && "invisible", preview && "transition-transform duration-500 ease-out group-hover:scale-[1.035] group-hover:will-change-transform")}
        // `will-change` only while actually hovered, not unconditionally - applied to every card
        // at once, it makes the browser keep a persistent GPU compositing layer alive for every
        // single poster in the grid for as long as it's mounted, not just the one about to
        // transform. That layer bookkeeping cost scales with how many cards have accumulated as
        // more catalog pages load, working against scroll performance instead of for it - the
        // opposite of what `will-change` is supposed to buy here.
      />}
      <SourceBadge source={source} />
      {detailed && rating != null && rating > 0 && (
        <span className="absolute left-2 top-2 flex items-center gap-1 rounded-lg bg-black/75 px-2 py-1 text-xs font-bold leading-none tabular-nums text-white">
          <Star className="h-3 w-3 fill-amber-400 text-amber-400" strokeWidth={0} />
          {formatRating(rating)}
        </span>
      )}
      {/* What the hover tells: the genres and the description, never the line already under the
          poster (the title, the episodes, the tracker progress). */}
      {preview && (description || (genres && genres.length > 0)) && <>
      <div className="pointer-events-none absolute inset-0 bg-linear-to-t from-black/95 via-black/60 to-transparent opacity-0 transition-opacity duration-300 group-hover:opacity-100" />
      <div className="pointer-events-none absolute inset-x-0 bottom-0 translate-y-1.5 p-3 opacity-0 transition-[opacity,translate] duration-300 group-hover:translate-y-0 group-hover:opacity-100">
        {genres && genres.length > 0 && (
          <div className="mb-1.5 flex flex-wrap gap-1">
            {genres.slice(0, 3).map((genre) => (
              <span key={genre} className="rounded-md bg-white/20 px-1.5 py-0.5 text-[11px] font-medium text-white shadow-xs">{genre}</span>
            ))}
          </div>
        )}
        {description && <p className="line-clamp-4 select-text text-xs leading-relaxed text-zinc-300">{description}</p>}
      </div>
      </>}
      {preview && progress !== undefined && <div className="absolute inset-x-0 bottom-0 h-[3px] bg-white/15 opacity-0 transition-opacity duration-300 group-hover:opacity-100"><div className="h-full bg-red-500" style={{ width: `${Math.min(100, Math.max(0, progress))}%` }} /></div>}
    </div>
    <p className={cn("mt-3 line-clamp-2 select-text text-base font-semibold leading-snug tracking-[-.01em] text-text/90 transition-colors group-hover:text-text", detailed ? "mobile:mt-2.5 mobile:text-[15px] mobile:leading-tight" : "mobile:mt-2 mobile:text-[13px] mobile:leading-tight")}>{title}</p>
    {detailed ? <>
      {meta && <p className="mt-1 line-clamp-1 text-[13px] font-medium text-text/75">{meta}</p>}
      {genres && genres.length > 0 && <p className="mt-0.5 line-clamp-1 text-[13px] text-muted">{genres.slice(0, GENRES_ON_CARD).join(", ")}</p>}
    </> : <div className="mt-1 flex items-center gap-1.5 mobile:mt-0.5">
      {type && <span className="shrink-0 rounded-md bg-text/10 px-1.5 py-0.5 text-[10px] font-bold uppercase tracking-wide text-muted mobile:hidden">{type}</span>}
      {/* The home hero's own two badges: the year neutral, the score in amber with its star. */}
      {!isMobile && !compact && year != null && <span className="shrink-0 rounded-md bg-text/10 px-1.5 py-0.5 text-[10px] font-bold tabular-nums text-muted">{year}</span>}
      {!isMobile && !compact && rating != null && rating > 0 && (
        <span className="flex shrink-0 items-center gap-1 rounded-md bg-amber-400/15 px-1.5 py-0.5 text-[10px] font-bold tabular-nums text-amber-600 dark:text-amber-400">
          <Star className="h-3 w-3 shrink-0 fill-current" strokeWidth={0} />
          {formatRating(rating)}
        </span>
      )}
      {meta ? <p className="line-clamp-1 text-sm text-muted mobile:text-[11.5px]">{meta}</p>
        : !hasBadges ? <p className="line-clamp-1 text-sm text-muted mobile:text-[11.5px]">{t("common.anime")}</p> : null}
    </div>}
  </>;
}

/**
 * Skips rendering a grid's off-screen cards. content-visibility also clips a card to its own box, which
 * cut the hover's lift and shadow off in a straight line: the clip margin leaves them room.
 */
export const CARD_OFFSCREEN = "[contain-intrinsic-size:auto_440px] [content-visibility:auto] [overflow-clip-margin:64px] mobile:[content-visibility:visible]";

export const AnimeCard = memo(function AnimeCard({ anime, progress, source, compact, detailed }: { anime: AnimeTitle; progress?: number; source?: AnimeCardSource; compact?: boolean; detailed?: boolean }) {
  const title = animeTitle(anime);
  return <Link
    to="/anime/$sourceId/$animeId"
    params={{ sourceId: anime.sourceId, animeId: anime.id }}
    // content-visibility stays off on the phone: there cards sit in sideways rows, and an off-screen
    // card's 440px placeholder height stretched the whole row to it.
    className={cn("group block w-full", CARD_OFFSCREEN)}
  >
    <PosterCard
      title={title}
      posterUrl={anime.posterUrl}
      posterSrcSet={posterSrcSet(anime.posterVariants)}
      type={anime.type}
      year={anime.year}
      episodeCount={anime.availableEpisodeCount}
      rating={anime.ratings?.[0]?.value}
      genres={anime.genres}
      description={anime.description}
      progress={progress}
      source={source}
      compact={compact}
      detailed={detailed}
    />
  </Link>;
});
