import { Fragment } from "react";
import { Link } from "@tanstack/react-router";
import { useTranslation } from "react-i18next";
import { Clock, ExternalLink, Loader2, Play } from "lucide-react";
import { RatingButton, SourceRatings } from "@/components/RatingButton";
import { TrackerLinkButton } from "@/components/TrackerLinkButton";
import { animeTitle } from "@/components/AnimeCard";
import { SmoothImage } from "@/components/SmoothImage";
import { cn } from "@/lib/cn";
import { isMobile } from "@/lib/mobile";
import { STATUS_ID_ALIASES } from "@/lib/searchFilters";
import { useArtSource } from "@/lib/titleLogo";
import type { AnimeTitle, LibraryCategory, RelatedAnimeTitle, SourceInfo, TitleLogo } from "@shared/types";
import { formatNextEpisode, isUpcomingDay } from "../continue";
import { FranchiseStrip } from "./FranchiseStrip";
import { LibraryButton } from "./LibraryButton";
import { RecommendationNote } from "./RecommendationNote";
import { TitleLogoImage } from "./TitleLogoImage";
import { TitleDescription, TitleGenres } from "./TitleStory";

// The desktop header's art: in from the left, where the text is, and out into the page at the bottom. The
// two are intersected on one element (a mask inside another masked element was composited past the outer one).
const ART_FADE = "linear-gradient(90deg, transparent 0%, #000 45%), linear-gradient(180deg, #000 50%, transparent 100%)";
const BOTTOM_FADE = "linear-gradient(180deg, #000 50%, transparent 100%)";
const ART_MASK: React.CSSProperties = {
  maskImage: ART_FADE,
  WebkitMaskImage: ART_FADE,
  maskComposite: "intersect",
  WebkitMaskComposite: "source-in",
};

