import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { warmPlaybackOrigins } from "@/lib/preconnect";
import { createFileRoute, useElementScrollRestoration, useNavigate } from "@tanstack/react-router";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useTranslation } from "react-i18next";
import { AnimatePresence } from "motion/react";
import { CommentsSection } from "@/components/CommentsSection";
import { hibiki } from "@/lib/hibiki";
import { withKnownPoster } from "@/lib/listedTitles";
import { usePendingGroup, usePlaybackGroups } from "@/lib/playbackGroups";
import { EPISODES_FRESH_MS, titleQueryOptions } from "@/lib/titleQuery";
import { useNearViewport } from "@/lib/useNearViewport";
import { useTitleExtras } from "@/lib/titleExtras";
import { animeTitle } from "@/components/AnimeCard";
import { cn } from "@/lib/cn";
import { isMobile } from "@/lib/mobile";
import { useUiStore } from "@/stores/uiStore";
import { useTitleLogo } from "@/lib/titleLogo";
import { useFilledTitle } from "@/lib/titleSupplements";
import { usePosterTint } from "@/lib/posterTint";
import type { Episode, LibraryCategory } from "@shared/types";
import { resolveContinue } from "@/features/title/continue";
import { DownloadDialog } from "@/features/title/download/DownloadDialog";
import { useTitleDownloads } from "@/features/title/download/useTitleDownloads";
import { orderEpisodes } from "@/features/title/episodes/episodeOrder";
import { EpisodesSection } from "@/features/title/episodes/EpisodesSection";
import { isSingleFilm } from "@/features/title/episodes/film";
import { GroupDropdown } from "@/components/GroupDropdown";
import { FilmDownloadButton } from "@/features/title/episodes/FilmDownloadButton";
import { MobilePickerBar } from "@/features/title/episodes/PickerBars";
import { useEpisodePicking } from "@/features/title/episodes/useEpisodePicking";
import { clock } from "@/features/watch/clock";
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

