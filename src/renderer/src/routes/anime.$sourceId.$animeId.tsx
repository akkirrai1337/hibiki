import { useEffect, useMemo, useRef, useState } from "react";
import { warmPlaybackOrigins } from "@/lib/preconnect";
import { createPortal } from "react-dom";
import { createFileRoute, Link, useNavigate, useRouter } from "@tanstack/react-router";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useTranslation } from "react-i18next";
import type { TFunction } from "i18next";
import { AnimatePresence, motion, useIsPresent } from "motion/react";
import * as ContextMenu from "@radix-ui/react-context-menu";
import { ArrowDown01, ArrowDown10, ArrowLeft, ArrowUpDown, Bell, BellOff, Captions, Sparkles, LayoutGrid, List, Mic, Play, Bookmark, Check, ChevronDown, Clock, Download, Eraser, ExternalLink, Eye, Heart, Pause, Trash2, TriangleAlert, X } from "lucide-react";
import { CommentsSection } from "@/components/CommentsSection";
import { CloudflareCheckButton, useCloudflareText } from "@/components/CloudflareCheck";
import { cloudflareCheckOf } from "@shared/cloudflare";
import { RatingButton, SourceRatings } from "@/components/RatingButton";
import { TrackerLinkButton } from "@/components/TrackerLinkButton";
import { useRecommendationReason } from "@/lib/recommendations";
import { hibiki } from "@/lib/hibiki";
import { useNewEpisodesPrefs } from "@/lib/newEpisodes";
import { findListedTitle, withKnownPoster } from "@/lib/listedTitles";
import { usePlaybackGroups } from "@/lib/playbackGroups";
import { useTitleExtras } from "@/lib/titleExtras";
import { isGenericDubTitle } from "@/lib/dubTitle";
import { animeTitle } from "@/components/AnimeCard";
import { GenreChip } from "@/components/GenreChip";
import { GroupDropdown } from "@/components/GroupDropdown";
import { SelectDropdown } from "@/components/SelectDropdown";
import { HorizontalScrollRow } from "@/components/HorizontalScrollRow";
import { SmoothImage } from "@/components/SmoothImage";
import { PosterImage } from "@/components/PosterImage";
import { originalOfResizedImage } from "@/lib/imageProxy";
import { cn } from "@/lib/cn";
import { isMobile, useBackHandler } from "@/lib/mobile";
import { BottomSheet, SheetOption } from "@/components/BottomSheet";
import { ASSIGNABLE_LIBRARY_CATEGORIES, LIBRARY_CATEGORY_ICONS, LIBRARY_CATEGORY_LABEL_KEYS } from "@/lib/libraryCategories";
import { STATUS_ID_ALIASES } from "@/lib/searchFilters";
import { episodeFavoriteKey, useEpisodeFavoritesStore } from "@/stores/episodeFavoritesStore";
import { useUiStore } from "@/stores/uiStore";
import { useNetworkPrefsStore } from "@/stores/networkPrefsStore";
import { isCellular } from "@/lib/connectionQuality";
import { resizedBackdropUrl, resizedLogoUrl, useTitleLogo } from "@/lib/titleLogo";
import { flyToDownloads } from "@/lib/downloadFly";
import { usePosterTint } from "@/lib/posterTint";
import type { AnimeTitle, DownloadProgress, Episode, LibraryCategory, PlaybackGroup, PlayerLink, RelatedAnimeTitle, SourceInfo, WatchProgress } from "@shared/types";

// How long a terminal download state (done/error/unsupported) stays shown on the chip before it
// reverts back to the normal play affordance - long enough to actually read, short enough not to
// linger as stale-looking state on a chip you've since moved on from.
const DOWNLOAD_RESULT_DISPLAY_MS = 4000;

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

interface ContinueTarget {
  episode: Episode;
  label: string;
}

/** Picks what the "Watch"/"Continue" button should point to, given saved progress. */
function resolveContinue(group: PlaybackGroup | undefined, progressByEpisode: Map<string, WatchProgress>, t: TFunction): ContinueTarget | null {
  if (!group || group.episodes.length === 0) return null;
  const withProgress = group.episodes.map((ep) => ({ ep, progress: progressByEpisode.get(ep.id) }));

  const inProgress = withProgress
    .filter((x) => x.progress && !x.progress.watched)
    .sort((a, b) => b.progress!.updatedAt - a.progress!.updatedAt)[0];
  if (inProgress) {
    const remainingMs = Math.max(0, inProgress.progress!.durationMs - inProgress.progress!.positionMs);
    const minutes = Math.round(remainingMs / 60000);
    return { episode: inProgress.ep, label: minutes > 0 ? t("detail.continueRemaining", { minutes }) : t("detail.continueLessThanMinute") };
  }

  const anyWatched = withProgress.some((x) => x.progress?.watched);
  const nextUnwatched = withProgress.find((x) => !x.progress?.watched);
  if (nextUnwatched) return { episode: nextUnwatched.ep, label: anyWatched ? t("detail.continueNext", { number: nextUnwatched.ep.number }) : t("detail.watch") };

  return { episode: withProgress[0].ep, label: t("detail.rewatch") };
}

/** Mirrors Android's next-episode countdown on the title page: today/tomorrow/"in N days"/a date. */
function formatNextEpisode(epochMs: number, t: TFunction, locale: string): string {
  // Calendar-day difference, not a raw ms/86400000 divide - a source only ever knows the *day* an
  // episode airs (not the hour), so comparing actual calendar dates is what keeps "today" reading
  // as "today" all day long instead of flipping to "tomorrow" once less than 24h of wall-clock
  // time happens to remain, or dropping out of the "future" check entirely once its clock ticks
  // past midnight on the day itself.
  const target = new Date(epochMs);
  const now = new Date();
  const days = Math.round(
    (Date.UTC(target.getFullYear(), target.getMonth(), target.getDate()) - Date.UTC(now.getFullYear(), now.getMonth(), now.getDate())) / 86_400_000,
  );
  if (days <= 0) return t("detail.nextEpisodeToday");
  if (days === 1) return t("detail.nextEpisodeTomorrow");
  if (days < 7) return t("detail.nextEpisodeInDays", { count: days });
  return t("detail.nextEpisodeOn", { date: target.toLocaleDateString(locale, { day: "numeric", month: "short" }) });
}

/** True unless `epochMs` is a calendar day strictly before today - i.e. "still worth showing". */
function isUpcomingDay(epochMs: number): boolean {
  const target = new Date(epochMs);
  const now = new Date();
  return Date.UTC(target.getFullYear(), target.getMonth(), target.getDate()) >= Date.UTC(now.getFullYear(), now.getMonth(), now.getDate());
}

function dedupeById<T extends { id: string }>(items: T[]): T[] {
  const seen = new Set<string>();
  return items.filter((item) => (seen.has(item.id) ? false : (seen.add(item.id), true)));
}

// Same "6 full + a peek of the 7th" ratio the old hand-rolled version used (60px = 6 gaps of
// gap-2.5/0.625rem, for a row that shows 7 cards' worth of width) - just expressed as a plain
// Tailwind width class, like HorizontalScrollRow's other callers, instead of a CSS custom property.
const RELATED_CARD_WIDTH_CLASSES = "w-[calc((100%-6*0.625rem)/6.2)] mobile:w-[30vw]";

