import { useState } from "react";
import { Link } from "@tanstack/react-router";
import { useTranslation } from "react-i18next";
import { Clock, ExternalLink, Play } from "lucide-react";
import { RatingButton, SourceRatings } from "@/components/RatingButton";
import { TrackerLinkButton } from "@/components/TrackerLinkButton";
import { animeTitle } from "@/components/AnimeCard";
import { SmoothImage } from "@/components/SmoothImage";
import { cn } from "@/lib/cn";
import { isMobile } from "@/lib/mobile";
import { STATUS_ID_ALIASES } from "@/lib/searchFilters";
import { resizedBackdropUrl, resizedLogoUrl, useTitleLogo } from "@/lib/titleLogo";
import { usePosterTint } from "@/lib/posterTint";
import type { AnimeTitle, LibraryCategory, RelatedAnimeTitle, SourceInfo } from "@shared/types";
import { formatNextEpisode, isUpcomingDay } from "../continue";
import { FranchiseStrip } from "./FranchiseStrip";
import { LibraryButton } from "./LibraryButton";

// Masks of the title header's art (see Overview), as inline styles: both the prefixed and the plain
// property, which Chromium still reads separately.
const FADE_DOWN: React.CSSProperties = {
  maskImage: "linear-gradient(180deg, #000 45%, transparent 100%)",
  WebkitMaskImage: "linear-gradient(180deg, #000 45%, transparent 100%)",
};
// The art itself: in from the left and out at the bottom, the two intersected on one element (a mask
// inside another masked element was composited past the outer one).
const ART_FADE = "linear-gradient(90deg, transparent 0%, #000 45%), linear-gradient(180deg, #000 45%, rgba(0,0,0,.45) 68%, transparent 92%)";
const FADE_IN_FROM_LEFT_AND_DOWN: React.CSSProperties = {
  maskImage: ART_FADE,
  WebkitMaskImage: ART_FADE,
  maskComposite: "intersect",
  WebkitMaskComposite: "source-in",
};