export function Overview({ anime, logo, libraryCategory, onSetLibraryCategory, onRemoveFromLibrary, onPosterClick, continueTarget, episodesLoading, sourceId, animeId, source, related, bell, download }: { anime: AnimeTitle; logo: TitleLogo | null; libraryCategory: LibraryCategory | null; onSetLibraryCategory: (category: LibraryCategory) => void; onRemoveFromLibrary: () => void; onPosterClick: () => void; continueTarget?: { groupId: string; episodeId: string; label: string } | undefined; episodesLoading: boolean; sourceId: string; animeId: string; source: SourceInfo | undefined; related: RelatedAnimeTitle[]; bell?: React.ReactNode; /** A film's download button. */ download?: React.ReactNode }) {
  const { t, i18n } = useTranslation();
  const title = animeTitle(anime);
  // "announcement" and "announced" both show up across sources for the same status - see
  // searchFilters.ts's own STATUS_ID_ALIASES, which this reuses so both pages agree.
  const normalizedStatus = anime.status ? (STATUS_ID_ALIASES[anime.status] ?? anime.status) : null;
  const statusLabel = normalizedStatus ? t(`detail.status.${normalizedStatus}`, { defaultValue: normalizedStatus }) : null;
  // An unreleased title has no episode count worth showing yet - "0 эп." next to "Анонс" reads as
  // a real (missing) fact about the show rather than the show simply not existing yet.
  const count = anime.availableEpisodeCount != null && anime.episodeCount
    ? `${anime.availableEpisodeCount} / ${anime.episodeCount}`
    : anime.availableEpisodeCount ?? (anime.episodeCount || null);
  const episodesLabel = normalizedStatus !== "announced" && count != null
    ? t("common.episodesShort", { count })
    : null;
  // Only worth showing while there's actually still something to wait for - a stale nextEpisodeAt
  // left over from a source that never updated it after the show finished would otherwise print a
  // (past-due, nonsensical) countdown on a title that already has every episode.
  const nextEpisodeLabel = normalizedStatus === "ongoing" && anime.nextEpisodeAt && isUpcomingDay(anime.nextEpisodeAt)
    ? formatNextEpisode(anime.nextEpisodeAt, t, i18n.language)
    : null;
  const nextEpisode = nextEpisodeLabel && <span className="flex items-center gap-1 text-emerald-600 dark:text-emerald-400"><Clock className="h-3.5 w-3.5" strokeWidth={2.5} />{nextEpisodeLabel}</span>;

  const ongoing = normalizedStatus === "ongoing";
  // Under the name, never over it: the name is what the page is about, these only describe it.
  const facts = [
    anime.type && <span key="type" className="uppercase">{anime.type}</span>,
    anime.year && <span key="year">{anime.year}</span>,
    // Who made it, as the source names them; two at most, the line is one of facts.
    (anime.studios?.length ?? 0) > 0 ? <span key="studios" className="max-w-[22ch] truncate">{anime.studios!.slice(0, 2).join(", ")}</span> : null,
    episodesLabel && <span key="episodes">{episodesLabel}</span>,
    statusLabel && <span key="status" className={cn("flex items-center gap-1.5", ongoing && "text-accent-text")}>{ongoing && <span className="h-1.5 w-1.5 animate-pulse rounded-full bg-accent" />}{statusLabel}</span>,
  ].filter(Boolean);
  const factsLine = (facts.length > 0 || (!isMobile && !!anime.ratings?.length)) && <div className="mt-2 flex flex-wrap items-center gap-x-2 gap-y-1 text-[13px] font-semibold tabular-nums text-text/75">
    {facts.map((fact, index) => <Fragment key={index}>{index > 0 && <Dot />}{fact}</Fragment>)}
    {!isMobile && (anime.ratings?.length ?? 0) > 0 && <span className="ml-2 flex items-center gap-3"><SourceRatings ratings={anime.ratings ?? []} /></span>}
    {!isMobile && nextEpisode}
  </div>;
  const rating = source && <RatingButton source={source} animeId={animeId} />;
  const tracker = <TrackerLinkButton sourceId={sourceId} animeId={animeId} searchName={anime.englishName || anime.originalName || title} inLibrary={libraryCategory !== null} />;
  const story = <>
    <TitleGenres key={`genres-${animeId}`} genres={anime.genres ?? []} sourceId={sourceId} className={isMobile ? "mt-2" : "mt-3"} />
    <TitleDescription key={`story-${animeId}`} text={anime.description} className={isMobile ? "mt-2" : "mt-4"} />
    <RecommendationNote sourceId={sourceId} animeId={animeId} className="mt-2 text-left" />
  </>;

  // Phone: the desktop's header, stacked - the art across the top with the logo on it (MobileTitleChrome),
  // and over its faded bottom the name, the facts, the scores with one's own beside them, the genres and the
  // description. The name is always text: it is known at once, while the logo has to be looked up and
  // downloaded. Watching and the library are the pinned buttons at the bottom of the page.
  if (isMobile) return <section className="relative px-4 pb-1 pt-46">
    {/* The art itself lies behind the page, under this section: the clear part of it, above the name, opens
        the full poster. */}
    {anime.posterUrl && <button type="button" onClick={onPosterClick} aria-label={title} className="absolute inset-x-0 top-0 h-46" />}
    <h1 className="select-text text-balance text-[28px] font-extrabold leading-[1.08] tracking-[-.03em] text-text">{title}</h1>
    {factsLine}
    <div className="mt-2.5 flex flex-wrap items-center gap-x-3 gap-y-2 text-xs font-semibold text-text/70 empty:hidden">
      <SourceRatings ratings={anime.ratings ?? []} />
      {rating}
      {tracker}
      {nextEpisode}
    </div>
    {story}
    <FranchiseStrip related={related} sourceId={sourceId} animeId={animeId} />
  </section>;

  // Desktop: the text on the left, the art on the right, and the rest of the page under both. The text
  // starts at one height whatever arrives later: the logo has the room above the name to fade in to, and the
  // art is the title's poster until its wide background has loaded over it. The art keeps its own height, so
  // opening the description lengthens the page and does not rescale the picture. A click on it opens the
  // full poster.
  const glassButton = "inline-flex h-12 items-center justify-center gap-2 rounded-full border border-text/15 bg-text/[.07] text-sm font-semibold text-text/85 backdrop-blur-md transition-colors hover:bg-text/[.14] hover:text-text";
  return <section className="relative isolate">
    <DesktopArt posterUrl={anime.posterUrl ?? null} backdropUrl={logo?.background ?? anime.backdropUrl ?? null} label={title} onClick={onPosterClick} />
    {/* Lets clicks through to the art under it. */}
    <div className="pointer-events-none relative">
      {/* The title's logo sits on the art, low on its right, as a caption to the picture - but never
          below the text's own block, where the franchise starts: a short description brings that up. */}
      <TitleLogoImage url={logo?.url} className="pointer-events-none absolute right-10 top-[min(calc(clamp(30rem,34vw,40rem)-15rem),calc(100%-7rem))] flex h-28 w-88 items-end justify-end" imageClassName="max-h-28 max-w-88 object-contain object-bottom-right drop-shadow-[0_4px_18px_rgba(0,0,0,.55)]" />
      <div className="pointer-events-auto relative max-w-2xl px-(--page-pad-x) pt-24">
        <h1 className={cn("select-text text-balance font-extrabold tracking-[-.035em] text-text", title.length > 42 ? "text-[2rem] leading-[1.1]" : "text-[2.75rem] leading-[1.06]")}>{title}</h1>
        {factsLine}
        {story}
        {/* Wider than the text column above (42rem): with the trackers' chip the row no longer fits in
            it, and the art it runs over is behind it anyway. Never past the window's edge. */}
        <div className="mt-6 flex w-[min(60rem,calc(100vw-var(--sidebar-width,236px)-4rem))] flex-wrap items-center gap-2.5">
          {continueTarget ? <Link to="/watch/$sourceId/$animeId/$groupId/$episodeId" params={{ sourceId, animeId, groupId: continueTarget.groupId, episodeId: continueTarget.episodeId }} className="inline-flex h-12 items-center gap-2.5 rounded-full bg-text px-7 text-[15px] font-bold text-bg shadow-[0_10px_30px_rgba(0,0,0,.25)] transition-opacity hover:opacity-90"><Play className="h-4 w-4 fill-current" strokeWidth={0} />{continueTarget.label}</Link>
            : <span className="inline-flex h-12 items-center gap-2 rounded-full bg-text/10 px-7 text-sm font-bold text-text/70">{episodesLoading && <Loader2 className="h-4 w-4 animate-spin" strokeWidth={2.25} />}{episodesLoading ? t("detail.loadingEpisodes") : t("detail.noEpisodes")}</span>}
          <LibraryButton category={libraryCategory} onSelect={onSetLibraryCategory} onRemove={onRemoveFromLibrary} />
          {download}
          {bell}
          {rating}
          {/* This title's own page when the source supplied one, else the source's homepage (its
              manifest) - opens in the browser, see the window-open handler in main/index.ts. */}
          {(anime.pageUrl || source?.website) && (
            <a href={anime.pageUrl || source!.website!} target="_blank" rel="noreferrer" title={t("detail.openOnSite")} aria-label={t("detail.openOnSite")} className={cn(glassButton, "w-12")}>
              <ExternalLink className="h-[18px] w-[18px]" strokeWidth={2} />
            </a>
          )}
          {/* Last: a chip with words, after the round buttons rather than between them. */}
          {tracker}
        </div>
      </div>
    </div>
    <FranchiseStrip className="mt-8" related={related} sourceId={sourceId} animeId={animeId} />
  </section>;
}

