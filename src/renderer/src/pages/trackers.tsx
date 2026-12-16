import { useEffect, useMemo, useRef, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useTranslation } from "react-i18next";
import { AnimatePresence } from "motion/react";
import { useNavigate } from "@tanstack/react-router";
import { ExternalLink, ListChecks, Loader2, LogIn, Minus, Play, Plus, RefreshCw, Star, TriangleAlert } from "lucide-react";
import type { SourceInfo, TrackerEntryChange, TrackerId, TrackerListEntry, TrackerStatus } from "@shared/types";
import { useUiStore } from "@/stores/uiStore";
import { hibiki } from "@/lib/hibiki";
import { cn } from "@/lib/cn";
import { isMobile } from "@/lib/mobile";
import { TRACKING_KEY, useTrackerAccount } from "@/lib/tracking";
import { TRACKERS, TRACKER_STATUSES, TRACKER_STATUS_ICONS, TRACKER_STATUS_LABEL_KEYS, TrackerMark, scoreTone, trackerName } from "@/lib/trackers";
import { LibrarySegments } from "@/components/MobilePageHeader";
import { PosterCard, SkeletonCard } from "@/components/AnimeCard";
import { EmptyState } from "@/components/EmptyState";
import { TabButton } from "@/components/TabButton";
import { Modal } from "@/components/Modal";
import { BottomSheet } from "@/components/BottomSheet";
import { SmoothImage } from "@/components/SmoothImage";

/**
 * The accounts' own lists on AniList, MyAnimeList and Shikimori, one service to a tab, as the
 * services have them. An entry opens in a card where its status, episodes and score are changed;
 * each change goes to the service at once.
 */
export function TrackersPage() {
  const { t } = useTranslation();
  const [tracker, setTracker] = useState<TrackerId>("anilist");
  return (
    <div className="min-h-full bg-app-bg px-8 py-8 pb-16 mobile:px-4 mobile:pb-6 mobile:pt-4">
      {isMobile ? <LibrarySegments active="/trackers" /> : <h1 className="mb-4 text-xl font-bold tracking-[-.02em] text-text">{t("trackers.title")}</h1>}
      <div className="mb-5 flex border-b border-border mobile:mb-4">
        {TRACKERS.map((item) => (
          <TabButton key={item.id} active={tracker === item.id} onClick={() => setTracker(item.id)} layoutId="trackers-tab">
            <span className="flex items-center justify-center gap-2">
              <TrackerMark tracker={item.id} className="h-4 w-4" />
              {item.name}
            </span>
          </TabButton>
        ))}
      </div>
      {/* Keyed: each service's filter starts from "all". */}
      <TrackerTab key={tracker} tracker={tracker} />
    </div>
  );
}

