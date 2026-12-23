import type { TFunction } from "i18next";
import { VirtualPosterGrid } from "@/components/VirtualPosterGrid";
import { memo, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { useMutation, useQueries, useQuery, useQueryClient } from "@tanstack/react-query";
import { useTranslation } from "react-i18next";
import { AnimatePresence } from "motion/react";
import { useNavigate } from "@tanstack/react-router";
import { ExternalLink, ListChecks, Loader2, LogIn, Play, RefreshCw, Search, Star, TriangleAlert } from "lucide-react";
import type { SourceInfo, TrackerId, TrackerListEntry, TrackerStatus } from "@shared/types";
import { posterColumnsForSize, useUiStore } from "@/stores/uiStore";
import { hibiki } from "@/lib/hibiki";
import { cn } from "@/lib/cn";
import { isMobile } from "@/lib/mobile";
import { TRACKING_KEY, useTrackerAccount } from "@/lib/tracking";
import { TRACKERS, TRACKER_STATUSES, TRACKER_STATUS_ICONS, TRACKER_STATUS_LABEL_KEYS, TrackerMark, trackerName } from "@/lib/trackers";
import { LibrarySegments } from "@/components/MobilePageHeader";
import { PageWidth } from "@/components/PageWidth";
import { CARD_OFFSCREEN, PosterCard, SkeletonCard } from "@/components/AnimeCard";
import { EmptyState } from "@/components/EmptyState";
import { TabButton } from "@/components/TabButton";
import { Modal } from "@/components/Modal";
import { SelectDropdown } from "@/components/SelectDropdown";
import { BottomSheet } from "@/components/BottomSheet";
import { SmoothImage } from "@/components/SmoothImage";
import { TrackerEntryControls } from "@/components/TrackerEntryControls";
import { htmlToPlainText } from "@/lib/plainText";

/**
 * The accounts' own lists on AniList, MyAnimeList and Shikimori, one service to a tab, as the
 * services have them. An entry opens in a card where its status, episodes and score are changed;
 * each change goes to the service at once.
 */
export function TrackersPage() {
  const { t } = useTranslation();
  const accounts = useQueries({
    queries: TRACKERS.map(({ id }) => ({ queryKey: [TRACKING_KEY, id, "account"], queryFn: () => hibiki.tracking.account(id) })),
  });
  const saved = useUiStore((s) => s.trackersTab);
  const setSaved = useUiStore((s) => s.setTrackersTab);
  const [picked, setPicked] = useState<TrackerId | null>(null);
  // The service last looked at, as long as it is signed in to; else the first one that is.
  const signedIn = TRACKERS.filter((_, index) => accounts[index].data?.user).map(({ id }) => id);
  const ready = picked !== null || accounts.every((account) => !account.isPending);
  const tracker = picked ?? signedIn.find((id) => id === saved) ?? signedIn[0] ?? "anilist";
  const pick = (id: TrackerId) => {
    setPicked(id);
    setSaved(id);
  };
  // Desktop: one row, as the catalog's - the statuses on the left, the services and the refresh on the right.
  const services = isMobile ? null : <ServiceSwitch tracker={tracker} onPick={pick} />;
  return (
    <div className="min-h-full bg-app-bg px-(--page-pad-x) py-8 pb-16 mobile:px-4 mobile:pb-6 mobile:pt-4">
      {isMobile ? <>
        <LibrarySegments active="/trackers" />
        <div className="mb-4 flex border-b border-border">
          {TRACKERS.map((item) => (
            <TabButton key={item.id} active={ready && tracker === item.id} onClick={() => pick(item.id)} layoutId="trackers-tab">
              <span className="flex items-center justify-center gap-2">
                <TrackerMark tracker={item.id} className="h-4 w-4" />
                {item.name}
              </span>
            </TabButton>
          ))}
        </div>
      </> : <h1 className="sr-only">{t("trackers.title")}</h1>}
      <PageWidth>
        {ready ? <TrackerTab key={tracker} tracker={tracker} services={services} /> : <GridSkeleton />}
      </PageWidth>
    </div>
  );
}

/** The three services in one control: the open one by its name, the others by their marks. */
function ServiceSwitch({ tracker, onPick }: { tracker: TrackerId; onPick: (id: TrackerId) => void }) {
  return (
    <div role="group" className="ml-auto flex h-9 shrink-0 items-center rounded-full bg-text/6 p-0.5">
      {TRACKERS.map((item) => {
        const active = item.id === tracker;
        return (
          <button
            key={item.id}
            type="button"
            title={item.name}
            aria-label={item.name}
            aria-pressed={active}
            onClick={() => onPick(item.id)}
            className={cn("flex h-8 items-center justify-center gap-2 rounded-full text-[13px] font-semibold transition-colors", active ? "bg-text/12 px-3.5 text-text" : "w-11 text-muted hover:text-text")}
          >
            <TrackerMark tracker={item.id} className="h-4" />
            {active && item.name}
          </button>
        );
      })}
    </div>
  );
}

function TrackerTab({ tracker, services }: { tracker: TrackerId; services: ReactNode }) {
  const { t } = useTranslation();
  const account = useTrackerAccount(tracker);
  const data = account.data;
  if (data?.user && data.configured) return (
    <>
      {data.needsSignIn && <SignInAgainBanner tracker={tracker} />}
      <TrackerList key={data.user.id} accountId={data.user.id} tracker={tracker} services={services} />
    </>
  );
  return (
    <>
      {services && <div className="mb-7 flex">{services}</div>}
      {!data ? <GridSkeleton />
        : !data.configured ? <EmptyState icon={ListChecks} text={t("trackers.notConfigured", { name: trackerName(tracker) })} />
        : <SignInPanel tracker={tracker} />}
    </>
  );
}

function useSignIn(tracker: TrackerId) {
  const [waiting, setWaiting] = useState(false);
  const account = useTrackerAccount(tracker);
  const signIn = useMutation({ mutationFn: () => hibiki.tracking.signIn(tracker), onSuccess: () => setWaiting(true) });
  // The browser came back, either way: no longer waiting for it.
  useEffect(() => {
    if (account.data?.signInError || (account.data?.user && !account.data.needsSignIn)) setWaiting(false);
  }, [account.data?.user, account.data?.needsSignIn, account.data?.signInError]);
  return { signIn, waiting, error: account.data?.signInError ?? null };
}

function SignInPanel({ tracker }: { tracker: TrackerId }) {
  const { t } = useTranslation();
  const { signIn, waiting, error } = useSignIn(tracker);
  const name = trackerName(tracker);
  return (
    <div className="flex min-h-[calc(100vh-260px)] items-center justify-center mobile:min-h-[45vh]">
      <div className="max-w-sm text-center">
        <div className="mx-auto mb-5 flex h-14 w-14 items-center justify-center rounded-2xl bg-text/6 text-muted">
          <TrackerMark tracker={tracker} className="h-6 w-6" />
        </div>
        <p className="text-sm leading-6 text-muted">{t("trackers.signedOut", { name })}</p>
        <button
          onClick={() => signIn.mutate()}
          disabled={signIn.isPending}
          className="mx-auto mt-4 flex items-center gap-2 rounded-xl bg-accent px-4 py-2.5 text-sm font-bold text-accent-fg transition-[filter] hover:brightness-110 disabled:opacity-60 mobile:rounded-full mobile:px-5"
        >
          <LogIn className="h-4 w-4" strokeWidth={2.25} />
          {t("trackers.signIn", { name })}
        </button>
        {waiting && <p className="mt-3 text-xs leading-relaxed text-muted">{t("trackers.waiting")}</p>}
        {error && <p className="mt-3 select-text text-xs leading-relaxed text-rose-500">{t("trackers.signInFailed", { error })}</p>}
      </div>
    </div>
  );
}

function SignInAgainBanner({ tracker }: { tracker: TrackerId }) {
  const { t } = useTranslation();
  const { signIn, waiting } = useSignIn(tracker);
  return (
    <div className="mb-5 flex flex-wrap items-center gap-3 rounded-2xl border border-amber-400/30 bg-amber-400/10 px-4 py-3 text-sm text-amber-700 dark:border-amber-400/20 dark:bg-amber-400/5 dark:text-amber-200">
      <TriangleAlert className="h-4 w-4 shrink-0" strokeWidth={2} />
      <span className="min-w-0 flex-1">{waiting ? t("trackers.waiting") : t("trackers.expired", { name: trackerName(tracker) })}</span>
      <button onClick={() => signIn.mutate()} disabled={signIn.isPending} className="shrink-0 font-semibold underline underline-offset-2 disabled:opacity-60">
        {t("trackers.signInAgain")}
      </button>
    </div>
  );
}

function GridSkeleton() {
  const columns = posterColumnsForSize(useUiStore((s) => s.posterSize));
  return (
    <div
      className="grid gap-x-4 gap-y-6 mobile:grid-cols-3 mobile:gap-x-3 mobile:gap-y-5"
      style={isMobile ? undefined : { gridTemplateColumns: `repeat(${columns}, minmax(0, 1fr))` }}
    >
      {Array.from({ length: columns * 2 }).map((_, index) => <SkeletonCard key={index} />)}
    </div>
  );
}

function listKey(tracker: TrackerId, accountId: number) {
  return [TRACKING_KEY, tracker, "list", accountId];
}

type TrackerSort = "recent" | "score" | "title";

// Within each order, the most recently changed first: a score or a title sort still reads best
// with the fresher entry of two equal ones on top.
const TRACKER_SORTERS: Record<TrackerSort, (a: TrackerListEntry, b: TrackerListEntry) => number> = {
  recent: (a, b) => (b.updatedAt ?? 0) - (a.updatedAt ?? 0),
  score: (a, b) => (b.score ?? -1) - (a.score ?? -1) || (b.updatedAt ?? 0) - (a.updatedAt ?? 0),
  title: (a, b) => a.title.localeCompare(b.title),
};

function TrackerList({ tracker, accountId, services }: { tracker: TrackerId; accountId: number; services: ReactNode }) {
  const { t } = useTranslation();
  const queryClient = useQueryClient();
  const list = useQuery({ queryKey: listKey(tracker, accountId), queryFn: () => hibiki.tracking.list(tracker) });
  const refresh = useMutation({
    mutationFn: () => hibiki.tracking.list(tracker, true),
    onSuccess: (entries) => queryClient.setQueryData(listKey(tracker, accountId), entries),
  });
  const [filter, setFilter] = useState<TrackerStatus | "all">("all");
  const trackerSearchSort = useUiStore((s) => s.trackerSearchSort);
  const [search, setSearch] = useState("");
  const [sort, setSort] = useState<TrackerSort>("recent");
  const [openId, setOpenId] = useState<number | null>(null);

  // Most recently changed first, as the services' own lists sort by default.
  const entries = useMemo(() => [...(list.data ?? [])].sort(TRACKER_SORTERS.recent), [list.data]);
  const counts = useMemo(() => {
    const map = new Map<TrackerStatus, number>();
    for (const entry of entries) if (entry.status) map.set(entry.status, (map.get(entry.status) ?? 0) + 1);
    return map;
  }, [entries]);
  const visible = useMemo(() => {
    const query = search.trim().toLowerCase();
    const byStatus = filter === "all" ? entries : entries.filter((entry) => entry.status === filter);
    const matched = query
      ? byStatus.filter((entry) => entry.title.toLowerCase().includes(query) || (entry.altTitle ?? "").toLowerCase().includes(query))
      : byStatus;
    return [...matched].sort(TRACKER_SORTERS[sort]);
  }, [entries, filter, search, sort]);
  const open = entries.find((entry) => entry.mediaId === openId) ?? null;

  return (
    <>
      <div className="mb-7 flex items-start gap-3 mobile:mb-4 mobile:gap-2">
        <div className="flex flex-1 flex-wrap gap-2 mobile:scrollbar-none mobile:-ml-4 mobile:flex-nowrap mobile:overflow-x-auto mobile:pl-4">
          <StatusChip active={filter === "all"} onClick={() => setFilter("all")} label={t("trackers.all")} count={entries.length} />
          {TRACKER_STATUSES.filter((status) => counts.has(status) || status === filter).map((status) => (
            <StatusChip
              key={status}
              active={filter === status}
              onClick={() => setFilter(status)}
              label={t(TRACKER_STATUS_LABEL_KEYS[status])}
              count={counts.get(status) ?? 0}
              icon={isMobile ? TRACKER_STATUS_ICONS[status] : undefined}
            />
          ))}
        </div>
        {!isMobile && trackerSearchSort && (
          <label className="flex h-9 w-52 shrink-0 items-center gap-2 rounded-full border border-border bg-text/3 px-3 text-muted transition-colors focus-within:border-text/25">
            <Search className="h-4 w-4 shrink-0" strokeWidth={2} />
            <input
              value={search}
              onChange={(event) => setSearch(event.target.value)}
              placeholder={t("trackers.searchPlaceholder")}
              aria-label={t("trackers.searchPlaceholder")}
              className="min-w-0 flex-1 bg-transparent text-sm text-text outline-hidden placeholder:text-muted"
            />
          </label>
        )}
        {!isMobile && trackerSearchSort && (
          <SelectDropdown
            floating
            options={[
              { id: "recent", label: t("trackers.sortRecent") },
              { id: "score", label: t("trackers.sortScore") },
              { id: "title", label: t("trackers.sortTitle") },
            ]}
            value={sort}
            onChange={(id) => setSort(id as TrackerSort)}
            placeholder={t("trackers.sortLabel")}
            className="w-44 shrink-0"
          />
        )}
        {services}
        <button
          onClick={() => refresh.mutate()}
          disabled={refresh.isPending || list.isFetching}
          title={t("trackers.refresh")}
          aria-label={t("trackers.refresh")}
          className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-text/6 text-muted transition-colors hover:bg-text/10 hover:text-text disabled:opacity-60 mobile:bg-transparent"
        >
          <RefreshCw className={cn("h-4 w-4", (refresh.isPending || list.isFetching) && "animate-spin")} strokeWidth={2} />
        </button>
      </div>
      {(list.error || refresh.error) && (
        <p className="mb-5 select-text text-sm text-rose-500">{t("common.loadFailed", { message: ((refresh.error ?? list.error) as Error).message })}</p>
      )}
      {list.isPending ? (
        <GridSkeleton />
      ) : visible.length === 0 ? (
        <EmptyState icon={ListChecks} text={
          entries.length === 0 ? t("trackers.empty", { name: trackerName(tracker) })
            : search.trim() ? t("trackers.searchEmpty", { query: search.trim() })
              : t("trackers.statusEmpty")
        } />
      ) : (
        <EntryGrid entries={visible} onOpen={setOpenId} />
      )}
      <EntryCardDialog accountId={accountId} entry={open} onClose={() => setOpenId(null)} />
    </>
  );
}

function StatusChip({ active, onClick, label, count, icon: Icon }: { active: boolean; onClick: () => void; label: string; count: number; icon?: typeof ListChecks }) {
  return (
    <button
      onClick={onClick}
      className={cn(
        "flex h-9 shrink-0 items-center gap-1.5 rounded-full px-4 text-[13px] font-semibold transition-colors mobile:px-3.5 mobile:text-sm mobile:font-medium",
        active ? "bg-accent text-accent-fg" : "bg-text/6 text-text/80 hover:bg-text/10 hover:text-text mobile:bg-text/5 mobile:text-muted",
      )}
    >
      {Icon && <Icon className="h-3.5 w-3.5" strokeWidth={2} />}
      {label}
      <span className={cn("text-xs", active ? "text-accent-fg/70" : "text-muted")}>{count}</span>
    </button>
  );
}

function progressText(entry: TrackerListEntry, t: TFunction): string {
  return t("trackers.progress", { done: entry.progress, total: entry.episodes ?? "?" });
}

// Opening a dialog changes only the selected id. Keep hundreds of poster trees untouched.
const EntryGrid = memo(function EntryGrid({ entries, onOpen }: { entries: TrackerListEntry[]; onOpen: (id: number) => void }) {
  return (
    <VirtualPosterGrid items={entries} layout="trackers">
      {entry => <EntryCard key={entry.mediaId} entry={entry} onOpen={() => onOpen(entry.mediaId)} />}
    </VirtualPosterGrid>
  );
});

function EntryCard({ entry, onOpen }: { entry: TrackerListEntry; onOpen: () => void }) {
  const { t } = useTranslation();
  // The badge row under the poster: how far the viewer got, with the score as its own badge (the
  // same shape the source cards use) rather than folded into the text.
  // The phone draws no badges, so there the score stays in the text.
  const meta = isMobile ? [progressText(entry, t), entry.score != null && `★ ${entry.score}`].filter(Boolean).join(" · ") : progressText(entry, t);
  // A column from the top: a plain button centres its content, and a card beside one with a longer name
  // stood lower than it.
  return (
    <button onClick={onOpen} className={cn("group flex w-full flex-col items-stretch justify-start text-left", CARD_OFFSCREEN)}>
      <PosterCard
        title={entry.title}
        posterUrl={entry.coverUrl}
        type={entry.format}
        year={entry.year}
        rating={entry.score}
        meta={meta}
        progress={entry.episodes ? (entry.progress / entry.episodes) * 100 : undefined}
      />
    </button>
  );
}

/** The open entry, desktop as a centred dialog and phone as a sheet. Closing keeps the last entry
 * on screen while the dialog leaves. */
function EntryCardDialog({ accountId, entry, onClose }: { accountId: number; entry: TrackerListEntry | null; onClose: () => void }) {
  const last = useRef<TrackerListEntry | null>(null);
  if (entry) last.current = entry;
  const shown = entry ?? last.current;
  if (isMobile) {
    return (
      <BottomSheet prewarm="shell" open={entry !== null} onClose={onClose} title={shown?.title}>
        {shown && <div className="px-4 pb-4"><EntryEditor accountId={accountId} key={`${shown.tracker}:${shown.mediaId}`} entry={shown} onClose={onClose} /></div>}
      </BottomSheet>
    );
  }
  return (
    <AnimatePresence>
      {entry && (
        <Modal wide onDismiss={onClose}>
          <EntryEditor accountId={accountId} key={`${entry.tracker}:${entry.mediaId}`} entry={entry} onClose={onClose} />
        </Modal>
      )}
    </AnimatePresence>
  );
}

/** The name a search by hand starts from: a Russian one on a Russian source (their titles often carry nothing else). */
function searchName(names: string[], source: SourceInfo | undefined): string {
  const russian = source?.lang?.toLowerCase().startsWith("ru") ? names.find((name) => /[а-яё]/i.test(name)) : undefined;
  return russian ?? names[0] ?? "";
}

/**
 * Opens the entry's title on the current source: straight away when it was linked before or is found
 * for sure (and linked then), otherwise the app's search with its name.
 */
function WatchButton({ entry, onClose }: { entry: TrackerListEntry; onClose: () => void }) {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const sources = useQuery({ queryKey: ["sources"], queryFn: () => hibiki.sources.list() });
  const activeSourceId = useUiStore((s) => s.activeSourceId);
  // The same source the app's search uses.
  const source = sources.data?.find((item) => item.id === activeSourceId) ?? sources.data?.[0];
  const find = useMutation({
    mutationFn: (sourceId: string) => hibiki.tracking.watchTarget(entry.tracker, entry.mediaId, sourceId),
    onSuccess: (target, sourceId) => {
      onClose();
      if (target.kind === "found") void navigate({ to: "/anime/$sourceId/$animeId", params: { sourceId, animeId: target.animeId } });
      else void navigate({ to: "/search", search: { q: searchName(target.names, source) } });
    },
  });

  if (sources.isSuccess && !source) return <p className="mt-4 text-[13px] text-muted">{t("trackers.watchNoSource")}</p>;
  return (
    <div className="mt-4">
      <button
        onClick={() => source && find.mutate(source.id)}
        disabled={!source || find.isPending}
        className="inline-flex h-10 items-center gap-2 rounded-xl bg-text px-4 text-sm font-semibold text-bg transition-opacity hover:opacity-90 disabled:opacity-60"
      >
        {find.isPending ? <Loader2 className="h-4 w-4 animate-spin" strokeWidth={2.25} /> : <Play className="h-4 w-4 fill-current" strokeWidth={2.25} />}
        {find.isPending ? t("trackers.watchFinding", { source: source?.name ?? "" }) : t("trackers.watchOn", { source: source?.name ?? "" })}
      </button>
      {find.isError && <p className="mt-1.5 select-text text-[13px] text-rose-500">{t("trackers.watchFailed", { error: (find.error as Error).message })}</p>}
    </div>
  );
}

/** How long episode presses gather before they go out as one change: a run of "+" is one request. */
function EntryEditor({ accountId, entry, onClose }: { accountId: number; entry: TrackerListEntry; onClose: () => void }) {
  const { t } = useTranslation();
  const tracker = entry.tracker;
  const [stateSlot, setStateSlot] = useState<HTMLElement | null>(null);
  const details = useQuery({ queryKey: [TRACKING_KEY, tracker, "media", entry.mediaId], queryFn: () => hibiki.tracking.media(tracker, entry.mediaId), staleTime: 60 * 60 * 1000 });

  const site = TRACKERS.find((item) => item.id === tracker)?.site ?? "";
  // The same badge row as the poster cards: format, year, episodes, then the score in amber.
  const metaBadges = <>
    {entry.format && <span className="rounded-md bg-text/10 px-1.5 py-0.5 text-[10px] font-bold uppercase tracking-wide text-muted">{entry.format}</span>}
    {entry.year != null && <span className="rounded-md bg-text/10 px-1.5 py-0.5 text-[10px] font-bold tabular-nums text-muted">{entry.year}</span>}
    {entry.episodes != null && <span className="rounded-md bg-text/10 px-1.5 py-0.5 text-[10px] font-bold text-muted">{t("common.episodesShort", { count: entry.episodes })}</span>}
    {entry.score != null && (
      <span className="flex items-center gap-1 rounded-md bg-amber-400/15 px-1.5 py-0.5 text-[10px] font-bold tabular-nums text-amber-600 dark:text-amber-400">
        <Star className="h-3 w-3 shrink-0 fill-current" strokeWidth={0} />
        {entry.score}
      </span>
    )}
  </>;
  // The services send HTML; the dialog draws plain text (see htmlToPlainText).
  const description = details.data?.description ? htmlToPlainText(details.data.description) : undefined;
  const coverUrl = tracker === "anilist" ? entry.coverUrl : details.data?.coverUrl ?? entry.coverUrl;

  return (
    <div className="flex gap-5 mobile:block">
      {!isMobile && (
        <div className="w-40 shrink-0">
          <div className="aspect-2/3 overflow-hidden rounded-xl bg-text/6 ring-1 ring-border">
            {coverUrl && <SmoothImage src={coverUrl} alt={entry.title} className="h-full w-full" />}
          </div>
        </div>
      )}
      <div className="min-w-0 flex-1">
        {!isMobile && <h2 className="pr-8 text-lg font-bold leading-snug tracking-[-.01em] text-text">{entry.title}</h2>}
        {entry.altTitle && <p className="mt-0.5 truncate text-sm text-muted">{entry.altTitle}</p>}
        <div className="mt-1.5 flex flex-wrap items-center gap-x-3 gap-y-1 text-[13px] text-muted">
          <span className="flex flex-wrap items-center gap-1.5">{metaBadges}</span>
          <a href={entry.url} target="_blank" rel="noreferrer" className="inline-flex items-center gap-1 font-semibold transition-colors hover:text-text">
            {t("trackers.openOn", { site })}
            <ExternalLink className="h-3 w-3" strokeWidth={2.25} />
          </a>
          <span ref={setStateSlot} aria-live="polite" className="min-w-0 text-xs" />
        </div>
        <WatchButton entry={entry} onClose={onClose} />

        <div className="mt-4">
          <TrackerEntryControls
            tracker={tracker}
            entry={entry}
            episodes={entry.episodes}
            version={entry.updatedAt}
            stateSlot={stateSlot}
            save={(change) => hibiki.tracking.saveEntry(tracker, entry.mediaId, { ...change, expectedUserId: accountId })}
          />
        </div>

        <div className="mt-3 border-t border-border pt-3">
          {details.isPending ? (
            <div className="space-y-2"><div className="skeleton h-3 w-full rounded-sm" /><div className="skeleton h-3 w-11/12 rounded-sm" /><div className="skeleton h-3 w-3/5 rounded-sm" /></div>
          ) : description ? (
            <p className="max-h-48 select-text overflow-y-auto whitespace-pre-line text-[13px] leading-relaxed text-text/80 mobile:max-h-none">{description}</p>
          ) : (
            <p className="text-[13px] text-muted">{details.isError ? t("trackers.detailsFailed") : t("trackers.noDescription")}</p>
          )}
        </div>
      </div>
    </div>
  );
}