// Both "other titles" sections of this page: "Связанные тайтлы" (franchiseAnime/relatedAnime, a
// compact strip next to the watch/library actions) and "Похожие тайтлы" (similarAnime, under the
// episode list). They used to be a strip and a full AnimeCard grid, which made a page that says the
// same kind of thing twice look like it says two different kinds of thing; one arrow-scrolled row
// each reads as one page. Only the heading and the surrounding spacing differ, and the current
// title is marked in place, which only the related strip ever contains.
function TitleStrip({ items, sourceId, currentAnimeId, heading }: { items: RelatedAnimeTitle[]; sourceId: string; currentAnimeId?: string; heading: React.ReactNode }) {
  const { t } = useTranslation();
  if (items.length === 0) return null;

  return <div>
    {heading}
    <HorizontalScrollRow
      items={items}
      getKey={(item) => item.id}
      cardWidthClassName={RELATED_CARD_WIDTH_CLASSES}
      renderItem={(item) => {
        const isCurrent = item.id === currentAnimeId;
        const status = item.status ? (STATUS_ID_ALIASES[item.status] ?? item.status) : null;
        const meta = [
          item.type ? item.type.toUpperCase() : null,
          item.year ? String(item.year) : null,
          status ? t(`detail.status.${status}`, { defaultValue: status }) : null,
        ].filter(Boolean).join(" · ");
        // The name lives on the poster itself, over a gradient that is always there - not repeated
        // under it, and not something that only shows on hover; the line below it says what kind of
        // title it is, when it came out and how it stands.
        const cover = <div className="relative aspect-[2/3] w-full overflow-hidden rounded-xl bg-surface ring-1 ring-border">
          {item.posterUrl ? <SmoothImage lazy src={item.posterUrl} alt={item.title} className={cn("h-full w-full transition-transform duration-500 ease-out", isCurrent ? "opacity-50 grayscale" : "group-hover:scale-[1.05] group-hover:will-change-transform")} /> : <div className="flex h-full items-center justify-center px-3 text-center text-xs text-muted">{t("common.noPoster")}</div>}
          <div className="pointer-events-none absolute inset-x-0 bottom-0 h-3/5 bg-gradient-to-t from-black/90 via-black/55 to-transparent transition-opacity duration-300" />
          <div className="pointer-events-none absolute inset-x-0 bottom-0 p-3">
            <p className="line-clamp-3 text-[13px] font-semibold leading-snug text-white drop-shadow">{item.title}</p>
            {meta && <p className="mt-1 line-clamp-1 text-[11px] font-medium text-white/65">{meta}</p>}
          </div>
          {/* The hover frame is its own layer inside the clip, not a ring on the outside of it: drawn
              by the same box on all four sides, so it is even all the way round. */}
          <div className="pointer-events-none absolute inset-0 rounded-xl border-[1.7px] border-transparent transition-colors duration-200 group-hover:border-accent" />
          {isCurrent && <div className="absolute left-2 top-2 flex items-center gap-1 rounded-md bg-black/75 px-1.5 py-1 text-[10px] font-semibold text-white/85">
            <Eye className="h-3 w-3" strokeWidth={2.5} />
            {t("detail.relatedHere")}
          </div>}
        </div>;
        return isCurrent
          ? <div className="min-w-0" title={t("detail.relatedCurrentTitle")}>{cover}</div>
          : <Link to="/anime/$sourceId/$animeId" params={{ sourceId, animeId: item.id }} className="group block min-w-0">{cover}</Link>;
      }}
    />
  </div>;
}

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
  const progressQuery = useQuery({ queryKey: ["progress-all", sourceId, animeId], queryFn: () => hibiki.progress.listForAnime(sourceId, animeId) });

  // Same query key as the "Downloaded episodes" screen's own list - so this page's own view of
  // what's already downloaded and that screen's are always the same cache entry, not two
  // independent copies that can drift (delete something there, and this page would otherwise keep
  // showing it as downloaded until some unrelated refetch happened to catch up).
  const downloadedEpisodesQuery = useQuery({ queryKey: ["downloadedEpisodes"], queryFn: () => hibiki.downloads.list() });
  const downloadedEpisodeIds = useMemo(
    () => new Set((downloadedEpisodesQuery.data ?? []).filter((e) => e.sourceId === sourceId && e.animeId === animeId).map((e) => e.episodeId)),
    [downloadedEpisodesQuery.data, sourceId, animeId],
  );


  // This title's downloads by episodeId, not a single "current download" - more than one episode's
  // context menu can kick off a download independently, and each chip only cares about its own
  // entry here. Another title's episode can have the same id ("1", "2"... on some sources), so
  // its events are left out.
  const [downloads, setDownloads] = useState<Record<string, DownloadProgress>>({});
  useEffect(() => {
    setDownloads({});
    return hibiki.downloads.onProgress((progress) => {
      // A finished (or deleted-out-from-under-us) download changes the *persisted* set this page
      // checks against for "already downloaded" - not just the transient per-episode status below.
      if (progress.status === "done" || progress.status === "cancelled") {
        queryClient.invalidateQueries({ queryKey: ["downloadedEpisodes"] });
      }
      if (progress.sourceId !== sourceId || progress.animeId !== animeId) return;
      setDownloads((prev) => ({ ...prev, [progress.episodeId]: progress }));
      // "paused"/"queued" aren't terminal results to auto-clear after a few seconds like the
      // others below - they need to keep showing (and stay cancellable, or pausable/resumable for
      // "paused") until the user actually does one of those, or the queue actually gets to it.
      if (progress.status !== "downloading" && progress.status !== "paused" && progress.status !== "queued") {
        setTimeout(() => {
          setDownloads((prev) => {
            // Only clear it if this is still the *same* terminal result - a fresh download of the
            // same episode started (and possibly already progressing) in the meantime shouldn't
            // have its own in-flight state wiped out by this now-stale timeout.
            if (prev[progress.episodeId] !== progress) return prev;
            const next = { ...prev };
            delete next[progress.episodeId];
            return next;
          });
        }, DOWNLOAD_RESULT_DISPLAY_MS);
      }
    });
  }, [queryClient, sourceId, animeId]);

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
  const progressByEpisode = new Map((progressQuery.data ?? []).map((p) => [p.episodeId, p]));
  const watchedEpisodeIds = new Set((progressQuery.data ?? []).filter((p) => p.watched).map((p) => p.episodeId));
  // Every screen that reads this episode's progress: this page's own grid, the watch route's
  // resume position, and the "continue watching" rows the home and profile pages share.
  const invalidateProgress = (episodeId: string) => {
    queryClient.invalidateQueries({ queryKey: ["progress-all", sourceId, animeId] });
    queryClient.invalidateQueries({ queryKey: ["progress", sourceId, animeId, episodeId] });
    queryClient.invalidateQueries({ queryKey: ["recent-progress"] });
  };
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
  // Desktop: the download button turns the grid into a picker - nothing picked to start with, a click
  // picks or unpicks, Shift+click picks every episode between it and the last one clicked. Episodes
  // already downloaded or on their way can't be picked. A bar at the bottom says how many and starts them.
  const [selecting, setSelecting] = useState(false);
  const [selectedIds, setSelectedIds] = useState<ReadonlySet<string>>(() => new Set());
  const lastToggled = useRef<string | null>(null);
  const stopSelecting = () => { setSelecting(false); setSelectedIds(new Set()); lastToggled.current = null; };
  useEffect(stopSelecting, [sourceId, animeId, requestedGroupId]);
  const orderedEpisodes = activeGroup ? orderEpisodes(activeGroup.episodes, episodesNewestFirst) : [];
  const canPick = (ep: Episode) => {
    const status = downloads[ep.id]?.status;
    return !downloadedEpisodeIds.has(ep.id) && status !== "done" && status !== "downloading" && status !== "paused" && status !== "queued";
  };
  // Esc leaves the picker, as the bar's own cancel does.
  useEffect(() => {
    if (!selecting) return;
    const onKey = (e: KeyboardEvent) => { if (e.key === "Escape") stopSelecting(); };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [selecting]);
  const toggleEpisode = (ep: Episode, range: boolean) => {
    if (!canPick(ep)) return;
    const from = range && lastToggled.current ? orderedEpisodes.findIndex((e) => e.id === lastToggled.current) : -1;
    const to = orderedEpisodes.findIndex((e) => e.id === ep.id);
    setSelectedIds((previous) => {
      const next = new Set(previous);
      if (from >= 0 && to >= 0) {
        for (const e of orderedEpisodes.slice(Math.min(from, to), Math.max(from, to) + 1)) if (canPick(e)) next.add(e.id);
      } else if (next.has(ep.id)) next.delete(ep.id);
      else next.add(ep.id);
      return next;
    });
    lastToggled.current = ep.id;
  };
  const pickAll = (onlyUnwatched: boolean) => setSelectedIds(new Set(orderedEpisodes.filter((e) => canPick(e) && !(onlyUnwatched && watchedEpisodeIds.has(e.id))).map((e) => e.id)));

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
      artPending={titleArt.pending}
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
      <div className="px-8 pt-6 mobile:px-4 mobile:pt-5">
        {isMobile ? (
          // Phone: the heading with the view and order as two small icons beside it, and the dub as a
          // chip under it - controls the size of what they control, not the size of buttons.
          <div className="mb-3">
            <div className="flex items-center gap-2">
              <h2 className="flex shrink-0 items-baseline gap-2 text-lg font-bold tracking-[-.02em] text-text">
                {t("detail.episodes")}
                {activeGroup && <span className="text-sm font-semibold tabular-nums text-muted">{activeGroup.episodes.length}</span>}
              </h2>
              <div className="flex min-w-0 flex-1">
                {groups.length > 1 && <GroupDropdown groups={groups} activeGroupId={activeGroup?.id} onSelect={setActiveGroupId} />}
                {groups.length === 1 && !isGenericDubTitle(groups[0].title) && (
                  <span className="inline-flex min-w-0 max-w-full items-center gap-1.5 rounded-full bg-text/[.06] px-3 py-1.5 text-[13px] font-semibold text-muted">
                    <Mic className="h-3.5 w-3.5 shrink-0" strokeWidth={2} />
                    <span className="truncate">{groups[0].title}{groups[0].qualityLabel ? ` · ${groups[0].qualityLabel}` : ""}</span>
                  </span>
                )}
              </div>
              {activeGroup && activeGroup.episodes.length > 0 && (
                <div className="flex shrink-0 items-center">
                  {activeGroup.episodes.length > 1 && <>
                  {([["tiles", LayoutGrid], ["list", List]] as const).map(([view, Icon]) => (
                    <button key={view} onClick={() => setEpisodesView(view)} aria-label={t(`detail.episodesView.${view}`)} className={cn("flex h-8 w-8 items-center justify-center rounded-full", episodesView === view ? "bg-text/[.1] text-text" : "text-muted")}>
                      <Icon className="h-[18px] w-[18px]" strokeWidth={2} />
                    </button>
                  ))}
                  <button onClick={() => setEpisodesNewestFirst(!episodesNewestFirst)} aria-label={episodesNewestFirst ? t("detail.episodesNewestFirst") : t("detail.episodesOldestFirst")} className="flex h-8 w-8 items-center justify-center rounded-full text-muted active:bg-text/[.08]">
                    {episodesNewestFirst ? <ArrowDown10 className="h-[18px] w-[18px]" strokeWidth={2} /> : <ArrowDown01 className="h-[18px] w-[18px]" strokeWidth={2} />}
                  </button>
                  </>}
                  <button onClick={() => (selecting ? stopSelecting() : setSelecting(true))} aria-label={t("detail.downloadDialog.pick")} aria-pressed={selecting} className={cn("flex h-8 w-8 items-center justify-center rounded-full", selecting ? "bg-accent text-accent-fg" : "text-muted active:bg-text/[.08]")}>
                    <Download className="h-[18px] w-[18px]" strokeWidth={2} />
                  </button>
                </div>
              )}
            </div>
          </div>
        ) : <div className="mb-4 flex flex-wrap items-center justify-between gap-3 mobile:mb-3 mobile:gap-2">
          <h2 className="flex items-baseline gap-2 text-xl font-bold tracking-[-.02em] text-text">
            {t("detail.episodes")}
            {activeGroup && <span className="text-sm font-semibold tabular-nums text-muted">{activeGroup.episodes.length}</span>}
          </h2>
          <div className="flex items-center gap-2">
            {groups.length > 1 && <GroupDropdown groups={groups} activeGroupId={activeGroup?.id} onSelect={setActiveGroupId} align="right" />}
            {/* One dub is not a choice: named, but not something to press. */}
            {groups.length === 1 && !isGenericDubTitle(groups[0].title) && (
              <span className="flex items-center gap-2 rounded-lg bg-text/[.06] px-3.5 py-2 text-sm font-semibold text-muted">
                <Mic className="h-4 w-4" strokeWidth={2} />
                {groups[0].title}{groups[0].qualityLabel ? ` · ${groups[0].qualityLabel}` : ""}
              </span>
            )}
            {activeGroup && activeGroup.episodes.length > 1 && (
              <div className="flex rounded-lg bg-text/[.06] p-0.5">
                {([["tiles", LayoutGrid], ["list", List]] as const).map(([view, Icon]) => (
                  <button
                    key={view}
                    onClick={() => setEpisodesView(view)}
                    aria-label={t(`detail.episodesView.${view}`)}
                    title={t(`detail.episodesView.${view}`)}
                    className={cn("flex h-8 w-9 items-center justify-center rounded-md transition-colors", episodesView === view ? "bg-text/[.12] text-text" : "text-muted hover:text-text")}
                  >
                    <Icon className="h-4 w-4" strokeWidth={2} />
                  </button>
                ))}
              </div>
            )}
            {activeGroup && activeGroup.episodes.length > 1 && (
              <button
                onClick={() => setEpisodesNewestFirst(!episodesNewestFirst)}
                className="flex items-center gap-2 rounded-lg bg-text/[.06] px-3.5 py-2 text-sm font-semibold text-muted transition-colors hover:bg-text/[.1] hover:text-text"
              >
                <ArrowUpDown className="h-4 w-4" strokeWidth={2} />
                {episodesNewestFirst ? t("detail.episodesNewestFirst") : t("detail.episodesOldestFirst")}
              </button>
            )}
            {activeGroup && activeGroup.episodes.length > 0 && (
              <button
                onClick={() => (selecting ? stopSelecting() : setSelecting(true))}
                aria-label={t("detail.downloadDialog.pick")}
                title={t("detail.downloadDialog.pick")}
                aria-pressed={selecting}
                className={cn("flex h-9 w-9 items-center justify-center rounded-lg transition-colors", selecting ? "bg-accent text-accent-fg" : "bg-text/[.06] text-muted hover:bg-text/[.1] hover:text-text")}
              >
                <Download className="h-4 w-4" strokeWidth={2} />
              </button>
            )}
          </div>
        </div>}
        {groupsQuery.isLoading && <div className="text-sm text-muted">{t("detail.loadingEpisodes")}</div>}
        {groupsQuery.isError && <ErrorBanner message={(groupsQuery.error as Error).message} />}
        {groups.length === 0 && !groupsQuery.isLoading && !groupsQuery.isError && <div className="text-sm text-muted">{t("detail.noEpisodesYet")}</div>}
        {activeGroup && <div className={cn("grid gap-2.5 mobile:gap-2", episodesView === "tiles" ? "grid-cols-[repeat(auto-fill,minmax(112px,1fr))] mobile:grid-cols-[repeat(auto-fill,minmax(72px,1fr))]" : "grid-cols-[repeat(auto-fill,minmax(300px,1fr))]")}>
          {foldEpisodes(orderEpisodes(activeGroup.episodes, episodesNewestFirst), episodesView, episodesExpanded).map((ep) => (
            <EpisodeChip
              key={ep.id}
              sourceId={sourceId}
              animeId={animeId}
              groupId={activeGroup.id}
              episode={ep}
              isNext={continueTarget?.episode.id === ep.id}
              view={episodesView}
              progress={progressByEpisode.get(ep.id)}
              download={downloads[ep.id]}
              isDownloaded={downloadedEpisodeIds.has(ep.id)}
              picking={selecting ? { selected: selectedIds.has(ep.id), pickable: canPick(ep), onToggle: (range) => toggleEpisode(ep, range) } : undefined}
              onRemoveDownload={async () => {
                await hibiki.downloads.remove(sourceId, animeId, ep.id);
                queryClient.invalidateQueries({ queryKey: ["downloadedEpisodes"] });
              }}
              onDownload={() => setDownloadEpisode(ep)}
              onMarkWatched={async () => {
                const existing = progressByEpisode.get(ep.id);
                await hibiki.progress.upsert({
                  ...existing,
                  sourceId,
                  titleId: animeId,
                  episodeId: ep.id,
                  episodeNumber: ep.number,
                  groupId: activeGroup.id,
                  positionMs: existing?.positionMs ?? 0,
                  durationMs: existing?.durationMs ?? 0,
                  watched: true,
                  updatedAt: Date.now(),
                  // Nothing was played to get here. The episode counts as completed, which the
                  // upsert books on its own, but the time never happened and must not be invented.
                  watchedDeltaMs: 0,
                });
                invalidateProgress(ep.id);
              }}
              onClearProgress={async () => {
                await hibiki.progress.removeEpisode(sourceId, animeId, ep.id);
                invalidateProgress(ep.id);
              }}
            />
          ))}
        </div>}
        {selecting && activeGroup && !isMobile && createPortal(
          // Centred under the page, not the window: the sidebar's width is left out.
          <div className="pointer-events-none fixed bottom-6 left-[var(--sidebar-width,0px)] right-0 z-40 flex justify-center">
          <motion.div
            initial={{ opacity: 0, y: 16 }}
            animate={{ opacity: 1, y: 0 }}
            transition={{ type: "spring", stiffness: 500, damping: 40 }}
            className="pointer-events-auto flex items-center gap-1.5 rounded-full border border-white/10 bg-zinc-900/85 p-1.5 pl-5 text-sm text-white shadow-[0_16px_40px_rgba(0,0,0,.55)] backdrop-blur-xl"
          >
            <span className="mr-2 whitespace-nowrap font-semibold tabular-nums">
              {selectedIds.size > 0 ? t("detail.downloadDialog.picked", { count: selectedIds.size }) : <span className="font-normal text-white/60">{t("detail.downloadDialog.pickHint")}</span>}
            </span>
            {([["all", false], ["unwatched", true]] as const).map(([key, onlyUnwatched]) => (
              <button key={key} onClick={() => pickAll(onlyUnwatched)} className="h-9 whitespace-nowrap rounded-full px-3.5 font-semibold text-white/75 transition-colors hover:bg-white/10 hover:text-white">
                {t(`detail.downloadDialog.${key}`)}
              </button>
            ))}
            {selectedIds.size > 0 && (
              <button onClick={() => { setSelectedIds(new Set()); lastToggled.current = null; }} className="h-9 whitespace-nowrap rounded-full px-3.5 font-semibold text-white/75 transition-colors hover:bg-white/10 hover:text-white">
                {t("detail.downloadDialog.clearPicked")}
              </button>
            )}
            <button onClick={stopSelecting} aria-label={t("common.cancel")} title={t("common.cancel")} className="flex h-9 w-9 items-center justify-center rounded-full text-white/75 transition-colors hover:bg-white/10 hover:text-white">
              <X className="h-4 w-4" strokeWidth={2.25} />
            </button>
            <button
              disabled={selectedIds.size === 0}
              onClick={() => setDownloadEpisode(orderedEpisodes.filter((e) => selectedIds.has(e.id)).sort((a, b) => a.number - b.number))}
              className="flex h-9 items-center gap-2 whitespace-nowrap rounded-full bg-white px-4 font-bold text-black transition-opacity hover:opacity-90 disabled:opacity-40"
            >
              <Download className="h-4 w-4" strokeWidth={2.25} />
              {t("detail.downloadDialog.downloadPicked")}
            </button>
          </motion.div>
          </div>,
          document.body,
        )}
        {isMobile && activeGroup && activeGroup.episodes.length > foldedCount(episodesView) && (
          <button
            onClick={() => setEpisodesExpanded((open) => !open)}
            className="mt-2.5 flex w-full items-center justify-center gap-1.5 rounded-xl border border-text/15 bg-text/[.06] py-2.5 text-[13px] font-semibold text-text/85 active:bg-text/[.1]"
          >
            {episodesExpanded ? t("detail.relatedShowLess") : t("detail.relatedShowMore", { count: activeGroup.episodes.length - foldedCount(episodesView) })}
            <ChevronDown className={cn("h-4 w-4 transition-transform", episodesExpanded && "rotate-180")} strokeWidth={2.25} />
          </button>
        )}
      </div>
      {screenshots.length > 0 && (
        <div className="px-8 pt-10 mobile:px-4 mobile:pt-8">
          <h2 className="mb-4 text-xl font-bold tracking-[-.02em] text-text mobile:mb-3 mobile:text-lg">{t("detail.screenshots")}</h2>
          <HorizontalScrollRow
            items={screenshots}
            getKey={(url) => url}
            cardWidthClassName="w-[calc((100%-3*0.625rem)/3.3)] mobile:w-[72vw]"
            arrowAspectClassName="aspect-video"
            renderItem={(url) => (
              <button onClick={() => setScreenshotPreview(url)} className="group block w-full overflow-hidden rounded-xl bg-surface ring-1 ring-border">
                <div className="aspect-video w-full">
                  <SmoothImage
                    lazy
                    src={url}
                    alt=""
                    onError={() => setFailedScreenshots((prev) => new Set(prev).add(url))}
                    className="h-full w-full object-cover transition-transform duration-500 ease-out group-hover:scale-[1.035]"
                  />
                </div>
              </button>
            )}
          />
        </div>
      )}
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
      {isMobile && selecting && activeGroup && createPortal(
        // Picking episodes: the pinned buttons give way to what is picked and the way to download it.
        <motion.div
          initial={{ opacity: 0, y: 18 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ duration: 0.24, ease: [0.2, 0.8, 0.2, 1] }}
          className="fixed inset-x-3 z-40 rounded-[1.75rem] border border-white/10 bg-zinc-900/90 p-2 text-white shadow-[0_10px_30px_rgba(0,0,0,0.5)] backdrop-blur-xl"
          style={{ bottom: "calc(0.75rem + var(--safe-bottom))" }}
        >
          <div className="flex items-center gap-1 pl-3">
            <span className="min-w-0 flex-1 truncate text-sm font-semibold tabular-nums">
              {selectedIds.size > 0 ? t("detail.downloadDialog.picked", { count: selectedIds.size }) : <span className="font-normal text-white/60">{t("detail.downloadDialog.pickHintTouch")}</span>}
            </span>
            <button onClick={stopSelecting} aria-label={t("common.cancel")} className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full text-white/75 active:bg-white/10">
              <X className="h-[18px] w-[18px]" strokeWidth={2.25} />
            </button>
          </div>
          <div className="mt-1.5 flex items-center gap-1.5">
            {([["all", false], ["unwatched", true]] as const).map(([key, onlyUnwatched]) => (
              <button key={key} onClick={() => pickAll(onlyUnwatched)} className="h-11 shrink-0 rounded-full border border-white/15 bg-white/[.07] px-3.5 text-[13px] font-semibold text-white/85 active:bg-white/[.14]">
                {t(`detail.downloadDialog.${key}`)}
              </button>
            ))}
            <button
              disabled={selectedIds.size === 0}
              onClick={() => setDownloadEpisode(orderedEpisodes.filter((e) => selectedIds.has(e.id)).sort((a, b) => a.number - b.number))}
              className="flex h-11 min-w-0 flex-1 items-center justify-center gap-2 rounded-full bg-white px-4 text-[14px] font-bold text-black disabled:opacity-40"
            >
              <Download className="h-4 w-4 shrink-0" strokeWidth={2.25} />
              <span className="truncate">{t("detail.downloadDialog.downloadPicked")}</span>
            </button>
          </div>
        </motion.div>,
        document.body,
      )}
      {isMobile && !selecting && createPortal(
        // The page's two actions, pinned under the thumb: keep it (library), and watch. They need the
        // title, so they arrive with it - rising in rather than popping up.
        <motion.div
          initial={{ opacity: 0, y: 18 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ duration: 0.24, ease: [0.2, 0.8, 0.2, 1] }}
          className="fixed inset-x-3 z-40 flex items-center gap-2.5"
          style={{ bottom: "calc(0.75rem + var(--safe-bottom))" }}
        >
          <LibraryButton category={libraryEntry?.category ?? null} onSelect={setLibraryCategory} onRemove={removeFromLibrary} />
          {continueTarget && activeGroup ? (
            <Link
              to="/watch/$sourceId/$animeId/$groupId/$episodeId"
              params={{ sourceId, animeId, groupId: activeGroup.id, episodeId: continueTarget.episode.id }}
              className="flex h-[3.25rem] min-w-0 flex-1 items-center justify-center gap-2 rounded-full bg-white px-4 text-[15px] font-bold text-zinc-900 shadow-[0_10px_30px_rgba(0,0,0,0.5)] active:scale-[0.98]"
            >
              <Play className="ml-0.5 h-4 w-4 shrink-0 fill-current" strokeWidth={0} />
              <span className="truncate">{continueTarget.label}</span>
            </Link>
          ) : (
            <span className="flex h-[3.25rem] flex-1 items-center justify-center rounded-full bg-app-popover text-sm font-semibold text-muted shadow-[0_10px_30px_rgba(0,0,0,0.5)]">{t("detail.noEpisodes")}</span>
          )}
        </motion.div>,
        document.body,
      )}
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

const GENERIC_EPISODE_TITLE = /^(эпизод|серия|серія|episode|ep\.?)\s*\d+$/i;

/** How many episodes a folded list shows on the phone: two full rows of tiles (four across), or six rows. */
function foldedCount(view: "tiles" | "list"): number {
  return view === "tiles" ? 8 : 6;
}

/**
 * The episodes in the chosen order, by their numbers: sources list them either way round (Aniyomi
 * extensions usually newest first), so their own order says nothing. Equal numbers keep the
 * source's order.
 */
function orderEpisodes(episodes: Episode[], newestFirst: boolean): Episode[] {
  const indexed = episodes.map((episode, index) => ({ episode, index }));
  indexed.sort((a, b) => (newestFirst ? b.episode.number - a.episode.number : a.episode.number - b.episode.number) || a.index - b.index);
  return indexed.map(({ episode }) => episode);
}

/**
 * Phone only: the slice of the (already ordered) episode list shown while it is folded - its start,
 * as the order says. (It once jumped to the episode to watch next, which read as a broken sort -
 * "oldest first" opening on episode 286; that episode is the Continue button's anyway.)
 */
function foldEpisodes(episodes: Episode[], view: "tiles" | "list", expanded: boolean): Episode[] {
  const count = foldedCount(view);
  if (!isMobile || expanded || episodes.length <= count) return episodes;
  return episodes.slice(0, count);
}

function EpisodeChip({
  sourceId,
  animeId,
  groupId,
  episode,
  isNext,
  view,
  progress,
  download,
  isDownloaded,
  onDownload,
  onRemoveDownload,
  onMarkWatched,
  onClearProgress,
  picking,
}: {
  sourceId: string;
  animeId: string;
  groupId: string;
  episode: Episode;
  // Set while the grid picks episodes to download: a click then picks instead of playing.
  picking?: { selected: boolean; pickable: boolean; onToggle: (range: boolean) => void };
  // The episode "continue" leads to: where the viewer left off.
  isNext: boolean;
  view: "tiles" | "list";
  progress?: WatchProgress;
  download?: DownloadProgress;
  // Persisted (survives a reload, a re-visit, this component never having mounted before) -
  // distinct from `download`, which only ever reflects an in-flight or just-now-finished transfer
  // this browsing session actually saw happen. Without this, the context menu had no way to know
  // an episode was already downloaded and just kept offering "Download" for it every time.
  isDownloaded: boolean;
  onDownload: () => void;
  onRemoveDownload: () => void;
  onMarkWatched: () => void;
  onClearProgress: () => void;
}) {
  const { t } = useTranslation();
  const watched = progress?.watched ?? false;
  const percent = !watched && progress && progress.durationMs > 0 ? Math.min(100, (progress.positionMs / progress.durationMs) * 100) : 0;

  const favoriteKey = episodeFavoriteKey(sourceId, animeId, episode.id);
  const isFavorite = useEpisodeFavoritesStore((s) => !!s.favorites[favoriteKey]);
  const toggleFavorite = useEpisodeFavoritesStore((s) => s.toggleFavorite);

  const downloading = download?.status === "downloading";
  const paused = download?.status === "paused";
  const queued = download?.status === "queued";
  const downloadPercent = download?.percent ?? 0;
  const [menuOpen, setMenuOpen] = useState(false);
  // The big number already says "episode N", so a title that only repeats it is not worth a line.
  const subtitle = episode.title && !GENERIC_EPISODE_TITLE.test(episode.title.trim()) ? episode.title : null;

  // Both the pause button (below) and the context menu's "cancel" item are nested inside the
  // whole-card <Link> - without stopping the click here it'd also fire the Link's own navigation
  // to the watch page underneath whatever was actually clicked.
  const onTogglePause = (e: React.MouseEvent) => {
    e.preventDefault();
    e.stopPropagation();
    if (downloading) hibiki.downloads.pause(sourceId, animeId, episode.id);
    else hibiki.downloads.resume(sourceId, animeId, episode.id);
  };

  return (
    <ContextMenu.Root onOpenChange={setMenuOpen}>
      <ContextMenu.Trigger asChild disabled={!!picking}>
        <Link
          to="/watch/$sourceId/$animeId/$groupId/$episodeId"
          params={{ sourceId, animeId, groupId, episodeId: episode.id }}
          onClick={picking ? (e) => { e.preventDefault(); picking.onToggle(e.shiftKey); } : undefined}
          // Phone: a long press picks the range up to the last one tapped, as Shift+click does.
          onContextMenu={picking && isMobile ? (e) => { e.preventDefault(); picking.onToggle(true); } : undefined}
          aria-pressed={picking ? picking.selected : undefined}
          className={cn(
            "relative flex overflow-hidden rounded-xl border transition-colors",
            // Without "group" the play button and the sliding icons stay put: a click picks here.
            !picking && "group",
            picking && "select-none",
            picking && !picking.pickable && "pointer-events-none opacity-35",
            picking?.selected && "!border-accent !bg-accent/[.14] !opacity-100",
            picking?.pickable && !picking.selected && "hover:border-text/30",
            view === "tiles" ? "h-[76px] flex-col items-center justify-center px-2 text-center" : "h-[62px] items-center gap-3.5 px-3.5",
            isNext ? "border-accent/70 bg-accent/[.09]" : watched ? "border-border bg-text/[.02] opacity-60 hover:opacity-100" : "border-border bg-text/[.04] hover:border-accent/40 hover:bg-text/[.07]",
          )}
        >
          {view === "list" ? (
            <span className={cn("flex h-10 w-10 shrink-0 items-center justify-center rounded-xl text-base font-bold tabular-nums transition-colors", isNext || percent > 0 ? "bg-accent/20 text-accent-text" : "bg-text/[.07] text-text/80 group-hover:bg-accent/15 group-hover:text-accent-text")}>{episode.number}</span>
          ) : (
            // The number gives way to a play button under the pointer, in the same spot.
            <span className="relative flex h-9 w-full items-center justify-center">
              <span className={cn("text-xl font-bold leading-none tabular-nums transition-[opacity,transform] duration-200 group-hover:scale-75 group-hover:opacity-0", isNext || percent > 0 ? "text-accent-text" : watched ? "text-muted" : "text-text")}>{episode.number}</span>
              <span className="absolute flex h-9 w-9 scale-75 items-center justify-center rounded-full bg-accent text-accent-fg opacity-0 shadow-lg transition-[opacity,transform] duration-200 group-hover:scale-100 group-hover:opacity-100">
                <Play className="ml-0.5 h-4 w-4 fill-current" strokeWidth={0} />
              </span>
            </span>
          )}
          {view === "list" && (
            <span className="flex min-w-0 flex-1 flex-col text-left">
              <span className="line-clamp-1 select-text text-sm font-semibold text-text/90">{subtitle ?? t("detail.episodeFallback", { number: episode.number })}</span>
              {/* What became of it, in words: the row has room for one short line and this is the one worth having. */}
              {(watched || percent > 0 || isNext || isDownloaded || download?.status === "done") && (
                <span className="mt-0.5 line-clamp-1 text-[11px] text-muted">
                  {watched ? t("detail.episodeStatus.watched") : percent > 0 ? t("detail.episodeStatus.progress", { percent: Math.round(percent) }) : isNext ? t("detail.episodeStatus.next") : t("detail.episodeStatus.downloaded")}
                </span>
              )}
            </span>
          )}
          {/* In tiles, its own corner badge; in list, folded into the icon group below instead of
              sitting here as its own flex child - this row's gap is meant for its two or three
              real sections (number, title, icon group), not one icon on its own, which is what
              was leaving it looking oddly far from the rest. */}
          {picking?.pickable && (
            <span className={cn(
              "absolute flex h-[18px] w-[18px] items-center justify-center rounded-full border transition-colors",
              view === "tiles" ? "left-1.5 top-1.5" : "right-3.5 top-1/2 -translate-y-1/2",
              picking.selected ? "border-accent bg-accent text-accent-fg" : "border-text/35 bg-black/20",
            )}>
              {picking.selected && <Check className="h-3 w-3" strokeWidth={3} />}
            </span>
          )}
          {isFavorite && view === "tiles" && !picking && <Heart className="absolute left-1.5 top-1.5 h-3 w-3 shrink-0 fill-rose-400 text-rose-400" strokeWidth={0} />}
          <span
            className={cn(
              "flex items-center gap-1.5 transition-transform duration-200",
              view === "tiles" ? "absolute right-1.5 top-1.5 gap-1" : "shrink-0",
              // Pinned to the row's right edge same as always; on hover they just make room for
              // the play button rather than it landing on top of them or them vanishing outright.
              view === "list" && !downloading && !paused && "group-hover:-translate-x-8",
              // The pick circle takes this spot in a row.
              view === "list" && picking?.pickable && "invisible",
            )}
          >
            {isFavorite && view === "list" && <Heart className="h-3 w-3 shrink-0 fill-rose-400 text-rose-400" strokeWidth={0} />}
            {queued && <Clock className="h-3 w-3 text-muted" strokeWidth={2.25} />}
            {(download?.status === "error" || download?.status === "unsupported") && <TriangleAlert className="h-3 w-3 text-rose-400" strokeWidth={2.5} />}
            {(downloading || paused) && (
              <>
                <span className="text-[10px] font-semibold tabular-nums text-accent-text">{downloadPercent}%</span>
                <button
                  type="button"
                  onClick={onTogglePause}
                  aria-label={downloading ? t("detail.episodeMenu.pauseDownload") : t("detail.episodeMenu.resumeDownload")}
                  title={downloading ? t("detail.episodeMenu.pauseDownload") : t("detail.episodeMenu.resumeDownload")}
                  className="flex h-4 w-4 items-center justify-center rounded-full bg-accent/15 text-accent-text transition-colors hover:bg-accent/25"
                >
                  {downloading ? <Pause className="h-2.5 w-2.5 fill-current" strokeWidth={0} /> : <Play className="h-2.5 w-2.5 fill-current" strokeWidth={0} />}
                </button>
              </>
            )}
            {!downloading && !paused && (isDownloaded || download?.status === "done") && <Download className="h-3 w-3 text-emerald-400" strokeWidth={2.5} />}
            {watched && <Check className="h-3 w-3 text-muted" strokeWidth={2.5} />}
          </span>
          {/* The list's own affordance: takes the spot the icons above just made room for by
              sliding left, rather than covering them or a spot of its own further out. */}
          {view === "list" && !downloading && !paused && (
            <span className="absolute right-3.5 top-1/2 flex h-7 w-7 -translate-y-1/2 items-center justify-center rounded-full bg-accent text-accent-fg opacity-0 transition-opacity duration-200 group-hover:opacity-100">
              <Play className="h-3 w-3 fill-current" strokeWidth={0} />
            </span>
          )}
          {(downloading || paused) ? (
            <div className="absolute inset-x-0 bottom-0 h-[3px] bg-text/10"><div className={cn("h-full bg-accent transition-[width]", paused && "opacity-50")} style={{ width: `${downloadPercent}%` }} /></div>
          ) : percent > 0 ? (
            <div className="absolute inset-x-0 bottom-0 h-[3px] bg-text/10"><div className="h-full bg-accent" style={{ width: `${percent}%` }} /></div>
          ) : null}
        </Link>
      </ContextMenu.Trigger>
      <ContextMenu.Portal forceMount>
        {/* `forceMount` on both Portal and Content hands the actual mount/unmount timing to our
            own AnimatePresence instead of Radix's default (instant show/hide) - same "no `scale`"
            reasoning as the LibraryButton dropdown above (Chromium re-rasterizes scaled text at a
            slightly different subpixel size every frame), just a plain fade+slide instead. */}
        <AnimatePresence>
          {menuOpen && (
            <ContextMenu.Content asChild forceMount>
              <motion.div
                initial={{ opacity: 0, y: -4 }}
                animate={{ opacity: 1, y: 0 }}
                exit={{ opacity: 0, y: -4 }}
                transition={{ type: "spring", stiffness: 500, damping: 45 }}
                className="z-50 w-56 overflow-hidden rounded-xl border border-border bg-surface shadow-2xl"
              >
                {(downloading || paused || queued) ? (
                  <>
                    {!queued && (
                      <ContextMenu.Item
                        onSelect={() => (downloading ? hibiki.downloads.pause(sourceId, animeId, episode.id) : hibiki.downloads.resume(sourceId, animeId, episode.id))}
                        className="flex cursor-default items-center gap-2.5 px-3.5 py-2.5 text-sm text-text outline-none transition-colors data-[highlighted]:bg-text/[.06]"
                      >
                        {downloading ? <Pause className="h-4 w-4 shrink-0 text-muted" strokeWidth={2} /> : <Play className="h-4 w-4 shrink-0 text-muted" strokeWidth={2} />}
                        {(downloading ? t("detail.episodeMenu.pauseDownload") : t("detail.episodeMenu.resumeDownload"))} · {downloadPercent}%
                      </ContextMenu.Item>
                    )}
                    <ContextMenu.Item
                      onSelect={() => hibiki.downloads.cancel(sourceId, animeId, episode.id)}
                      className="flex cursor-default items-center gap-2.5 px-3.5 py-2.5 text-sm text-rose-300 outline-none transition-colors data-[highlighted]:bg-text/[.06]"
                    >
                      <X className="h-4 w-4 shrink-0" strokeWidth={2} />
                      {t("detail.episodeMenu.cancelDownload")}
                    </ContextMenu.Item>
                  </>
                ) : isDownloaded ? (
                  <ContextMenu.Item
                    onSelect={onRemoveDownload}
                    className="flex cursor-default items-center gap-2.5 px-3.5 py-2.5 text-sm text-rose-300 outline-none transition-colors data-[highlighted]:bg-text/[.06]"
                  >
                    <Trash2 className="h-4 w-4 shrink-0" strokeWidth={2} />
                    {t("detail.episodeMenu.removeDownload")}
                  </ContextMenu.Item>
                ) : (
                  <ContextMenu.Item
                    onSelect={onDownload}
                    className="flex cursor-default items-center gap-2.5 px-3.5 py-2.5 text-sm text-text outline-none transition-colors data-[highlighted]:bg-text/[.06]"
                  >
                    <Download className="h-4 w-4 shrink-0 text-muted" strokeWidth={2} />
                    {t("detail.episodeMenu.download")}
                  </ContextMenu.Item>
                )}
                <ContextMenu.Item
                  onSelect={() => toggleFavorite(favoriteKey)}
                  className="flex cursor-default items-center gap-2.5 px-3.5 py-2.5 text-sm text-text outline-none transition-colors data-[highlighted]:bg-text/[.06]"
                >
                  <Heart className={cn("h-4 w-4 shrink-0", isFavorite ? "fill-rose-400 text-rose-400" : "text-muted")} strokeWidth={2} />
                  {isFavorite ? t("detail.episodeMenu.favoriteRemove") : t("detail.episodeMenu.favoriteAdd")}
                </ContextMenu.Item>
                {/* Marking is offered only while the episode isn't already marked, and clearing
                    only while there is something to clear - an item that does nothing is worse
                    than an item that isn't there. */}
                {!watched && (
                  <ContextMenu.Item
                    onSelect={onMarkWatched}
                    className="flex cursor-default items-center gap-2.5 px-3.5 py-2.5 text-sm text-text outline-none transition-colors data-[highlighted]:bg-text/[.06]"
                  >
                    <Eye className="h-4 w-4 shrink-0 text-muted" strokeWidth={2} />
                    {t("detail.episodeMenu.markWatched")}
                  </ContextMenu.Item>
                )}
                {progress && (
                  <ContextMenu.Item
                    onSelect={onClearProgress}
                    className="flex cursor-default items-center gap-2.5 px-3.5 py-2.5 text-sm text-rose-300 outline-none transition-colors data-[highlighted]:bg-text/[.06]"
                  >
                    <Eraser className="h-4 w-4 shrink-0" strokeWidth={2} />
                    {t("detail.episodeMenu.clearProgress")}
                  </ContextMenu.Item>
                )}
              </motion.div>
            </ContextMenu.Content>
          )}
        </AnimatePresence>
      </ContextMenu.Portal>
    </ContextMenu.Root>
  );
}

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

function Overview({ anime, libraryCategory, onSetLibraryCategory, onRemoveFromLibrary, onPosterClick, continueTarget, sourceId, animeId, source, related }: { anime: AnimeTitle; libraryCategory: LibraryCategory | null; onSetLibraryCategory: (category: LibraryCategory) => void; onRemoveFromLibrary: () => void; onPosterClick: () => void; continueTarget?: { groupId: string; episodeId: string; label: string }; sourceId: string; animeId: string; source: SourceInfo | undefined; related: RelatedAnimeTitle[] }) {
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

function FranchiseStrip({ related, sourceId, animeId, className }: { related: RelatedAnimeTitle[]; sourceId: string; animeId: string; className?: string }) {
  const { t } = useTranslation();
  const scrollerRef = useRef<HTMLDivElement>(null);
  const currentRef = useRef<HTMLElement>(null);
  const hasOthers = related.some((item) => item.id !== animeId);
  // Opens on the open title, centred: set by hand, because scrollIntoView would scroll the page too.
  useEffect(() => {
    const scroller = scrollerRef.current;
    const current = currentRef.current;
    if (!scroller || !current) return;
    scroller.scrollLeft = current.offsetLeft - (scroller.clientWidth - current.clientWidth) / 2;
    updateEdges();
  }, [animeId, related.length]);
  // Desktop: a side with more covers past it fades out, so a cover cut by the edge reads as "more this
  // way" rather than as a cover cut off.
  const [edges, setEdges] = useState({ start: false, end: false });
  const updateEdges = () => {
    const scroller = scrollerRef.current;
    if (!scroller || isMobile) return;
    const start = scroller.scrollLeft > 2;
    const end = scroller.scrollLeft + scroller.clientWidth < scroller.scrollWidth - 2;
    setEdges((previous) => (previous.start === start && previous.end === end ? previous : { start, end }));
  };
  if (!hasOthers) return null;
  const edgeMask = `linear-gradient(90deg, ${edges.start ? "transparent, #000 4rem" : "#000"}, ${edges.end ? "#000 calc(100% - 4rem), transparent" : "#000"})`;

  return <div
    ref={scrollerRef}
    onScroll={updateEdges}
    style={isMobile ? undefined : { maskImage: edgeMask, WebkitMaskImage: edgeMask }}
    className={cn("no-scrollbar overflow-x-auto", isMobile ? "-mx-4 mt-4 px-4" : "px-10", className)}
  >
    <div className="flex w-max gap-2 pb-1">
      {related.map((item) => {
        const status = item.status ? (STATUS_ID_ALIASES[item.status] ?? item.status) : null;
        const meta = [item.type ? item.type.toUpperCase() : null, item.year ? String(item.year) : null, status === "announced" ? t("detail.status.announced", { defaultValue: status }) : null].filter(Boolean).join(" · ");
        const inner = <>
          <div className="aspect-[2/3] w-11 shrink-0 overflow-hidden rounded-md bg-surface">
            {item.posterUrl ? <SmoothImage lazy src={item.posterUrl} alt="" className="h-full w-full object-cover" /> : null}
          </div>
          <div className="min-w-0 flex-1 text-left">
            <p className="line-clamp-2 text-xs font-semibold leading-snug text-text">{item.title}</p>
            {meta && <p className="mt-0.5 line-clamp-1 text-[10px] text-muted">{meta}</p>}
          </div>
        </>;
        const base = "flex w-[11.5rem] shrink-0 items-center gap-2.5 rounded-xl p-1.5";
        return item.id === animeId
          ? <div key={item.id} ref={currentRef as React.RefObject<HTMLDivElement>} aria-current="true" className={cn(base, "bg-accent/15 ring-1 ring-accent/60")}>{inner}</div>
          : <Link key={item.id} to="/anime/$sourceId/$animeId" params={{ sourceId, animeId: item.id }} title={item.title} className={cn(base, "bg-text/[.04] opacity-75 ring-1 ring-border transition hover:bg-text/[.08] hover:opacity-100 focus-visible:opacity-100 focus-visible:outline-none")}>{inner}</Link>;
      })}
    </div>
  </div>;
}

// Kept in a portal because this page can itself apply backdrop-filter for background themes.
// That CSS property turns fixed descendants into page-relative elements, which makes an image
// viewer drift away from the viewport after the details page has been scrolled.
function PosterPreview({ posterUrl, title, onClose }: { posterUrl: string; title: string; onClose: () => void }) {
  const { t } = useTranslation();
  // Once closing, the overlay lets touches through: its picture's spring kept it on the page, taking
  // every tap, for most of a second after the close.
  const present = useIsPresent();
  useBackHandler(present, onClose);

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") onClose();
    };
    document.addEventListener("keydown", onKeyDown);
    return () => document.removeEventListener("keydown", onKeyDown);
  }, [onClose]);

  return createPortal(
    <motion.div
      initial={{ opacity: 0 }}
      animate={{ opacity: 1 }}
      exit={{ opacity: 0 }}
      transition={{ duration: 0.18 }}
      role="dialog"
      aria-modal="true"
      aria-label={title}
      className={cn("fixed inset-x-0 bottom-0 top-10 z-[100] flex items-center justify-center bg-black/[.78] p-8 backdrop-blur-sm mobile:top-0 mobile:px-4 mobile:pb-[calc(1rem+var(--safe-bottom))] mobile:pt-[calc(1rem+var(--safe-top))]", !present && "pointer-events-none")}
      onClick={onClose}
    >
      <motion.div
        initial={{ opacity: 0, scale: 0.94 }}
        animate={{ opacity: 1, scale: 1 }}
        exit={{ opacity: 0, scale: 0.94, transition: { duration: 0.18, ease: "easeIn" } }}
        transition={{ type: "spring", stiffness: 360, damping: 30 }}
        // Click-through: only the image and the button take clicks, so the empty space around them
        // reaches the overlay and closes the preview.
        className="pointer-events-none relative flex h-full w-full items-center justify-center"
      >
        {/* Full screen is what the original is for: a source that sends its posters resized for the
            cards (lib/imageProxy.ts) gets them at full size here, opened on purpose. */}
        <SmoothImage src={originalOfResizedImage(posterUrl) ?? posterUrl} alt={title} className="pointer-events-auto max-h-full max-w-full rounded-xl object-contain shadow-2xl" />
        <button
          type="button"
          onClick={onClose}
          aria-label={t("detail.back")}
          title={t("detail.back")}
          className="pointer-events-auto absolute right-0 top-0 flex h-10 w-10 items-center justify-center rounded-xl bg-black/45 text-white/80 shadow-lg backdrop-blur-sm transition-colors hover:bg-black/65 hover:text-white focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent"
        >
          <X className="h-5 w-5" strokeWidth={2.5} />
        </button>
      </motion.div>
    </motion.div>,
    document.body,
  );
}