function TrackerTab({ tracker }: { tracker: TrackerId }) {
  const { t } = useTranslation();
  const account = useTrackerAccount(tracker);
  const data = account.data;
  const signedIn = Boolean(data?.user);
  if (!data) return <GridSkeleton />;
  if (!data.configured) return <EmptyState icon={ListChecks} text={t("trackers.notConfigured", { name: trackerName(tracker) })} />;
  if (!signedIn) return <SignInPanel tracker={tracker} />;
  return (
    <>
      {data.needsSignIn && <SignInAgainBanner tracker={tracker} />}
      <TrackerList tracker={tracker} />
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
        <div className="mx-auto mb-5 flex h-14 w-14 items-center justify-center rounded-2xl bg-text/[.06] text-muted">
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
  return (
    <div className="grid grid-cols-5 gap-x-4 gap-y-6 xl:grid-cols-6 mobile:grid-cols-3 mobile:gap-x-3 mobile:gap-y-5">
      {Array.from({ length: 12 }).map((_, index) => <SkeletonCard key={index} />)}
    </div>
  );
}

function listKey(tracker: TrackerId) {
  return [TRACKING_KEY, tracker, "list"];
}

function TrackerList({ tracker }: { tracker: TrackerId }) {
  const { t } = useTranslation();
  const queryClient = useQueryClient();
  const list = useQuery({ queryKey: listKey(tracker), queryFn: () => hibiki.tracking.list(tracker) });
  const refresh = useMutation({
    mutationFn: () => hibiki.tracking.list(tracker, true),
    onSuccess: (entries) => queryClient.setQueryData(listKey(tracker), entries),
  });
  const [filter, setFilter] = useState<TrackerStatus | "all">("all");
  const [openId, setOpenId] = useState<number | null>(null);

  // Most recently changed first, as the services' own lists sort by default.
  const entries = useMemo(() => [...(list.data ?? [])].sort((a, b) => (b.updatedAt ?? 0) - (a.updatedAt ?? 0)), [list.data]);
  const counts = useMemo(() => {
    const map = new Map<TrackerStatus, number>();
    for (const entry of entries) if (entry.status) map.set(entry.status, (map.get(entry.status) ?? 0) + 1);
    return map;
  }, [entries]);
  const visible = filter === "all" ? entries : entries.filter((entry) => entry.status === filter);
  const open = entries.find((entry) => entry.mediaId === openId) ?? null;

  return (
    <>
      <div className="mb-6 flex items-start gap-2 mobile:mb-4">
        <div className="flex flex-1 flex-wrap gap-2 mobile:[scrollbar-width:none] mobile:-ml-4 mobile:flex-nowrap mobile:overflow-x-auto mobile:pl-4">
          <StatusChip active={filter === "all"} onClick={() => setFilter("all")} label={t("trackers.all")} count={entries.length} />
          {TRACKER_STATUSES.map((status) => (
            <StatusChip
              key={status}
              active={filter === status}
              onClick={() => setFilter(status)}
              label={t(TRACKER_STATUS_LABEL_KEYS[status])}
              count={counts.get(status) ?? 0}
              icon={TRACKER_STATUS_ICONS[status]}
            />
          ))}
        </div>
        <button
          onClick={() => refresh.mutate()}
          disabled={refresh.isPending || list.isFetching}
          title={t("trackers.refresh")}
          aria-label={t("trackers.refresh")}
          className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg text-muted transition-colors hover:bg-text/[.06] hover:text-text disabled:opacity-60 mobile:h-9 mobile:w-9 mobile:rounded-full"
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
        <EmptyState icon={ListChecks} text={entries.length === 0 ? t("trackers.empty", { name: trackerName(tracker) }) : t("trackers.statusEmpty")} />
      ) : (
        <div className="grid grid-cols-5 gap-x-4 gap-y-6 xl:grid-cols-6 mobile:grid-cols-3 mobile:gap-x-3 mobile:gap-y-5">
          {visible.map((entry) => <EntryCard key={entry.mediaId} entry={entry} onOpen={() => setOpenId(entry.mediaId)} />)}
        </div>
      )}
      <EntryCardDialog entry={open} onClose={() => setOpenId(null)} />
    </>
  );
}

function StatusChip({ active, onClick, label, count, icon: Icon }: { active: boolean; onClick: () => void; label: string; count: number; icon?: typeof ListChecks }) {
  return (
    <button
      onClick={onClick}
      className={cn(
        "flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-sm font-medium transition-colors mobile:shrink-0 mobile:rounded-full mobile:px-3.5 mobile:py-2",
        active ? "bg-accent text-accent-fg" : "bg-text/[.05] text-muted hover:bg-text/[.08] hover:text-text",
      )}
    >
      {Icon && <Icon className="h-3.5 w-3.5" strokeWidth={2} />}
      {label}
      <span className={cn("text-xs", active ? "text-accent-fg/70" : "text-muted")}>{count}</span>
    </button>
  );
}

function progressText(entry: TrackerListEntry, t: (key: string, options?: Record<string, unknown>) => string): string {
  return t("trackers.progress", { done: entry.progress, total: entry.episodes ?? "?" });
}

function EntryCard({ entry, onOpen }: { entry: TrackerListEntry; onOpen: () => void }) {
  const { t } = useTranslation();
  const meta = [progressText(entry, t), entry.score != null && `★ ${entry.score}`].filter(Boolean).join(" · ");
  return (
    <button onClick={onOpen} className="group block w-full text-left [contain-intrinsic-size:auto_440px] [content-visibility:auto] mobile:[content-visibility:visible]">
      <PosterCard
        title={entry.title}
        posterUrl={entry.coverUrl}
        type={entry.format}
        year={entry.year}
        meta={meta}
        progress={entry.episodes ? (entry.progress / entry.episodes) * 100 : undefined}
      />
    </button>
  );
}

/** The open entry, desktop as a centred dialog and phone as a sheet. Closing keeps the last entry
 * on screen while the dialog leaves. */
