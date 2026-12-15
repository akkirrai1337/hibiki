import { useEffect, useMemo, useRef, useState } from "react";
import { warmPlaybackOrigins } from "@/lib/preconnect";
import { createFileRoute, useNavigate } from "@tanstack/react-router";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useTranslation } from "react-i18next";
import { AnimatePresence } from "motion/react";
import { CommentsSection } from "@/components/CommentsSection";
import { hibiki } from "@/lib/hibiki";
import { findListedTitle, withKnownPoster } from "@/lib/listedTitles";
import { usePlaybackGroups } from "@/lib/playbackGroups";
import { useTitleExtras } from "@/lib/titleExtras";
import { animeTitle } from "@/components/AnimeCard";
import { PosterImage } from "@/components/PosterImage";
import { cn } from "@/lib/cn";
import { isMobile } from "@/lib/mobile";
import { useUiStore } from "@/stores/uiStore";
import { useTitleLogo } from "@/lib/titleLogo";
import { usePosterTint } from "@/lib/posterTint";
import type { Episode, LibraryCategory } from "@shared/types";
import { TitleAbout } from "@/features/title/about/TitleAbout";
import { resolveContinue } from "@/features/title/continue";
import { DownloadDialog } from "@/features/title/download/DownloadDialog";
import { useTitleDownloads } from "@/features/title/download/useTitleDownloads";
import { orderEpisodes } from "@/features/title/episodes/episodeOrder";
import { EpisodesSection } from "@/features/title/episodes/EpisodesSection";
import { MobilePickerBar } from "@/features/title/episodes/PickerBars";
import { useEpisodePicking } from "@/features/title/episodes/useEpisodePicking";
import { ErrorBanner } from "@/features/title/ErrorBanner";
import { MobileTitleChrome } from "@/features/title/header/MobileTitleChrome";
import { Overview } from "@/features/title/header/Overview";
import { PosterPreview } from "@/features/title/header/PosterPreview";
import { MobileActionBar } from "@/features/title/MobileActionBar";
import { NewEpisodesBell } from "@/features/title/NewEpisodesBell";
import { dedupeById } from "@/features/title/related/dedupe";
import { TitleStrip } from "@/features/title/related/TitleStrip";
import { ScreenshotsSection } from "@/features/title/ScreenshotsSection";
import { DetailSkeleton } from "@/features/title/skeletons";
import { useTitleProgress } from "@/features/title/useTitleProgress";

/** How long a title page reuses what it fetched instead of asking the source again. */
const TITLE_FRESH_MS = 6 * 60 * 60 * 1000;
const EPISODES_FRESH_MS = 10 * 60 * 1000;

export const Route = createFileRoute("/anime/$sourceId/$animeId")({
  // Kept in the URL (like /catalog's `sort`) rather than component state - so the chosen
  // dubbing/translation group survives leaving for an episode and coming back, instead of
  // quietly resetting to the first group on remount.
  validateSearch: (search: Record<string, unknown>): { group?: string | null } => ({
    group: typeof search.group === "string" ? search.group : null,
  }),
  component: AnimeDetailPage,
});