function LibraryButton({ category, onSelect, onRemove }: { category: LibraryCategory | null; onSelect: (category: LibraryCategory) => void; onRemove: () => void }) {
  const { t } = useTranslation();
  const [open, setOpen] = useState(false);
  useBackHandler(open, () => setOpen(false));
  const Icon = category ? LIBRARY_CATEGORY_ICONS[category] : Bookmark;
  if (isMobile) {
    return (
      <>
        <button
          onClick={() => setOpen(true)}
          aria-label={category ? t("detail.removeFromLibrary") : t("detail.addToLibrary")}
          className={cn("flex h-[3.25rem] w-[3.25rem] shrink-0 items-center justify-center rounded-full border shadow-[0_10px_30px_rgba(0,0,0,0.5)] active:scale-95", category ? "border-accent/40 bg-[rgb(var(--color-accent)/0.22)] text-accent-text" : "border-border bg-app-popover text-text")}
        >
          {/* Filled only where the shape is made to be filled: an eye, a clock or a check in a circle
              filled solid turned into a blob. */}
          <Icon className={cn("h-5 w-5", category === "favorite" && "fill-current")} strokeWidth={2} />
        </button>
        <BottomSheet open={open} onClose={() => setOpen(false)} title={category ? t(LIBRARY_CATEGORY_LABEL_KEYS[category]) : t("detail.addToLibrary")}>
          {ASSIGNABLE_LIBRARY_CATEGORIES.map((option) => {
            const OptionIcon = LIBRARY_CATEGORY_ICONS[option];
            return <SheetOption key={option} icon={<OptionIcon className="h-5 w-5" strokeWidth={2} />} label={t(LIBRARY_CATEGORY_LABEL_KEYS[option])} selected={option === category} onClick={() => { onSelect(option); setOpen(false); }} />;
          })}
          {category && <SheetOption danger icon={<X className="h-5 w-5" strokeWidth={2} />} label={t("detail.removeFromLibrary")} onClick={() => { onRemove(); setOpen(false); }} />}
        </BottomSheet>
      </>
    );
  }
  return (
    <div className="relative">
      <button
        onClick={() => setOpen((v) => !v)}
        className={cn("inline-flex h-12 w-12 items-center justify-center rounded-full border backdrop-blur-md transition-colors", category ? "border-accent/40 bg-accent/20 text-accent-text" : "border-white/15 bg-white/[.07] text-white/85 hover:bg-white/[.14] hover:text-white")}
        aria-label={category ? t("detail.removeFromLibrary") : t("detail.addToLibrary")}
      >
        <Icon className="h-[18px] w-[18px]" strokeWidth={2} />
      </button>
      <AnimatePresence>
        {open && (
          <>
            <div className="fixed inset-0 z-40" onClick={() => setOpen(false)} />
            {/* No `scale` here - animating a transform:scale() on a block full of small bold text
                makes Chromium re-rasterize the glyphs at a slightly different subpixel size every
                frame, which reads as the text (and icons next to it) faintly shimmering/shifting
                while the panel is still settling in. A plain fade + slide has no such effect since
                nothing's actually changing size, just position. */}
            <motion.div
              initial={{ opacity: 0, y: -4 }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0, y: -4 }}
              transition={{ type: "spring", stiffness: 500, damping: 45 }}
              className="absolute left-0 top-[54px] z-50 w-56 overflow-hidden rounded-xl border border-border bg-surface shadow-2xl"
            >
              {ASSIGNABLE_LIBRARY_CATEGORIES.map((option) => {
                const OptionIcon = LIBRARY_CATEGORY_ICONS[option];
                return (
                  <button
                    key={option}
                    onClick={() => { onSelect(option); setOpen(false); }}
                    className="flex w-full items-center gap-3 px-3.5 py-2.5 text-left text-sm text-text transition-colors hover:bg-text/[.06]"
                  >
                    <OptionIcon className="h-4 w-4 shrink-0 text-muted" strokeWidth={2} />
                    <span className="flex-1">{t(LIBRARY_CATEGORY_LABEL_KEYS[option])}</span>
                    {option === category && <Check className="h-4 w-4 shrink-0 text-accent-text" strokeWidth={2.5} />}
                  </button>
                );
              })}
              {category && (
                <button
                  onClick={() => { onRemove(); setOpen(false); }}
                  className="flex w-full items-center gap-3 border-t border-border px-3.5 py-2.5 text-left text-sm text-rose-400 transition-colors hover:bg-text/[.06]"
                >
                  <X className="h-4 w-4 shrink-0" strokeWidth={2} />
                  {t("detail.removeFromLibrary")}
                </button>
              )}
            </motion.div>
          </>
        )}
      </AnimatePresence>
    </div>
  );
}