export function Overview({ anime, libraryCategory, onSetLibraryCategory, onRemoveFromLibrary, onPosterClick, continueTarget, sourceId, animeId, source, related }: { anime: AnimeTitle; libraryCategory: LibraryCategory | null; onSetLibraryCategory: (category: LibraryCategory) => void; onRemoveFromLibrary: () => void; onPosterClick: () => void; continueTarget?: { groupId: string; episodeId: string; label: string }; sourceId: string; animeId: string; source: SourceInfo | undefined; related: RelatedAnimeTitle[] }) {
  const { t, i18n } = useTranslation();
  const title = animeTitle(anime);
  // The logo replaces the text heading (see titleHeading); a logo that fails to load gives the text back.
  const { logo, pending: logoPending } = useTitleLogo(sourceId, animeId, true);
  // The resized logo first, the original if that fails, the text heading if that fails too.
  const [logoFailure, setLogoFailure] = useState<{ url: string; stage: 1 | 2 } | null>(null);
  const logoStage = logo?.url && logoFailure?.url === logo.url ? logoFailure.stage : 0;
  const shownLogo = logo?.url && logoStage < 2 ? { ...logo, url: logo.url } : null;
  // "announcement" and "announced" both show up across sources for the same status - see
  // searchFilters.ts's own STATUS_ID_ALIASES, which this reuses so both pages agree.
  const normalizedStatus = anime.status ? (STATUS_ID_ALIASES[anime.status] ?? anime.status) : null;
  const statusLabel = normalizedStatus ? t(`detail.status.${normalizedStatus}`, { defaultValue: normalizedStatus }) : null;
  // An unreleased title has no episode count worth showing yet - "0 эп." next to "Анонс" reads as
  // a real (missing) fact about the show rather than the show simply not existing yet.
  const episodesLabel = normalizedStatus !== "announced" && anime.availableEpisodeCount != null
    ? t("common.episodesShort", { count: anime.episodeCount ? `${anime.availableEpisodeCount} / ${anime.episodeCount}` : anime.availableEpisodeCount })
    : null;
  // Only worth showing while there's actually still something to wait for - a stale nextEpisodeAt
  // left over from a source that never updated it after the show finished would otherwise print a
  // (past-due, nonsensical) countdown on a title that already has every episode.
  const nextEpisodeLabel = normalizedStatus === "ongoing" && anime.nextEpisodeAt && isUpcomingDay(anime.nextEpisodeAt)
    ? formatNextEpisode(anime.nextEpisodeAt, t, i18n.language)
    : null;

  // The heading: the title's logo in the dark theme once there is one (logos are made for a dark page,
  // so the light theme keeps the text), and the title itself for a screen reader either way. While the
  // logo is still being looked for the dark theme shows nothing (the place is kept), so the text does not
  // flash and then give way to the logo; it shows only once there is known to be no logo.
  const titleHeading = shownLogo ? <>
    <span className="dark:sr-only">{title}</span>
    <img
      src={logoStage === 0 ? resizedLogoUrl(shownLogo.url) : shownLogo.url}
      alt=""
      onError={() => setLogoFailure({ url: shownLogo.url, stage: logoStage === 0 ? 1 : 2 })}
      style={shownLogo.aspect ? { aspectRatio: String(shownLogo.aspect) } : undefined}
      className={cn("hidden w-auto object-contain drop-shadow-[0_2px_14px_rgba(0,0,0,.55)] dark:block", isMobile ? "h-16 max-w-[min(100%,20rem)] object-left" : "h-24 max-w-[min(100%,30rem)] object-left")}
    />
  </> : <span className={cn(logoPending && "dark:invisible")}>{title}</span>;
  const headingReserve = logoPending ? (isMobile ? "dark:min-h-16" : "dark:min-h-24") : "";

  // Phone: the same composition as the desktop - the cover beside the title and its facts, over the artwork
  // above (MobileTitleChrome) - then the rest at full width and the franchise as a strip of small covers.
  // Watching is the pinned button at the bottom of the page, and the site link floats over the artwork, so
  // neither is repeated here.
  // Phone: the desktop's cinema header, stacked - the art across the top (MobileTitleChrome), and over its
  // faded bottom the facts as one line, the logo (or the name), two lines of the description and the
  // round glass buttons. The whole description and the genres are in "About" under the episodes
  // (TitleAbout); watching and the library are the pinned buttons at the bottom of the page.
  if (isMobile) return <section className="px-4 pb-1 pt-[11.5rem]">
    <div className="flex flex-wrap items-center gap-x-1.5 gap-y-1 text-[10.5px] font-bold uppercase tracking-[.12em] text-text/60">
      {anime.type && <span>{anime.type}</span>}
      {anime.year ? <>{anime.type ? <Dot /> : null}<span>{anime.year}</span></> : null}
      {episodesLabel && <><Dot /><span>{episodesLabel}</span></>}
      {statusLabel && <><Dot /><span className={cn("flex items-center gap-1", anime.status === "ongoing" && "text-accent-text")}>{anime.status === "ongoing" && <span className="h-1.5 w-1.5 animate-pulse rounded-full bg-accent" />}{statusLabel}</span></>}
    </div>
    <h1 className={cn("mt-2 flex select-text items-center text-[28px] font-extrabold leading-[1.08] tracking-[-.03em] text-text", headingReserve)}>{titleHeading}</h1>
    {((anime.ratings?.length ?? 0) > 0 || nextEpisodeLabel) && <div className="mt-2 flex flex-wrap items-center gap-x-3 gap-y-1 text-xs font-semibold text-text/65">
      <SourceRatings ratings={anime.ratings ?? []} />
      {nextEpisodeLabel && <span className="flex items-center gap-1 text-emerald-400"><Clock className="h-3.5 w-3.5" strokeWidth={2.5} />{nextEpisodeLabel}</span>}
    </div>}
    {anime.description && <p className="mt-3 line-clamp-2 select-text text-[13.5px] leading-[1.55] text-text/70">{anime.description}</p>}
    <div className="mt-4 flex flex-wrap items-center gap-2 empty:hidden">
      {source && <RatingButton source={source} animeId={animeId} />}
      <TrackerLinkButton sourceId={sourceId} animeId={animeId} searchName={anime.englishName || anime.originalName || title} inLibrary={libraryCategory !== null} />
    </div>
    <FranchiseStrip related={related} sourceId={sourceId} animeId={animeId} />
  </section>;

  // Desktop: a cinema header. The title's wide background art fills the right of the header and melts
  // into the dark left, where the logo (or the name), the facts and the buttons sit; a blur of the art
  // tints the whole header and runs on under the episodes for its fade. A title without background art
  // shows its poster at the right instead, sharp at its own shape and ending above the franchise strip,
  // on a flat tint of the poster's own color (a blur of a busy poster came out as muddy blotches), in a
  // header only as tall as what is in it. A click on the art opens the full poster.
  const backdrop = logo?.background ?? null;
  const art = backdrop ?? anime.posterUrl ?? null;
  const ongoing = anime.status === "ongoing";
  const glassButton = "inline-flex h-12 items-center justify-center gap-2 rounded-full border border-white/15 bg-white/[.07] text-sm font-semibold text-white/85 backdrop-blur-md transition-colors hover:bg-white/[.14] hover:text-white";
  const posterTint = usePosterTint(backdrop || logoPending ? null : anime.posterUrl);
  return <section className="relative isolate">
    <div className="relative">
      {backdrop && <div className="pointer-events-none absolute inset-x-0 -bottom-32 top-0 -z-10 overflow-hidden">
        {/* The tint: the art itself, blurred far, under everything, fading out at the bottom. */}
        <div className="absolute inset-0 overflow-hidden" style={FADE_DOWN}>
          <SmoothImage src={resizedBackdropUrl(backdrop)} alt="" className="h-full w-full scale-125 object-cover opacity-30 blur-3xl saturate-150" />
        </div>
        <button type="button" onClick={onPosterClick} disabled={!anime.posterUrl} aria-label={title} tabIndex={-1} style={FADE_IN_FROM_LEFT_AND_DOWN} className="pointer-events-auto absolute bottom-0 right-0 top-0 block w-[72%] cursor-default overflow-hidden">
          <SmoothImage src={resizedBackdropUrl(backdrop)} alt="" className="h-full w-full object-cover object-[center_22%]" />
        </button>
      </div>}
      {!backdrop && posterTint && <div
        className="pointer-events-none absolute inset-x-0 -bottom-32 top-0 -z-10"
        style={{ ...FADE_DOWN, backgroundImage: `radial-gradient(ellipse 70% 90% at 85% 30%, rgb(${posterTint.join(" ")} / .34), transparent 75%), linear-gradient(90deg, rgb(${posterTint.join(" ")} / .06), rgb(${posterTint.join(" ")} / .16))` }}
      />}
      {!backdrop && art && <button type="button" onClick={onPosterClick} aria-label={title} tabIndex={-1} style={FADE_IN_FROM_LEFT_AND_DOWN} className="absolute bottom-0 right-0 top-0 -z-10 block w-[min(38%,34rem)] cursor-default overflow-hidden">
        {/* Wider than its 2:3, from the top (where the faces usually are); the bottom fades out anyway. */}
        <SmoothImage src={art} alt="" className="h-full w-full object-cover object-[center_12%]" />
      </button>}
      {/* The left, where the text is: the page's own dark, so any art reads the same behind it. */}
      <div className="pointer-events-none absolute inset-x-0 -bottom-32 top-0 -z-10 bg-[linear-gradient(90deg,rgb(var(--color-bg)/.92)_0%,rgb(var(--color-bg)/.7)_32%,transparent_62%)]" style={FADE_DOWN} />

      <div className={cn("flex max-w-[40rem] flex-col px-10 pb-8", backdrop ? "pt-24" : "pt-12")}>
        <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-[11px] font-bold uppercase tracking-[.14em] text-text/55">
          {anime.type && <span>{anime.type}</span>}
          {anime.year ? <><Dot /><span>{anime.year}</span></> : null}
          {episodesLabel && <><Dot /><span>{episodesLabel}</span></>}
          {statusLabel && <><Dot /><span className={cn("flex items-center gap-1.5", ongoing && "text-accent-text")}>{ongoing && <span className="h-1.5 w-1.5 animate-pulse rounded-full bg-accent" />}{statusLabel}</span></>}
          {/* The crowd's scores and the next episode belong with the facts: a line of their own made the header a stack. */}
          {(anime.ratings?.length ?? 0) > 0 && <><Dot /><span className="flex items-center gap-3 normal-case tracking-normal text-[12px] font-semibold text-text/65"><SourceRatings ratings={anime.ratings ?? []} /></span></>}
          {nextEpisodeLabel && <><Dot /><span className="flex items-center gap-1 normal-case tracking-normal text-[12px] font-semibold text-emerald-400"><Clock className="h-3.5 w-3.5" strokeWidth={2.5} />{nextEpisodeLabel}</span></>}
        </div>
        <h1 className={cn("mt-2.5 flex select-text items-center text-[2.75rem] font-extrabold leading-[1.04] tracking-[-.035em] text-text", headingReserve)}>
          {titleHeading}
        </h1>
        {/* Two lines of the description; all of it, with the genres, is in "About" further down (TitleAbout). */}
        {anime.description && <p className="mt-4 line-clamp-2 select-text text-sm leading-6 text-text/70">{anime.description}</p>}
        <div className="mt-6 flex flex-wrap items-center gap-2.5">
          {continueTarget ? <Link to="/watch/$sourceId/$animeId/$groupId/$episodeId" params={{ sourceId, animeId, groupId: continueTarget.groupId, episodeId: continueTarget.episodeId }} className="inline-flex h-12 items-center gap-2.5 rounded-full bg-white px-7 text-[15px] font-bold text-black shadow-[0_10px_30px_rgba(0,0,0,.35)] transition-transform hover:scale-[1.03]"><Play className="h-4 w-4 fill-current" strokeWidth={0} />{continueTarget.label}</Link>
            : <span className="inline-flex h-12 items-center gap-2 rounded-full bg-white/10 px-7 text-sm font-bold text-text/60">{t("detail.noEpisodes")}</span>}
          <LibraryButton category={libraryCategory} onSelect={onSetLibraryCategory} onRemove={onRemoveFromLibrary} />
          {source && <RatingButton source={source} animeId={animeId} />}
          <TrackerLinkButton sourceId={sourceId} animeId={animeId} searchName={anime.englishName || anime.originalName || title} inLibrary={libraryCategory !== null} />
          {/* This title's own page when the source supplied one, else the source's homepage (its
              manifest) - opens in the browser, see the window-open handler in main/index.ts. */}
          {(anime.pageUrl || source?.website) && (
            <a href={anime.pageUrl || source!.website!} target="_blank" rel="noreferrer" title={t("detail.openOnSite")} aria-label={t("detail.openOnSite")} className={cn(glassButton, "w-12")}>
              <ExternalLink className="h-[18px] w-[18px]" strokeWidth={2} />
            </a>
          )}
        </div>
      </div>
    </div>
    <FranchiseStrip className="mt-2" related={related} sourceId={sourceId} animeId={animeId} />
  </section>;
}

function Dot() { return <span className="h-0.5 w-0.5 rounded-full bg-muted" />; }