function AnimeDetailPage() {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const { sourceId, animeId } = Route.useParams();
  const { group: requestedGroupId } = Route.useSearch();
  // An episode is likely next: connect to where this source's playback went last time.
  useEffect(() => { warmPlaybackOrigins(sourceId); }, [sourceId]);
  // A gradient "app background" theme (see lib/theme.ts) and this page's own blurred-poster
  // backdrop below both want to own the same real estate - showing both at once just looks like
  // clutter, one fighting the other for attention instead of either reading clearly. Once a theme
  // is active, this page falls back to the same translucent bg-app-bg every other page already
  // uses, letting the app-wide gradient bleed through consistently instead.
  const backgroundTheme = useUiStore((s) => s.backgroundTheme);
  // An episode's download dialog, or "all" for the whole title's.
  // One episode (its menu), "all" (the phone's button) or the episodes picked on the grid (the desktop's).
  const [downloadEpisode, setDownloadEpisode] = useState<Episode | Episode[] | "all" | null>(null);
  const [posterPreviewOpen, setPosterPreviewOpen] = useState(false);
  const [screenshotPreview, setScreenshotPreview] = useState<string | null>(null);
  const queryClient = useQueryClient();

  // The preview belongs to this exact title. A parameter-only route change can keep the detail
  // component mounted, so do not let a poster from the previous title linger above the new page.
  useEffect(() => {
    setPosterPreviewOpen(false);
    setScreenshotPreview(null);
  }, [sourceId, animeId]);
  // Arriving here almost always means a card was clicked, and that card's list already carried
  // this title - the same AnimeTitle shape getById returns, with fewer fields filled in and none
  // contradicting it (see lib/listedTitles). Drawing it while getById is in flight replaces a
  // skeleton with the real poster, name, description and genres immediately.
  //
  // placeholderData, not setQueryData: a placeholder is never mistaken for fetched data, so
  // getById still runs and fills in the episode list, studios and related titles. Seeding the
  // cache instead would leave the page permanently missing the very things it exists to show.
  const animeQuery = useQuery({
    queryKey: ["anime", sourceId, animeId],
    queryFn: async () => {
      // The title alone: the similar titles come from a request of their own (useTitleExtras below), so
      // a slow one never holds the page back.
      const anime = await hibiki.sources.getById(sourceId, animeId, { extras: false });
      if (anime.posterUrl) return anime;
      // A source whose details come without a cover: the one its list showed.
      const listed = findListedTitle(
        queryClient.getQueryCache().getAll().map((entry) => entry.state.data),
        sourceId,
        animeId,
      );
      return listed?.posterUrl ? { ...anime, posterUrl: listed.posterUrl } : anime;
    },
    // A title's description, genres and related titles don't change from one visit to the next:
    // coming back to it within the session costs no request. The episode list (below) is separate
    // and goes stale much sooner, so new episodes still show up.
    staleTime: TITLE_FRESH_MS,
    gcTime: TITLE_FRESH_MS,
    placeholderData: () =>
      findListedTitle(
        queryClient.getQueryCache().getAll().map((entry) => entry.state.data),
        sourceId,
        animeId,
      ),
  });
  const sourcesQuery = useQuery({ queryKey: ["sources"], queryFn: () => hibiki.sources.list() });
  // This page's own source, for the things that are about the site rather than the title: its
  // comments and its rating.
  const source = sourcesQuery.data?.find((candidate) => candidate.id === sourceId);

  const groupsQuery = usePlaybackGroups(sourceId, animeId, EPISODES_FRESH_MS);
  const libraryQuery = useQuery({ queryKey: ["library"], queryFn: () => hibiki.library.list() });
  const { progressByEpisode, watchedEpisodeIds, invalidateProgress } = useTitleProgress(sourceId, animeId);

  const { downloads, downloadedEpisodeIds } = useTitleDownloads(sourceId, animeId);

  // The cover this title was last seen with, kept across what arrives next: details that come without
  // one (an APK extension's) must not take away the picture the list gave a moment before.
  const titleKey = `${sourceId}/${animeId}`;
  const knownPoster = useRef<{ key: string; url: string } | null>(null);
  if (animeQuery.data?.posterUrl) knownPoster.current = { key: titleKey, url: animeQuery.data.posterUrl };
  const anime = useMemo(
    () => withKnownPoster(animeQuery.data, knownPoster.current?.key === titleKey ? knownPoster.current.url : null),
    [animeQuery.data, titleKey],
  );
  useTitleExtras(sourceId, animeId, anime);
  // The desktop backdrop of a title without wide art is a flat tint of its poster's color, like its
  // header (see Overview): the same query, so this asks nothing more.
  const titleArt = useTitleLogo(sourceId, animeId, true);
  const flatBackdrop = !isMobile && !titleArt.pending && !titleArt.logo?.background;
  const flatTint = usePosterTint(flatBackdrop ? anime?.posterUrl : null);
  const groups = groupsQuery.data ?? [];
  const activeGroup = groups.find((g) => g.id === requestedGroupId) ?? groups[0];
  const setActiveGroupId = (id: string) => navigate({ to: "/anime/$sourceId/$animeId", params: { sourceId, animeId }, search: { group: id }, replace: true });
  const continueTarget = resolveContinue(activeGroup, progressByEpisode, t);
  const episodesNewestFirst = useUiStore((s) => s.episodesNewestFirst);
  const setEpisodesNewestFirst = useUiStore((s) => s.setEpisodesNewestFirst);
  // A view that no longer exists (a saved "compact") reads as the default.
  const episodesView = useUiStore((s) => (s.episodesView === "list" ? "list" : "tiles"));
  const setEpisodesView = useUiStore((s) => s.setEpisodesView);
  // Phone: the list starts folded (see foldEpisodes) - a long show is otherwise a screen of rows
  // between the overview and everything under it.
  const [episodesExpanded, setEpisodesExpanded] = useState(false);
  useEffect(() => setEpisodesExpanded(false), [sourceId, animeId, requestedGroupId]);
  const orderedEpisodes = activeGroup ? orderEpisodes(activeGroup.episodes, episodesNewestFirst) : [];
  const picking = useEpisodePicking({ sourceId, animeId, requestedGroupId, orderedEpisodes, downloads, downloadedEpisodeIds, watchedEpisodeIds });
  const { selecting, stopSelecting } = picking;

  // Mirrors Android's DetailsUiModel: franchiseAnime (a source's own "Season 1, Season 2, Movie,
  // ..." sequence) and relatedAnime (prequels/sequels/side-stories) render as one merged section
  // rather than two, with the currently-viewed title spliced in at the front if the source didn't
  // already include a self-reference - similarAnime is a separate "you might also like" section
  // that excludes anything already shown as related (and the title itself).
  const related = anime
    ? (() => {
        const merged = dedupeById([...(anime.franchiseAnime ?? []), ...(anime.relatedAnime ?? [])]);
        if (merged.length === 0 || merged.some((r) => r.id === animeId)) return merged;
        return [{ id: animeId, title: animeTitle(anime), posterUrl: anime.posterUrl, type: anime.type, year: anime.year, episodeCount: anime.availableEpisodeCount, status: anime.status }, ...merged];
      })()
    : [];
  const relatedIds = new Set(related.map((r) => r.id));
  // A still the site won't serve (gone, or refused) leaves the row instead of a broken-image box.
  const [failedScreenshots, setFailedScreenshots] = useState<ReadonlySet<string>>(() => new Set());
  const screenshots = useMemo(
    () => [...new Set((anime?.screenshots ?? []).filter((url) => typeof url === "string" && url && !failedScreenshots.has(url)))],
    [anime?.screenshots, failedScreenshots],
  );
  const similar = anime ? dedupeById(anime.similarAnime ?? []).filter((r) => r.id !== animeId && !relatedIds.has(r.id)) : [];

  const libraryEntry = libraryQuery.data?.find((e) => e.sourceId === sourceId && e.animeId === animeId);
  const setLibraryCategory = async (category: LibraryCategory) => {
    if (!anime) return;
    await hibiki.library.upsert({ sourceId, animeId, category, addedAt: libraryEntry?.addedAt ?? Date.now(), anime });
    queryClient.invalidateQueries({ queryKey: ["library"] });
  };
  const removeFromLibrary = async () => {
    await hibiki.library.remove(sourceId, animeId);
    queryClient.invalidateQueries({ queryKey: ["library"] });
  };

  // `isolate` forces this page to establish its own CSS stacking context - without it,
  // `position: relative` alone does NOT create one (only position+z-index, opacity<1, transform,
  // isolation, etc. do), so the backdrop's `-z-10` below would fall through to the nearest
  // ancestor that DOES establish one instead, letting an opaque wrapper further up paint over it
  // entirely regardless of DOM nesting or its own opacity (this bit the Overview-only backdrop
  // this replaces - see the fix history). `fixed` (rather than sizing to the page's own scroll
  // height) keeps it pinned to the viewport as the page scrolls, the same "always-there" backdrop
  // treatment as Netflix/Steam-style detail pages, instead of just being the top hero banner.
  //
  // `top-10` (not `inset-0`) keeps it clear of the custom title bar (see TitleBar.tsx, h-10) -
  // `filter: blur()` promotes an element to its own GPU compositing layer, which this app has
  // already hit once before (see TitleBar.tsx's own comment on why its filter panel is portaled):
  // such a layer can end up compositing above content with a nominally higher z-index regardless
  // of what CSS z-index/isolation say it should do, so covering the title bar's own screen area at
  // all - even nominally "behind" it - reliably blanked out its icon/home/back/forward/search.
  // Not `bg-app-bg` (unlike every other page's own root) - this page's text (Overview's title,
  // genres, the episode grid, ...) is all hardcoded light-on-dark rather than the usual bg/text
  // tokens, a deliberate holdover from when the blurred-poster backdrop below made it permanently
  // dark regardless of the app's own light/dark toggle. bg-app-bg's color follows that toggle, so
  // swapping to it here while keeping the hardcoded text would silently break light mode's
  // contrast the moment a background theme also happens to be on. A flat, theme-independent dark
  // tint keeps that existing contrast intact while still letting the gradient show through it.
  return <div className={cn("relative isolate min-h-full pb-16 mobile:pb-6", backgroundTheme && "bg-black/70 mobile:bg-transparent")}>
    {/* The phone's version of the backdrop: the poster across the top of the page, under the status
        bar, scrolling away with it - plus the way back and out, floating over it. */}
    {isMobile && <MobileTitleChrome
      posterUrl={anime?.posterUrl}
      backdropUrl={titleArt.logo?.background ?? null}
      logoUrl={titleArt.logo?.url ?? null}
      siteUrl={anime ? anime.pageUrl || source?.website : undefined}
      bell={anime ? <NewEpisodesBell sourceId={sourceId} animeId={animeId} ongoing={anime.status === "ongoing" || /^announce/i.test(anime.status ?? "")} inWatching={libraryEntry?.category === "watching"} /> : null}
    />}
    {/* Skipped entirely once a background theme is active (see the comment on `backgroundTheme`
        above) - the flat tint above takes over instead. */}
    {!backgroundTheme && !isMobile && (
      // `left: var(--sidebar-width)`, not `inset-x-0` - this used to run full window width behind
      // the sidebar too, which didn't matter while the sidebar was always fully opaque, but once it
      // can go translucent (the "app background" theme, see lib/theme.ts) this poster-tinted
      // backdrop started visibly bleeding through it - a per-page effect discoloring the nav
      // differently depending on which page happened to be open. Stopping exactly at the sidebar's
      // own current (possibly user-resized) width, kept in sync via that CSS var (see Sidebar.tsx),
      // keeps this confined to the content area it's actually painted behind.
      <div className="fixed bottom-0 right-0 top-10 -z-10 overflow-hidden bg-bg" style={{ left: "var(--sidebar-width, 236px)" }}>
        {/* Held back with the rest of the page: this backdrop is the poster, blurred, so painting
            the source's while a skeleton stands in front of it would change the whole page's tint
            the moment the real one arrives. */}
        {flatBackdrop && flatTint && <div className="absolute inset-0" style={{ backgroundImage: `radial-gradient(ellipse 80% 70% at 75% 20%, rgb(${flatTint.join(" ")} / .16), transparent 80%)` }} />}
        {anime?.posterUrl && !flatBackdrop && <>
          <PosterImage src={anime.posterUrl} alt="" className="h-full w-full scale-110 object-cover opacity-30 blur-2xl dark:opacity-60" />
          {/* Reads --color-bg straight off the root element (see globals.css) rather than a
              hardcoded hex, same trick as ContinueWatchingRow's own PAGE_BG - so this scrim keeps
              matching the page's real background through the light/dark toggle instead of staying
              permanently dark underneath text that's now theme-aware too. */}
          <div className="absolute inset-0" style={{ backgroundImage: [
            "linear-gradient(180deg, rgb(var(--color-bg)) 0px, transparent 96px)",
            "linear-gradient(0deg, rgb(var(--color-bg)) 0px, transparent 160px)",
            "linear-gradient(90deg, rgb(var(--color-bg) / .7) 0%, rgb(var(--color-bg) / .15) 50%, rgb(var(--color-bg) / .7) 100%)",
          ].join(", ") }} />
        </>}
      </div>
    )}
    {animeQuery.isLoading && <DetailSkeleton />}
    {animeQuery.isError && <div className="p-8"><ErrorBanner message={(animeQuery.error as Error).message} /></div>}
    {anime && <>
      <Overview anime={anime} libraryCategory={libraryEntry?.category ?? null} onSetLibraryCategory={setLibraryCategory} onRemoveFromLibrary={removeFromLibrary} onPosterClick={() => setPosterPreviewOpen(true)} continueTarget={continueTarget ? { groupId: activeGroup!.id, episodeId: continueTarget.episode.id, label: continueTarget.label } : undefined} sourceId={sourceId} animeId={animeId} source={source} related={related} />
      <EpisodesSection
        sourceId={sourceId}
        animeId={animeId}
        groups={groups}
        activeGroup={activeGroup}
        groupsQuery={groupsQuery}
        setActiveGroupId={setActiveGroupId}
        continueTarget={continueTarget}
        progressByEpisode={progressByEpisode}
        invalidateProgress={invalidateProgress}
        downloads={downloads}
        downloadedEpisodeIds={downloadedEpisodeIds}
        episodesView={episodesView}
        setEpisodesView={setEpisodesView}
        episodesNewestFirst={episodesNewestFirst}
        setEpisodesNewestFirst={setEpisodesNewestFirst}
        episodesExpanded={episodesExpanded}
        setEpisodesExpanded={setEpisodesExpanded}
        picking={picking}
        orderedEpisodes={orderedEpisodes}
        setDownloadEpisode={setDownloadEpisode}
      />
      {screenshots.length > 0 && <ScreenshotsSection screenshots={screenshots} setScreenshotPreview={setScreenshotPreview} setFailedScreenshots={setFailedScreenshots} />}
      {anime && <TitleAbout anime={anime} sourceId={sourceId} animeId={animeId} />}
      <div className="px-8 pt-10 mobile:px-4 mobile:pt-8">
        <TitleStrip
          items={similar}
          sourceId={sourceId}
          heading={<h2 className="mb-4 text-xl font-bold tracking-[-.02em] text-text mobile:mb-3 mobile:text-lg">{t("detail.similarTitles")}</h2>}
        />
      </div>
      {/* Last on the page, and only for a source that has them: comments are the one section here
          that is about the site rather than about the title. */}
      {source && <CommentsSection source={source} animeId={animeId} />}
      {/* The phone keeps the page's one main action pinned under the thumb, where the tab bar sits on
          other screens. */}
      {/* Portaled out of the page, as are the round buttons at the top (MobileTitleChrome): a page
          transition moves the page's box, which carries fixed children along with it - they blinked
          out and back on every switch between titles. */}
      {isMobile && selecting && activeGroup && <MobilePickerBar picking={picking} orderedEpisodes={orderedEpisodes} setDownloadEpisode={setDownloadEpisode} />}
      {isMobile && !selecting && <MobileActionBar sourceId={sourceId} animeId={animeId} libraryEntry={libraryEntry} setLibraryCategory={setLibraryCategory} removeFromLibrary={removeFromLibrary} continueTarget={continueTarget} activeGroup={activeGroup} />}
      <AnimatePresence>
        {downloadEpisode && (
          <DownloadDialog
            key={downloadEpisode === "all" ? "all" : Array.isArray(downloadEpisode) ? "picked" : downloadEpisode.id}
            sourceId={sourceId}
            animeId={animeId}
            animeTitle={animeTitle(anime)}
            posterUrl={anime.posterUrl ?? null}
            episode={downloadEpisode === "all" || Array.isArray(downloadEpisode) ? null : downloadEpisode}
            picked={Array.isArray(downloadEpisode) ? downloadEpisode : null}
            groups={groups}
            defaultGroupId={activeGroup?.id ?? groups[0]?.id ?? ""}
            downloadedIds={downloadedEpisodeIds}
            watchedIds={watchedEpisodeIds}
            onClose={() => setDownloadEpisode(null)}
            onStarted={() => { if (Array.isArray(downloadEpisode)) stopSelecting(); }}
          />
        )}
      </AnimatePresence>
      <AnimatePresence>
        {screenshotPreview && <PosterPreview key={screenshotPreview} posterUrl={screenshotPreview} title={animeTitle(anime)} onClose={() => setScreenshotPreview(null)} />}
        {posterPreviewOpen && anime.posterUrl && <PosterPreview key={`${sourceId}:${animeId}`} posterUrl={anime.posterUrl} title={animeTitle(anime)} onClose={() => setPosterPreviewOpen(false)} />}
      </AnimatePresence>
    </>}
  </div>;
}