// Lets the user pick a translation/dub and quality before a download actually starts, instead of
// silently grabbing whatever selectPlayerLink (see main/ipc/downloads.ts) would've picked on its
// own - which was always "the best available", with no way to deliberately ask for something
// smaller/cheaper on a slow connection or limited disk space.
/**
 * One episode, or - with `episode` null - the whole title in the chosen dub (sites often list each
 * season as a title of its own, so a title is the season). The whole title is every episode not
 * yet downloaded, or only the unwatched ones, queued oldest first with the quality and player
 * picked here; the qualities offered are the first such episode's, and an episode without that
 * exact one falls back to its best (downloads.ts's selectPlayerLink).
 */
const PILL = "inline-flex h-9 items-center gap-1.5 rounded-full border px-4 text-sm font-semibold transition-colors";
const PILL_ON = "border-white bg-white text-black";
const PILL_OFF = "border-white/15 bg-white/[.07] text-white/80 hover:bg-white/[.14] hover:text-white";
const QUALITY_PILLS_MAX = 6;

// "1-4, 7, 9-10": the episodes about to be saved, by number, runs folded.
function episodeRanges(episodes: readonly Episode[]): string {
  const numbers = [...new Set(episodes.map((ep) => ep.number))].sort((a, b) => a - b);
  const runs: string[] = [];
  for (let i = 0; i < numbers.length; i++) {
    let j = i;
    while (j + 1 < numbers.length && numbers[j + 1] === numbers[j] + 1) j++;
    runs.push(j > i ? `${numbers[i]}–${numbers[j]}` : `${numbers[i]}`);
    i = j;
  }
  return runs.join(", ");
}