function EntryCardDialog({ entry, onClose }: { entry: TrackerListEntry | null; onClose: () => void }) {
  const last = useRef<TrackerListEntry | null>(null);
  if (entry) last.current = entry;
  const shown = entry ?? last.current;
  if (isMobile) {
    return (
      <BottomSheet open={entry !== null} onClose={onClose} title={shown?.title}>
        {shown && <div className="px-4 pb-4"><EntryEditor key={`${shown.tracker}:${shown.mediaId}`} entry={shown} onClose={onClose} /></div>}
      </BottomSheet>
    );
  }
  return (
    <AnimatePresence>
      {entry && (
        <Modal wide onDismiss={onClose}>
          <EntryEditor key={`${entry.tracker}:${entry.mediaId}`} entry={entry} onClose={onClose} />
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
const PROGRESS_SETTLE_MS = 700;

function EntryEditor({ entry, onClose }: { entry: TrackerListEntry; onClose: () => void }) {
  const { t } = useTranslation();
  const tracker = entry.tracker;
  const details = useQuery({ queryKey: [TRACKING_KEY, tracker, "media", entry.mediaId], queryFn: () => hibiki.tracking.media(tracker, entry.mediaId), staleTime: 60 * 60 * 1000 });

  // What was changed here and is not yet in the list the service sent back.
  const [draft, setDraft] = useState<TrackerEntryChange>({});
  const save = useMutation({
    mutationFn: (change: TrackerEntryChange) => hibiki.tracking.saveEntry(tracker, entry.mediaId, change),
  });
  const status = draft.status ?? entry.status;
  const progress = draft.progress ?? entry.progress;
  const score = draft.score !== undefined ? (draft.score || null) : entry.score;

  // Episode presses still gathering (see changeProgress); sent when the timer runs out.
  const progressTimer = useRef<number | null>(null);
  const queuedProgress = useRef<number | null>(null);

  // The service's answer arrived (the list reads again after every save): it is what shows now -
  // apart from episodes still gathering here, which it has not been sent yet.
  useEffect(() => setDraft((current) => (queuedProgress.current !== null ? { progress: current.progress } : {})), [entry.status, entry.progress, entry.score, entry.updatedAt]);

  const send = (change: TrackerEntryChange) => {
    setDraft((current) => ({ ...current, ...change }));
    save.mutate(change);
  };

  // Counted from the last press, not from what was drawn: presses faster than a render add up.
  const shownProgress = useRef(progress);
  shownProgress.current = queuedProgress.current ?? progress;
  const changeProgress = (delta: number) => {
    const value = shownProgress.current + delta;
    const next = Math.max(0, entry.episodes ? Math.min(value, entry.episodes) : value);
    shownProgress.current = next;
    setDraft((current) => ({ ...current, progress: next }));
    queuedProgress.current = next;
    if (progressTimer.current !== null) window.clearTimeout(progressTimer.current);
    progressTimer.current = window.setTimeout(() => {
      progressTimer.current = null;
      queuedProgress.current = null;
      save.mutate({ progress: next });
    }, PROGRESS_SETTLE_MS);
  };
  // Closed with presses still gathering: they go out anyway.
  useEffect(() => () => {
    if (progressTimer.current !== null) window.clearTimeout(progressTimer.current);
    if (queuedProgress.current !== null) void hibiki.tracking.saveEntry(tracker, entry.mediaId, { progress: queuedProgress.current });
  }, [tracker, entry.mediaId]);

  const site = TRACKERS.find((item) => item.id === tracker)?.site ?? "";
  const meta = [entry.format?.toUpperCase(), entry.year, entry.episodes && t("common.episodesShort", { count: entry.episodes })].filter(Boolean).join(" · ");
  const description = details.data?.description;

  return (
    <div className="flex gap-5 mobile:block">
      {!isMobile && (
        <div className="w-40 shrink-0">
          <div className="aspect-[2/3] overflow-hidden rounded-xl bg-text/[.06] ring-1 ring-border">
            {entry.coverUrl && <SmoothImage src={entry.coverUrl} alt={entry.title} className="h-full w-full" />}
          </div>
        </div>
      )}
      <div className="min-w-0 flex-1">
        {!isMobile && <h2 className="pr-8 text-lg font-bold leading-snug tracking-[-.01em] text-text">{entry.title}</h2>}
        {entry.altTitle && <p className="mt-0.5 truncate text-sm text-muted">{entry.altTitle}</p>}
        <div className="mt-1.5 flex flex-wrap items-center gap-x-3 gap-y-1 text-[13px] text-muted">
          {meta && <span>{meta}</span>}
          <a href={entry.url} target="_blank" rel="noreferrer" className="inline-flex items-center gap-1 font-semibold transition-colors hover:text-text">
            {t("trackers.openOn", { site })}
            <ExternalLink className="h-3 w-3" strokeWidth={2.25} />
          </a>
        </div>
        <WatchButton entry={entry} onClose={onClose} />

        <p className="mb-2 mt-4 text-xs font-semibold uppercase tracking-wide text-muted">{t("trackers.statusLabel")}</p>
        <div className="flex flex-wrap gap-1.5">
          {TRACKER_STATUSES.map((value) => {
            const Icon = TRACKER_STATUS_ICONS[value];
            return (
              <button
                key={value}
                onClick={() => value !== status && send({ status: value })}
                className={cn(
                  "flex items-center gap-1.5 rounded-lg px-2.5 py-1.5 text-[13px] font-medium transition-colors mobile:rounded-full mobile:px-3 mobile:py-2",
                  value === status ? "bg-accent text-accent-fg" : "bg-text/[.05] text-muted hover:bg-text/[.08] hover:text-text",
                )}
              >
                <Icon className="h-3.5 w-3.5" strokeWidth={2} />
                {t(TRACKER_STATUS_LABEL_KEYS[value])}
              </button>
            );
          })}
        </div>

        <div className="mt-4 flex flex-wrap gap-x-8 gap-y-4">
          <div>
            <p className="mb-2 text-xs font-semibold uppercase tracking-wide text-muted">{t("trackers.episodesLabel")}</p>
            <div className="flex items-center gap-1">
              <StepButton label={t("trackers.episodeLess")} disabled={progress <= 0} onClick={() => changeProgress(-1)}><Minus className="h-4 w-4" strokeWidth={2.5} /></StepButton>
              <span className="min-w-[4.5rem] text-center text-base font-bold tabular-nums text-text">
                {progress}<span className="font-medium text-muted"> / {entry.episodes ?? "?"}</span>
              </span>
              <StepButton label={t("trackers.episodeMore")} disabled={entry.episodes != null && progress >= entry.episodes} onClick={() => changeProgress(1)}><Plus className="h-4 w-4" strokeWidth={2.5} /></StepButton>
            </div>
          </div>
          <ScorePicker score={score} onPick={(value) => send({ score: value === score ? 0 : value })} />
        </div>

        <div className="mt-2 h-4 text-[11px] text-muted">
          {save.isPending || queuedProgress.current !== null ? (
            <span className="inline-flex items-center gap-1"><Loader2 className="h-3 w-3 animate-spin" strokeWidth={2.5} />{t("trackers.saving")}</span>
          ) : save.isError ? (
            <span className="select-text text-rose-500">{t("trackers.saveFailed", { error: (save.error as Error).message })}</span>
          ) : save.isSuccess ? (
            t("trackers.saved", { name: trackerName(tracker) })
          ) : null}
        </div>

        <div className="mt-3 border-t border-border pt-3">
          {details.isPending ? (
            <div className="space-y-2"><div className="skeleton h-3 w-full rounded" /><div className="skeleton h-3 w-11/12 rounded" /><div className="skeleton h-3 w-3/5 rounded" /></div>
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

function StepButton({ label, disabled, onClick, children }: { label: string; disabled?: boolean; onClick: () => void; children: React.ReactNode }) {
  return (
    <button
      onClick={onClick}
      disabled={disabled}
      aria-label={label}
      className="flex h-8 w-8 items-center justify-center rounded-lg bg-text/[.06] text-text transition-colors hover:bg-text/[.1] disabled:opacity-40 mobile:h-10 mobile:w-10 mobile:rounded-full"
    >
      {children}
    </button>
  );
}

function ScorePicker({ score, onPick }: { score: number | null; onPick: (value: number) => void }) {
  const { t } = useTranslation();
  const [hovered, setHovered] = useState<number | null>(null);
  const shown = hovered ?? score;
  return (
    <div className="min-w-0 mobile:w-full">
      <p className="mb-2 flex items-baseline gap-2 text-xs font-semibold uppercase tracking-wide text-muted">
        {t("trackers.scoreLabel")}
        <span className={cn("text-sm font-bold normal-case tracking-normal tabular-nums", shown == null ? "text-muted/60" : scoreTone(shown))}>{shown ?? "–"}</span>
        <span className="truncate text-[11px] font-medium normal-case tracking-normal">{shown == null ? t("trackers.noScore") : t(`detail.rating.labels.${shown}`)}</span>
      </p>
      <div className="flex gap-0.5" onMouseLeave={() => setHovered(null)}>
        {Array.from({ length: 10 }, (_, index) => index + 1).map((value) => (
          <button
            key={value}
            onMouseEnter={() => setHovered(value)}
            onClick={() => onPick(value)}
            aria-label={String(value)}
            className="group/star flex h-8 w-7 items-center justify-center rounded-md transition-colors hover:bg-text/[.06] mobile:h-11 mobile:w-auto mobile:flex-1"
          >
            <Star
              className={cn("h-[18px] w-[18px] transition-[color,transform] duration-150 group-hover/star:scale-110 mobile:h-6 mobile:w-6", shown != null && value <= shown ? cn(scoreTone(shown), "fill-current") : "text-muted/40")}
              strokeWidth={2}
            />
          </button>
        ))}
      </div>
    </div>
  );
}