/** The art of the desktop header: the poster from the first frame, the wide background over it once loaded. */
function DesktopArt({ posterUrl, backdropUrl, label, onClick }: { posterUrl: string | null; backdropUrl: string | null; label: string; onClick: () => void }) {
  const art = useArtSource(backdropUrl, "banner");
  const wide = art.visible;
  const layer = "absolute right-0 top-0 h-full overflow-hidden transition-opacity duration-500 ease-out motion-reduce:transition-none";
  return <button type="button" onClick={onClick} disabled={!posterUrl} aria-label={label} tabIndex={-1} className="absolute inset-x-0 top-0 -z-10 block h-[clamp(30rem,34vw,40rem)] cursor-default">
    {posterUrl && <span className={cn(layer, "w-[min(38%,34rem)]", wide && "opacity-0")} style={ART_MASK}>
      {/* Wider than its 2:3, from the top (where the faces usually are); the bottom fades out anyway. */}
      <SmoothImage src={posterUrl} alt="" className="h-full w-full object-cover object-[center_12%]" />
    </span>}
    {backdropUrl && <span ref={art.ref} className={cn(layer, "w-[74%]", !wide && "opacity-0")} style={ART_MASK}>
      {art.src && <img key={art.src} decoding="async" src={art.src} alt="" onLoad={art.onLoad} onError={art.onError} className="h-full w-full object-cover object-[center_22%]" />}
    </span>}
    {/* As wide as the text whatever the window is, so on a narrow one the words that reach the art still read. */}
    {/* Out at the bottom like the art: with the dimming running to the box's edge it ended in a hard line across the page. */}
    <span className="absolute inset-y-0 left-0 w-232 max-w-full bg-[linear-gradient(90deg,rgb(var(--color-bg)/.85)_0%,rgb(var(--color-bg)/.72)_55%,transparent_100%)]" style={{ maskImage: BOTTOM_FADE, WebkitMaskImage: BOTTOM_FADE }} />
  </button>;
}

function Dot() { return <span className="h-[3px] w-[3px] rounded-full bg-text/40" />; }