function DownloadDialog({
  sourceId, animeId, animeTitle, posterUrl, episode, picked, groups, defaultGroupId, downloadedIds, watchedIds, onClose, onStarted,
}: {
  sourceId: string; animeId: string; animeTitle: string; posterUrl: string | null; episode: Episode | null;
  // The episodes picked on the grid: of the dub on screen, so there is no dub to choose here.
  picked: Episode[] | null;
  groups: PlaybackGroup[]; defaultGroupId: string;
  downloadedIds: ReadonlySet<string>; watchedIds: ReadonlySet<string>; onClose: () => void; onStarted: () => void;
}) {
  const { t } = useTranslation();
  const [groupId, setGroupId] = useState(defaultGroupId);
  const [variantId, setVariantId] = useState<string | null>(null);
  const [onlyUnwatched, setOnlyUnwatched] = useState(true);

  const missing = episode || picked ? [] : [...(groups.find((group) => group.id === groupId)?.episodes ?? [])].filter((ep) => !downloadedIds.has(ep.id)).sort((a, b) => a.number - b.number);
  const unwatched = missing.filter((ep) => !watchedIds.has(ep.id));
  // A choice only when it changes something: some of what is left watched, some not.
  const offerUnwatched = unwatched.length > 0 && unwatched.length < missing.length;
  const targets = episode ? [episode] : picked ? picked : offerUnwatched && onlyUnwatched ? unwatched : missing;
  const probe = targets[0] ?? null;

  const linksQuery = useQuery({
    queryKey: ["playerLinks", sourceId, animeId, groupId, probe?.id],
    queryFn: () => hibiki.sources.playerLinks(sourceId, animeId, groupId, probe!.id),
    enabled: probe !== null,
  });

  // Same "can this actually be saved to disk" rule as resolveAndRunDownload's own check - an embed
  // page, a DASH manifest, or a link with a separate audio track can't be fetched and written out
  // by this app, so offering their qualities here would just be a picker for downloads that are
  // guaranteed to fail with "unsupported" the moment they're started.
  const downloadableLinks = (linksQuery.data ?? []).filter((l: PlayerLink) => (l.type === "DIRECT_HLS" || l.type === "DIRECT_MP4") && !l.audioUrl);
  // One entry per player and quality. APK sources put the dub into the quality ("HD-1 - Dub -
  // 1080p"), which made a row of chips run to dozens - a list holds any number.
  const variants = (() => {
    const seen = new Map<string, PlayerLink>();
    for (const link of downloadableLinks) {
      if (!link.quality) continue;
      const id = `${link.playerName ?? ""} ${link.quality}`;
      if (!seen.has(id)) seen.set(id, link);
    }
    return [...seen].map(([id, link]) => ({ id, link }));
  })();
  const severalPlayers = new Set(variants.map((variant) => variant.link.playerName ?? "")).size > 1;
  const variantOptions = variants.map(({ id, link }) => ({
    id,
    label: link.quality!,
    // The player only where it tells two otherwise equal entries apart, and the label doesn't already say it.
    badge: severalPlayers && link.playerName && !link.quality!.toLowerCase().includes(link.playerName.toLowerCase()) ? link.playerName : undefined,
  }));
  const selected = variants.find((variant) => variant.id === variantId) ?? variants[0] ?? null;
  const selectedLink = selected?.link ?? downloadableLinks[0] ?? null;
  const subtitleNames = Array.from(new Set((selectedLink?.subtitles ?? []).map((track) => track.label ?? track.language ?? "?")));
  const unsupported = linksQuery.isSuccess && downloadableLinks.length === 0;
  const labelOf = (ep: Episode) => ep.title || t("detail.episodeFallback", { number: ep.number });

  // "Downloads only on Wi-Fi" (Settings > Network): on mobile data the download still starts, but
  // only once the user has seen the warning and pressed the button that says so.
  const onMobileData = useNetworkPrefsStore((s) => s.wifiOnlyDownloads) && isCellular();

  const onConfirm = (event: React.MouseEvent<HTMLButtonElement>) => {
    flyToDownloads(event.currentTarget.getBoundingClientRect(), posterUrl);
    for (const ep of targets) {
      void hibiki.downloads.start({
        sourceId, animeId, groupId, episodeId: ep.id, episodeNumber: ep.number,
        animeTitle, episodeLabel: labelOf(ep), quality: selected?.link.quality ?? null, playerName: selected?.link.playerName ?? null,
      });
    }
    onStarted();
    onClose();
  };

  return (
    <Modal onDismiss={onClose} className="dark max-w-md border-white/10 bg-zinc-900/90 p-6 text-text backdrop-blur-xl">
      {/* Like the header: the poster, the title, and what is about to be saved. */}
      <div className="flex gap-4 pr-6">
        {posterUrl && <img src={posterUrl} alt="" className="aspect-[2/3] w-16 shrink-0 rounded-lg object-cover shadow-[0_8px_24px_rgba(0,0,0,.5)]" />}
        <div className="flex min-w-0 flex-col justify-center">
          <p className="text-[11px] font-semibold uppercase tracking-[.14em] text-text/55">{t("detail.downloadDialog.eyebrow")}</p>
          <h2 className="mt-1 line-clamp-2 text-lg font-bold leading-snug tracking-[-.01em] text-text">{animeTitle}</h2>
          {probe && <p className="mt-1 truncate text-sm text-text/70">
            {[
              episode ? labelOf(episode) : t("detail.downloadDialog.episodeSummary", { list: episodeRanges(targets) }),
              groups.length > 1 || !isGenericDubTitle(groups.find((group) => group.id === groupId)?.title ?? "") ? groups.find((group) => group.id === groupId)?.title : null,
            ].filter(Boolean).join(" · ")}
          </p>}
        </div>
      </div>

      {groups.length > 1 && !picked && (
        <div className="mt-5">
          <p className="mb-2 text-[11px] font-semibold uppercase tracking-[.14em] text-text/55">{t("detail.downloadDialog.translation")}</p>
          <GroupDropdown groups={groups} activeGroupId={groupId} onSelect={(id) => { setGroupId(id); setVariantId(null); }} />
        </div>
      )}

      {!episode && offerUnwatched && (
        <div className="mt-5">
          <p className="mb-2 text-[11px] font-semibold uppercase tracking-[.14em] text-text/55">{t("detail.downloadDialog.episodes")}</p>
          <div className="flex flex-wrap gap-2">
            {([[true, unwatched.length, "unwatched"], [false, missing.length, "all"]] as const).map(([value, count, key]) => (
              <button key={key} onClick={() => { setOnlyUnwatched(value); setVariantId(null); }} className={cn(PILL, onlyUnwatched === value ? PILL_ON : PILL_OFF)}>
                {t(`detail.downloadDialog.${key}`)} <span className="tabular-nums opacity-60">{count}</span>
              </button>
            ))}
          </div>
        </div>
      )}

      {!probe ? (
        <p className="mt-5 text-sm text-muted">{t("detail.downloadDialog.allDownloaded")}</p>
      ) : <div className="mt-5">
        <p className="mb-2 text-[11px] font-semibold uppercase tracking-[.14em] text-text/55">{t("detail.downloadDialog.quality")}</p>
        {linksQuery.isLoading ? (
          <div className="flex gap-2">{[0, 1, 2].map((i) => <span key={i} className="h-9 w-20 animate-pulse rounded-full bg-white/[.07]" />)}</div>
        ) : linksQuery.isError ? (
          <div className="text-sm text-rose-400">
            <p>{cloudflareCheckOf(linksQuery.error) ? t("common.cloudflareBlocked", { host: cloudflareCheckOf(linksQuery.error)!.host }) : t("common.loadFailed", { message: (linksQuery.error as Error).message })}</p>
            <CloudflareCheckButton error={linksQuery.error} className="mt-1.5 font-semibold underline underline-offset-2" />
          </div>
        ) : unsupported ? (
          <p className="text-sm text-rose-400">{t("detail.episodeMenu.downloadUnsupported")}</p>
        ) : variants.length === 0 ? (
          <p className="text-sm text-muted">{t("detail.downloadDialog.qualityUnknown")}</p>
        ) : variants.length <= QUALITY_PILLS_MAX ? (
          // A handful fit as buttons, one press each; more (a dub in every quality) go in a list.
          <div className="flex flex-wrap gap-2">
            {variantOptions.map((option) => (
              <button key={option.id} onClick={() => setVariantId(option.id)} className={cn(PILL, (selected?.id ?? "") === option.id ? PILL_ON : PILL_OFF)}>
                {option.label}
                {option.badge && <span className="text-[11px] font-medium opacity-60">{option.badge}</span>}
              </button>
            ))}
          </div>
        ) : (
          <SelectDropdown options={variantOptions} value={selected?.id ?? ""} onChange={setVariantId} placeholder={t("detail.downloadDialog.quality")} />
        )}
        {linksQuery.isSuccess && !unsupported && subtitleNames.length > 0 && (
          <p className="mt-3 flex items-start gap-1.5 text-xs leading-relaxed text-muted">
            <Captions className="mt-px h-3.5 w-3.5 shrink-0" strokeWidth={2} />
            {t("detail.downloadDialog.subtitles", { list: subtitleNames.join(", ") })}
          </p>
        )}
      </div>}

      {onMobileData && probe && (
        <p className="mt-5 rounded-xl bg-white/[.05] px-3.5 py-2.5 text-xs leading-relaxed text-muted">{t("detail.downloadDialog.mobileData")}</p>
      )}

      <div className="mt-6 flex justify-end gap-2">
        <button onClick={onClose} className="h-11 rounded-full border border-white/15 bg-white/[.07] px-5 text-sm font-semibold text-white/85 transition-colors hover:bg-white/[.14] hover:text-white">{t("common.cancel")}</button>
        {probe && <button
          onClick={onConfirm}
          disabled={!linksQuery.isSuccess || unsupported}
          className="flex h-11 items-center gap-2 rounded-full bg-white px-6 text-sm font-bold text-black transition-opacity hover:opacity-90 disabled:opacity-40"
        >
          <Download className="h-4 w-4" strokeWidth={2.25} />
          {onMobileData ? t("detail.downloadDialog.downloadAnyway") : episode ? t("detail.episodeMenu.download") : t("detail.downloadDialog.downloadCount", { count: targets.length })}
        </button>}
      </div>
    </Modal>
  );
}