const NO_EPISODES: Episode[] = [];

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
  // The comments' floating field is on screen: on the phone it takes the pinned buttons' place.
  const [atComments, setAtComments] = useState(false);
  const [posterPreviewOpen, setPosterPreviewOpen] = useState(false);
  // A page that opens at its top builds its comments a render later (see CommentsSection). One the
  // router is about to scroll (come back to) needs them there at once: the scroll may land among them.
  const restoredScroll = useElementScrollRestoration({ id: "app-main" });
  const deferComments = !restoredScroll?.scrollY;
  const [screenshotPreview, setScreenshotPreview] = useState<string | null>(null);
  const queryClient = useQueryClient();

  // The preview belongs to this exact title. A parameter-only route change can keep the detail
  // component mounted, so do not let a poster from the previous title linger above the new page.
  useEffect(() => {
    setPosterPreviewOpen(false);
    setScreenshotPreview(null);
  }, [sourceId, animeId]);
  const animeQuery = useQuery(titleQueryOptions(queryClient, sourceId, animeId));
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
  const titleArt = useTitleLogo(sourceId, animeId, isMobile || !!anime);
  // For showing only: what goes to the library below is `anime`, the source's own.
  const shown = useFilledTitle(sourceId, animeId, anime, `${animeQuery.dataUpdatedAt}/${titleArt.pending}`);
  // The desktop page takes a little of its poster's colour. A flat one: the poster itself, blurred, came
  // out as muddy blotches under the episodes.
  const tint = usePosterTint(isMobile || backgroundTheme ? null : anime?.posterUrl);
  const groups = groupsQuery.data ?? [];
  const openGroup = usePendingGroup(sourceId, animeId, groups.find((g) => g.id === requestedGroupId) ?? groups[0], EPISODES_FRESH_MS);
  const activeGroup = openGroup.group;
  const setActiveGroupId = (id: string) => navigate({ to: "/anime/$sourceId/$animeId", params: { sourceId, animeId }, search: { group: id }, replace: true });
  const continueTarget = resolveContinue(activeGroup, progressByEpisode, t);
  const lastProgress = [...progressByEpisode.values()].sort((a, b) => b.updatedAt - a.updatedAt)[0];
  const lastGroup = lastProgress?.groupId && !lastProgress.watched && lastProgress.groupId !== activeGroup?.id
    ? groups.find((item) => item.id === lastProgress.groupId) : undefined;
  const lastEpisode = lastGroup && lastProgress && (lastGroup.episodes.find((item) => item.id === lastProgress.episodeId)
    ?? (lastGroup.pending ? { id: lastProgress.episodeId, number: lastProgress.episodeNumber } : undefined));
  const resume = lastGroup && lastEpisode && lastProgress ? {
    episode: lastEpisode,
    label: `${t("detail.continueNext", { number: lastEpisode.number })} · ${lastGroup.title} · ${clock(lastProgress.positionMs)}`,
  } : continueTarget;
  const resumeGroup = lastEpisode ? lastGroup : activeGroup;
  // Nothing to list for a film; while its dubs are asked for, the Watch button says so.
  const film = !groupsQuery.isError && !openGroup.error && (groups.length > 0 || groupsQuery.isLoading) && isSingleFilm(shown, animeId, groups);
  const episodesNewestFirst = useUiStore((s) => s.episodesNewestFirst);
  const setEpisodesNewestFirst = useUiStore((s) => s.setEpisodesNewestFirst);
  // A view that no longer exists (a saved "compact") reads as the default.
  const episodesView = useUiStore((s) => (s.episodesView === "list" ? "list" : "tiles"));
  const setEpisodesView = useUiStore((s) => s.setEpisodesView);
  // Phone: the list starts folded (see foldEpisodes) - a long show is otherwise a screen of rows
  // between the overview and everything under it.
  const [episodesExpanded, setEpisodesExpanded] = useState(false);
  useEffect(() => setEpisodesExpanded(false), [sourceId, animeId, requestedGroupId]);
  const groupEpisodes = activeGroup?.episodes;
  const orderedEpisodes = useMemo(
    () => groupEpisodes ? orderEpisodes(groupEpisodes, episodesNewestFirst) : NO_EPISODES,
    [groupEpisodes, episodesNewestFirst],
  );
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
        return [{ id: animeId, title: animeTitle(anime), posterUrl: anime.posterUrl ?? null, type: anime.type ?? null, year: anime.year ?? null, episodeCount: anime.availableEpisodeCount ?? null, status: anime.status ?? null }, ...merged];
      })()
    : [];
  const relatedIds = new Set(related.map((r) => r.id));
  // A still the site won't serve (gone, or refused) leaves the row instead of a broken-image box.
  const [failedScreenshots, setFailedScreenshots] = useState<ReadonlySet<string>>(() => new Set());
  const screenshots = useMemo(
    () => [...new Set((anime?.screenshots ?? []).filter((url) => typeof url === "string" && url && !failedScreenshots.has(url)))],
    [anime?.screenshots, failedScreenshots],
  );
  const screenshotIndex = screenshotPreview ? screenshots.indexOf(screenshotPreview) : -1;
  const similar = anime ? dedupeById(anime.similarAnime ?? []).filter((r) => r.id !== animeId && !relatedIds.has(r.id)) : [];

  const libraryEntry = libraryQuery.data?.find((e) => e.sourceId === sourceId && e.animeId === animeId);
  const libraryMutation = useMutation({
    mutationFn: async (category: LibraryCategory | null) => {
      if (category === null) {
        await hibiki.library.remove(sourceId, animeId);
      } else if (anime) {
        await hibiki.library.upsert({ sourceId, animeId, category, addedAt: libraryEntry?.addedAt ?? Date.now(), anime });
      }
    },
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ["library"] }),
  });
  const setLibraryCategory = (category: LibraryCategory) => libraryMutation.mutate(category);
  const removeFromLibrary = () => libraryMutation.mutate(null);

  const bell = anime && (
    <NewEpisodesBell
      sourceId={sourceId}
      animeId={animeId}
      groupId={activeGroup?.id ?? null}
      ongoing={anime.status === "ongoing" || /^announce/i.test(anime.status ?? "")}
      inWatching={libraryEntry?.category === "watching"}
      variant={isMobile ? "floating" : "glass"}
    />
  );

  const filmEpisode = film ? activeGroup?.episodes[0] : undefined;
  const filmDownload = filmEpisode && (
    <FilmDownloadButton
      sourceId={sourceId}
      animeId={animeId}
      film={filmEpisode}
      download={downloads[filmEpisode.id]}
      downloaded={downloadedEpisodeIds.has(filmEpisode.id)}
      onDownload={() => setDownloadEpisode(filmEpisode)}
    />
  );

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
      posterVariants={anime?.posterVariants}
      themedBackground={!!backgroundTheme}
      backdropUrl={titleArt.logo?.background ?? anime?.backdropUrl ?? null}
      logoUrl={titleArt.logo?.url ?? null}
      siteUrl={anime ? anime.pageUrl || source?.website : undefined}
      bell={bell}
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
        {tint && <div className="absolute inset-0" style={{ backgroundImage: `radial-gradient(ellipse 90% 80% at 75% 10%, rgb(${tint.join(" ")} / .2), transparent 80%)` }} />}
      </div>
    )}
    {animeQuery.isLoading && <DetailSkeleton />}
    {animeQuery.isError && <div className="p-8"><ErrorBanner message={(animeQuery.error as Error).message} /></div>}
    {libraryMutation.isError && <div className="p-8"><ErrorBanner message={libraryMutation.error.message} /></div>}
    {anime && <>
      <Overview anime={shown ?? anime} logo={titleArt.logo} libraryCategory={libraryEntry?.category ?? null} onSetLibraryCategory={setLibraryCategory} onRemoveFromLibrary={removeFromLibrary} onPosterClick={() => setPosterPreviewOpen(true)} continueTarget={resume && resumeGroup ? { groupId: resumeGroup.id, episodeId: resume.episode.id, label: resume.label } : undefined} episodesLoading={groupsQuery.isLoading} sourceId={sourceId} animeId={animeId} source={source} related={related} bell={bell} download={filmDownload} />
      {/* A film has no episode list: only its dubs, when there is a choice. `relative`, as the list is: painted
          after the header's layer, not under its dark wash. */}
      {film ? activeGroup && groups.length > 1 && <div className="relative px-(--page-pad-x) pt-6 mobile:px-4 mobile:pt-5"><GroupDropdown groups={groups} activeGroupId={activeGroup.id} onSelect={setActiveGroupId} align="left" /></div> : <EpisodesSection
        restoreScroll={!deferComments}
        sourceId={sourceId}
        animeId={animeId}
        groups={groups}
        activeGroup={activeGroup}
        groupsQuery={groupsQuery}
        groupLoading={openGroup.loading}
        groupError={openGroup.error}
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
        animeTitle={animeTitle(anime)}
        posterUrl={anime.posterUrl ?? null}
      />}
      <TitleMore key={titleKey} restoreScroll={!deferComments}>
        {screenshots.length > 0 && <ScreenshotsSection screenshots={screenshots} setScreenshotPreview={setScreenshotPreview} setFailedScreenshots={setFailedScreenshots} />}
        {similar.length > 0 && <div className="px-(--page-pad-x) pt-10 mobile:px-4 mobile:pt-8">
          <TitleStrip
            items={similar}
            sourceId={sourceId}
            heading={<h2 className="mb-4 text-xl font-bold tracking-[-.02em] text-text mobile:mb-3 mobile:text-lg">{t("detail.similarTitles")}</h2>}
          />
        </div>}
        {source && <CommentsSection source={source} animeId={animeId} fieldHidden={selecting} onFieldShown={setAtComments} deferList={deferComments} />}
      </TitleMore>
      {/* The phone keeps the page's one main action pinned under the thumb, where the tab bar sits on
          other screens. */}
      {/* Portaled out of the page, as are the round buttons at the top (MobileTitleChrome): a page
          transition moves the page's box, which carries fixed children along with it - they blinked
          out and back on every switch between titles. */}
      {isMobile && selecting && activeGroup && <MobilePickerBar picking={picking} orderedEpisodes={orderedEpisodes} setDownloadEpisode={setDownloadEpisode} />}
      {isMobile && !selecting && <MobileActionBar sourceId={sourceId} animeId={animeId} libraryEntry={libraryEntry} setLibraryCategory={setLibraryCategory} removeFromLibrary={removeFromLibrary} continueTarget={resume} activeGroup={resumeGroup} episodesLoading={groupsQuery.isLoading} hidden={atComments} download={filmDownload} />}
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
        {screenshotPreview && <PosterPreview key="screenshot" posterUrl={screenshotPreview} title={animeTitle(anime)} onClose={() => setScreenshotPreview(null)} onPrev={screenshotIndex > 0 ? () => setScreenshotPreview(screenshots[screenshotIndex - 1]) : undefined} onNext={screenshotIndex >= 0 && screenshotIndex < screenshots.length - 1 ? () => setScreenshotPreview(screenshots[screenshotIndex + 1]) : undefined} />}
        {posterPreviewOpen && anime.posterUrl && <PosterPreview key={`${sourceId}:${animeId}`} posterUrl={anime.posterUrl} title={animeTitle(anime)} onClose={() => setPosterPreviewOpen(false)} />}
      </AnimatePresence>
    </>}
  </div>;
}

function TitleMore({ restoreScroll, children }: { restoreScroll: boolean; children: ReactNode }) {
  const [ref, near] = useNearViewport<HTMLDivElement>();
  // On back/forward the scroll box needs its real content as soon as it mounts.
  // `relative` for the same reason as EpisodesSection: painted after the header's layer, whose dark wash
  // reaches down here when there are few episodes.
  return <div ref={ref} className="relative min-h-px">{(restoreScroll || near) && children}</div>;
}