// Same click-outside-to-dismiss + spring-in card as sources.tsx's own Modal (AddRepositoryDialog/
// RemoveRepositoryDialog) - not shared between the two files since it's a handful of lines and each
// route otherwise has zero coupling to the other. Portaled to document.body, unlike that one -
// an ancestor with `backdrop-filter`/`filter`/`transform` becomes the containing block for
// `position: fixed` descendants, which once made this dialog centre itself against the whole
// scrollable page instead of the window. This page no longer applies one, but the portal stays: it
// keeps the dialog out of the page's own stacking and scroll context. Same as SearchFiltersPanel.
function Modal({ onDismiss, children, className }: { onDismiss: () => void; children: React.ReactNode; className?: string }) {
  const present = useIsPresent();
  useBackHandler(present, onDismiss);
  return createPortal(
    <motion.div
      initial={{ opacity: 0 }}
      animate={{ opacity: 1 }}
      exit={{ opacity: 0 }}
      transition={{ duration: 0.15 }}
      className={cn("fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4", !present && "pointer-events-none")}
      onClick={onDismiss}
    >
      {/* No `scale` - see LibraryButton above for why. */}
      <motion.div
        initial={{ opacity: 0, y: 6 }}
        animate={{ opacity: 1, y: 0 }}
        exit={{ opacity: 0, y: 6 }}
        transition={{ type: "spring", stiffness: 420, damping: 32 }}
        onClick={(e) => e.stopPropagation()}
        className={cn("w-full max-w-sm rounded-2xl border border-border bg-surface p-5 shadow-2xl", className)}
      >
        <button onClick={onDismiss} className="float-right -mr-1 -mt-1 flex h-7 w-7 items-center justify-center rounded-lg text-muted transition-colors hover:bg-text/[.06] hover:text-text">
          <X className="h-4 w-4" strokeWidth={2} />
        </button>
        {children}
      </motion.div>
    </motion.div>,
    document.body,
  );
}

function Dot() { return <span className="h-0.5 w-0.5 rounded-full bg-muted" />; }
function ErrorBanner({ message }: { message: string }) { const { t } = useTranslation(); const cloudflare = useCloudflareText(message); return <div className="flex items-start gap-3 rounded-2xl border border-rose-400/30 bg-rose-400/10 p-4 text-sm text-rose-700 dark:border-rose-400/20 dark:bg-rose-400/5 dark:text-rose-200"><TriangleAlert className="mt-0.5 h-4 w-4 shrink-0" strokeWidth={2} /><div className="min-w-0"><p>{cloudflare ?? t("common.loadFailed", { message })}</p><CloudflareCheckButton error={message} className="mt-2 font-semibold text-rose-800 underline underline-offset-2 hover:text-rose-950 dark:text-rose-100 dark:hover:text-white" /></div></div>; }
// Phone: the shape of the phone's own layout (MobileOverview) - the desktop one's big poster and
// right-hand column ran off the side of the screen.
function MobileDetailSkeleton() {
  return <div className="animate-pulse px-4 pb-12 pt-[9.5rem]">
    <div className="flex items-end gap-4">
      <div className="aspect-[2/3] w-[104px] shrink-0 rounded-xl bg-text/[.07]" />
      <div className="min-w-0 flex-1 pb-1">
        <div className="h-5 w-4/5 rounded bg-text/[.08]" />
        <div className="mt-2 h-5 w-3/5 rounded bg-text/[.08]" />
        <div className="mt-3 h-3 w-2/5 rounded bg-text/[.06]" />
        <div className="mt-2.5 h-5 w-20 rounded-md bg-text/[.06]" />
      </div>
    </div>
    <div className="mt-4 flex gap-1.5">{[64, 88, 56, 72].map((w) => <div key={w} className="h-7 rounded-full bg-text/[.06]" style={{ width: w }} />)}</div>
    <div className="mt-4 space-y-2"><div className="h-3 w-full rounded bg-text/[.06]" /><div className="h-3 w-full rounded bg-text/[.06]" /><div className="h-3 w-2/3 rounded bg-text/[.06]" /></div>
    <div className="mt-7 h-5 w-32 rounded bg-text/[.08]" />
    <div className="mt-3 grid grid-cols-4 gap-2">{Array.from({ length: 8 }, (_, i) => <div key={i} className="aspect-square rounded-xl bg-text/[.06]" />)}</div>
  </div>;
}

function DetailSkeleton() { if (isMobile) return <MobileDetailSkeleton />; return <div className="animate-pulse px-8 pb-12 pt-8"><div className="flex gap-7"><div className="aspect-[2/3] w-44 shrink-0 rounded-2xl bg-text/[.06] sm:w-52" /><div className="flex-1 pt-1"><div className="h-9 w-2/3 max-w-md rounded bg-text/[.08]" /><div className="mt-4 h-3 w-40 rounded bg-text/[.06]" /><div className="mt-5 h-3 w-full max-w-xl rounded bg-text/[.06]" /><div className="mt-2 h-3 w-4/5 max-w-xl rounded bg-text/[.06]" /><div className="mt-6 h-12 w-40 rounded-xl bg-text/[.08]" /></div></div></div>; }

/**
 * Phone only: the poster as artwork across the top of the title page, running under the status
 * bar and fading into the page, plus round Back and open-on-site buttons that stay over it.
 */
/**
 * New-episode notices for this title (core/newEpisodes), on the phone: on by itself for an ongoing
 * in "Watching", and switched on or off here for any title. Shown where notices exist and the title
 * can still have new episodes - or where it was switched on by hand.
 */
function NewEpisodesBell({ sourceId, animeId, ongoing, inWatching }: { sourceId: string; animeId: string; ongoing: boolean; inWatching: boolean }) {
  const { t } = useTranslation();
  const enabled = useNewEpisodesPrefs((s) => s.enabled);
  const batteryHintSeen = useNewEpisodesPrefs((s) => s.batteryHintSeen);
  const setBatteryHintSeen = useNewEpisodesPrefs((s) => s.setBatteryHintSeen);
  const [batteryHint, setBatteryHint] = useState(false);
  const api = hibiki.newEpisodes;
  const bellQuery = useQuery({
    queryKey: ["episodeBell", sourceId, animeId],
    queryFn: () => api!.getBell(sourceId, animeId),
    enabled: !!api?.notify,
  });
  if (!api?.notify || !enabled || bellQuery.data === undefined) return null;
  const bell = bellQuery.data;
  const on = bell === "on" || (bell === "auto" && ongoing && inWatching);
  if (!ongoing && bell !== "on") return null;
  const toggle = async () => {
    if (!on) await api.ensurePermission?.();
    await api.setBell(sourceId, animeId, on ? "off" : "on");
    void bellQuery.refetch();
    // Once, on the first bell switched on: phones' battery savers may hold notices back.
    if (!on && !batteryHintSeen && api.batteryUnrestricted && !(await api.batteryUnrestricted().catch(() => true))) setBatteryHint(true);
  };
  const closeBatteryHint = (openSettings: boolean) => {
    setBatteryHint(false);
    setBatteryHintSeen();
    if (openSettings) void api.openBatterySettings?.();
  };
  return (<>
    <AnimatePresence>
      {batteryHint && (
        <Modal onDismiss={() => closeBatteryHint(false)}>
          <h2 className="text-base font-bold text-text">{t("newEpisodes.battery.title")}</h2>
          <p className="mt-1.5 text-sm leading-relaxed text-muted">{t("newEpisodes.battery.hint")}</p>
          <div className="mt-5 flex justify-end gap-2">
            <button type="button" onClick={() => closeBatteryHint(false)} className="rounded-lg px-3.5 py-2 text-sm font-semibold text-muted transition-colors hover:bg-text/[.06]">{t("newEpisodes.battery.later")}</button>
            <button type="button" onClick={() => closeBatteryHint(true)} className="rounded-lg bg-text px-3.5 py-2 text-sm font-bold text-bg transition-opacity hover:opacity-90">{t("newEpisodes.battery.open")}</button>
          </div>
        </Modal>
      )}
    </AnimatePresence>
    <motion.button
      type="button"
      onClick={() => void toggle()}
      aria-label={t(on ? "newEpisodes.bellOff" : "newEpisodes.bellOn")}
      aria-pressed={on}
      initial={{ opacity: 0, scale: 0.85 }}
      animate={{ opacity: 1, scale: 1 }}
      transition={{ duration: 0.2, ease: "easeOut" }}
      className="pointer-events-auto flex h-10 w-10 items-center justify-center rounded-full bg-black/60 text-white ring-1 ring-white/10 backdrop-blur-md active:bg-black/80"
    >
      {on ? <Bell className="h-[18px] w-[18px] fill-current" strokeWidth={2} /> : <BellOff className="h-[18px] w-[18px]" strokeWidth={2} />}
    </motion.button>
  </>);
}

function MobileTitleChrome({ posterUrl, backdropUrl, artPending, siteUrl, bell }: { posterUrl?: string | null; backdropUrl: string | null; artPending: boolean; siteUrl?: string | null; bell?: React.ReactNode }) {
  const { t } = useTranslation();
  const router = useRouter();
  const navigate = useNavigate();
  // Dense enough to read over the page's text once it scrolls underneath, not only over artwork.
  const button = "flex h-10 w-10 items-center justify-center rounded-full bg-black/60 text-white ring-1 ring-white/10 backdrop-blur-md active:bg-black/80";
  return <>
    {/* Dissolves into whatever is behind the page (a mask, as the profile banner does) - a fade to the
        plain background colour cut off hard against a background theme's own tint. */}
    <div
      className="absolute inset-x-0 -z-10 overflow-hidden"
      style={{
        top: "calc(-1 * var(--safe-top))",
        height: "calc(19rem + var(--safe-top))",
        maskImage: "linear-gradient(to bottom, #000 50%, transparent)",
        WebkitMaskImage: "linear-gradient(to bottom, #000 50%, transparent)",
      }}
    >
      {/* The title's wide art when it has some, as the desktop header; else its poster. Nothing while that
          is still being looked up, so the poster does not flash and give way. */}
      {backdropUrl ? <SmoothImage src={resizedBackdropUrl(backdropUrl)} alt="" className="h-full w-full object-cover object-[center_22%] opacity-90" />
        : !artPending && posterUrl ? <PosterImage src={posterUrl} alt="" className="h-full w-full object-cover object-[center_22%] opacity-75" /> : null}
      {/* Dark only at the top, behind the status bar and the round buttons; below, a wash of the page's
          own colour, so the title over it reads in either theme. */}
      <div className="absolute inset-0" style={{ background: backdropUrl
        // Wide art is busy where the header's text lies over it: the page's colour comes in sooner and deeper.
        ? "linear-gradient(to bottom, rgb(0 0 0 / 0.45), transparent 22%, rgb(var(--color-bg) / 0.45) 52%, rgb(var(--color-bg) / 0.92) 82%)"
        : "linear-gradient(to bottom, rgb(0 0 0 / 0.45), rgb(var(--color-bg) / 0.3) 40%, rgb(var(--color-bg) / 0.65))" }} />
    </div>
    {createPortal(<div className="pointer-events-none fixed inset-x-0 z-40 flex justify-between px-3" style={{ top: "calc(0.375rem + var(--safe-top))" }}>
      <button
        type="button"
        aria-label={t("detail.back")}
        className={cn(button, "pointer-events-auto")}
        onClick={() => {
          // Opened straight onto this page (a deep link) there is nothing behind it: home instead.
          const index = (window.history.state as { __TSR_index?: number } | null)?.__TSR_index ?? 0;
          if (index > 0) router.history.back();
          else void navigate({ to: "/" });
        }}
      >
        <ArrowLeft className="h-5 w-5" strokeWidth={2.25} />
      </button>
      {/* Known once the title has loaded: fade in then, beside the back button that is always there. */}
      <div className="flex gap-2">
      {bell}
      {siteUrl && <motion.a
        href={siteUrl}
        target="_blank"
        rel="noreferrer"
        aria-label={t("detail.openOnSite")}
        initial={{ opacity: 0, scale: 0.85 }}
        animate={{ opacity: 1, scale: 1 }}
        transition={{ duration: 0.2, ease: "easeOut" }}
        className={cn(button, "pointer-events-auto")}
      ><ExternalLink className="h-[18px] w-[18px]" strokeWidth={2} /></motion.a>}
      </div>
    </div>, document.body)}
  </>;
}

/**
 * Why this title was in the home screen's recommendations - one quiet line under the genres, in the
 * same small muted type as the facts above, so it explains without competing with the title or the
 * Watch button. Nothing at all for a title reached any other way.
 */
// What the header leaves out to stay short - the whole description, the genres (as one line of
// links, each to the catalog filtered by it) and why the title was recommended - under the episodes.
function TitleAbout({ anime, sourceId, animeId }: { anime: AnimeTitle; sourceId: string; animeId: string }) {
  const { t } = useTranslation();
  const genres = anime.genres ?? [];
  if (genres.length === 0 && !anime.description) return null;
  return <section className="max-w-3xl px-8 pt-10 mobile:px-4 mobile:pt-8">
    <h2 className="mb-3 text-xl font-bold tracking-[-.02em] text-text mobile:text-lg">{t("detail.about")}</h2>
    {anime.description && <p className="select-text whitespace-pre-line text-sm leading-6 text-text/70 mobile:text-[13.5px]">{anime.description}</p>}
    {genres.length > 0 && <p className="mt-4 text-sm leading-6 mobile:text-[13.5px]">
      <span className="text-muted">{t("detail.genresLabel")}: </span>
      {genres.map((g, i) => <span key={g}><GenreChip genre={g} sourceId={sourceId} className="text-text/85 underline-offset-4 transition-colors hover:text-text hover:underline" />{i < genres.length - 1 ? ", " : ""}</span>)}
    </p>}
    <RecommendationNote sourceId={sourceId} animeId={animeId} className="mt-2 text-left" />
  </section>;
}

function RecommendationNote({ sourceId, animeId, className }: { sourceId: string; animeId: string; className?: string }) {
  const { t } = useTranslation();
  const reason = useRecommendationReason(sourceId, animeId);
  if (!reason) return null;
  const name = (title: string) => <span className="text-text/75">«{title}»</span>;
  let text: React.ReactNode;
  if (reason.kind === "continues") text = <>{t("detail.recommended.continuesBefore")}{name(reason.of)}{t("detail.recommended.continuesAfter")}</>;
  else if (reason.kind === "similar") {
    text = <>{t("detail.recommended.similarBefore")}{name(reason.to[0])}{reason.to.length > 1 ? t("detail.recommended.similarMore", { count: reason.to.length - 1 }) : ""}{t("detail.recommended.similarAfter")}</>;
  } else if (reason.genres.length > 0) text = t("detail.recommended.genres", { genres: reason.genres.join(", ") });
  else text = t("detail.recommended.taste");
  return <p className={cn("flex items-start gap-1.5 text-xs leading-relaxed text-muted", className)}>
    <Sparkles className="mt-[3px] h-3 w-3 shrink-0 opacity-70" strokeWidth={2} />
    <span className="min-w-0">{text}</span>
  </p>;
}

// The title page's own look for a genre chip - see GenreChip for the shared open-the-catalog logic.
// Phone: a denser fill and edge, or the chips melted into a background theme (and artwork) behind them.

