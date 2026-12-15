import { useEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { useMutation, useQueries, useQuery, useQueryClient } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import { FileText, Minus, Plus, RefreshCw, Search } from "lucide-react";
import { TRACKERS, TRACKER_IDS } from "@shared/trackers";
import { mergeExternalEntries, type MergedExternalEntry } from "@shared/externalList";
import type { LibraryCategory, TrackerId, TrackerListEntry, TrackerStatus } from "@shared/types";
import { hibiki } from "@/lib/hibiki";
import { TRACKER_ACCOUNT_STALE_MS, TRACKER_LIST_STALE_MS, trackingKeys } from "@/lib/tracking";
import { ALL_LIBRARY_CATEGORIES, LIBRARY_CATEGORY_ICONS, LIBRARY_CATEGORY_LABEL_KEYS } from "@/lib/libraryCategories";
import { AniListLogo } from "@/components/AniListLogo";
import { MalLogo } from "@/components/MalLogo";
import { ShikimoriLogo } from "@/components/ShikimoriLogo";
import { PosterImage } from "@/components/PosterImage";
import { HibikiMark } from "@/components/HibikiMark";
import { FilterChip } from "@/components/FilterChip";
import { BottomSheet } from "@/components/BottomSheet";
import { SelectDropdown } from "@/components/SelectDropdown";
import { cn } from "@/lib/cn";

type ServiceTab = TrackerId | "all";
type SortMode = "updated" | "title" | "score";

// TODO: turn on once every service can report favourites - Shikimori keeps them outside
// user_rates and MAL v2 has no favourites API at all. The filter itself is implemented below.
const SHOW_FAVOURITE_FILTER = false;

/** Cards mounted at first; the sentinel at the bottom adds another page as it nears the screen. */
const PAGE_SIZE = 48;

/** Brand colour behind each service's mark, on posters and in the sheet. */
const SERVICE_BADGE: Record<TrackerId, string> = {
  anilist: "bg-[#02a9ff]/90",
  shikimori: "bg-[#f7a500]/90",
  mal: "bg-[#2e51a2]/90",
};

/** The library category a tracker status belongs to (rewatching is watching, as in the library). */
function categoryOf(status: TrackerStatus | null): LibraryCategory | null {
  switch (status) {
    case "watching":
    case "rewatching":
      return "watching";
    case "planned":
      return "planned";
    case "completed":
      return "completed";
    case "dropped":
      return "dropped";
    case "on_hold":
      return "on_hold";
    default:
      return null;
  }
}

function ServiceIcon({ tracker, className }: { tracker: TrackerId; className?: string }) {
  switch (tracker) {
    case "anilist":
      return <AniListLogo className={className} />;
    case "shikimori":
      return <ShikimoriLogo className={className} />;
    case "mal":
      return <MalLogo className={className} />;
  }
}

/**
 * Each service's own list, under one roof. The tabs pick a service or "All"; "All" merges them by
 * MAL id (shared/externalList) - additively, never hiding that two services disagree. The app's own
 * library stays separate; syncing these lists into it and between each other is a later button.
 */
export function ExternalListsPage() {
  const { t } = useTranslation();
  const queryClient = useQueryClient();
  const [service, setService] = useState<ServiceTab>("all");
  const [filter, setFilter] = useState<LibraryCategory | "all">("all");
  const [sort, setSort] = useState<SortMode>("updated");
  const [query, setQuery] = useState("");
  const [openedKey, setOpenedKey] = useState<string | null>(null);

  const accounts = useQueries({
    queries: TRACKER_IDS.map((tracker) => ({
      queryKey: trackingKeys.account(tracker),
      queryFn: () => hibiki.tracking.account(tracker),
      staleTime: TRACKER_ACCOUNT_STALE_MS,
    })),
  });
  const lists = useQueries({
    queries: TRACKER_IDS.map((tracker, index) => ({
      // Cached per service and kept for the session: switching tabs or coming back reuses it,
      // and tracking:changed (sign-in, import) is what invalidates it.
      queryKey: trackingKeys.list(tracker),
      queryFn: () => hibiki.tracking.list(tracker),
      enabled: Boolean(accounts[index].data?.user),
      staleTime: TRACKER_LIST_STALE_MS,
    })),
  });

  const connected = (tracker: TrackerId) => Boolean(accounts[TRACKER_IDS.indexOf(tracker)].data?.user);

  // Skips the disk cache for the services on screen and puts the answers into the query cache.
  const refresh = useMutation({
    mutationFn: async () => {
      const targets = service === "all" ? TRACKER_IDS.filter((tracker) => connected(tracker)) : [service];
      for (const tracker of targets) {
        queryClient.setQueryData(trackingKeys.list(tracker), await hibiki.tracking.list(tracker, true));
      }
    },
  });

  const entriesByTracker = new Map<TrackerId, TrackerListEntry[]>(
    TRACKER_IDS.map((tracker, index) => [tracker, lists[index].data ?? []]),
  );

  const shown = service === "all"
    ? TRACKER_IDS.flatMap((tracker) => entriesByTracker.get(tracker) ?? [])
    : entriesByTracker.get(service) ?? [];
  const merged = mergeExternalEntries(shown);
  // The sheet reads the fresh row, not a snapshot: after a save the list refetches and the open
  // sheet shows the new status/progress.
  const opened = openedKey ? merged.find((row) => row.key === openedKey) ?? null : null;

  const counts = new Map<LibraryCategory, number>();
  for (const row of merged) {
    const category = categoryOf(row.status);
    if (category) counts.set(category, (counts.get(category) ?? 0) + 1);
  }

  const needle = query.trim().toLowerCase();
  const visible = merged.filter((row) => {
    if (filter !== "all") {
      if (filter === "favorite" ? !row.sources.some((source) => source.favourite) : categoryOf(row.status) !== filter) return false;
    }
    if (!needle) return true;
    return [row.title, row.altTitle].some((name) => name?.toLowerCase().includes(needle));
  });
  const sorted = [...visible].sort((a, b) => {
    if (sort === "title") return a.title.localeCompare(b.title);
    if (sort === "score") return (b.score ?? -1) - (a.score ?? -1) || a.title.localeCompare(b.title);
    return (b.updatedAt ?? 0) - (a.updatedAt ?? 0) || a.title.localeCompare(b.title);
  });

  // Only a page of cards is mounted at first; the sentinel adds the next one as it approaches.
  const [limit, setLimit] = useState(PAGE_SIZE);
  useEffect(() => setLimit(PAGE_SIZE), [service, filter, sort, query]);
  const sentinel = useRef<HTMLDivElement | null>(null);
  useEffect(() => {
    const element = sentinel.current;
    if (!element) return;
    const observer = new IntersectionObserver(
      (entries) => {
        if (entries.some((entry) => entry.isIntersecting)) setLimit((current) => current + PAGE_SIZE);
      },
      { rootMargin: "800px 0px" },
    );
    observer.observe(element);
    return () => observer.disconnect();
  }, [sorted.length, limit]);

  const activeIndexes = service === "all" ? TRACKER_IDS.map((_, index) => index) : [TRACKER_IDS.indexOf(service)];
  const anyConnected = activeIndexes.some((index) => Boolean(accounts[index].data?.user));
  const loading = activeIndexes.some((index) => Boolean(accounts[index].data?.user) && lists[index].isLoading);
  const failures = activeIndexes.filter((index) => lists[index].isError);

  return (
    <div className="min-h-full bg-app-bg px-8 py-8 pb-16 mobile:px-4 mobile:pb-6 mobile:pt-4">
      <h1 className="text-xl font-bold tracking-[-.02em] text-text">{t("externalLists.title")}</h1>
      <p className="mt-1 text-sm leading-relaxed text-muted">{t("externalLists.hint")}</p>

      <div className="mt-5 flex flex-wrap gap-2 mobile:[scrollbar-width:none] mobile:-mx-4 mobile:flex-nowrap mobile:overflow-x-auto mobile:px-4">
        <FilterChip active={service === "all"} onClick={() => setService("all")} label={t("externalLists.allServices")} />
        {TRACKER_IDS.map((tracker) => (
          <FilterChip
            key={tracker}
            active={service === tracker}
            onClick={() => setService(tracker)}
            label={TRACKERS[tracker].name}
            icon={<ServiceIcon tracker={tracker} className="h-3.5 w-3.5" />}
          />
        ))}
      </div>

      {/* TODO: per-service chip sets once a service has a status the others lack. */}
      <div className="mt-3 flex flex-wrap gap-2 mobile:[scrollbar-width:none] mobile:-mx-4 mobile:flex-nowrap mobile:overflow-x-auto mobile:px-4">
        <FilterChip active={filter === "all"} onClick={() => setFilter("all")} label={t("library.filterAll")} count={merged.length} />
        {ALL_LIBRARY_CATEGORIES.filter((category) => category !== "favorite" || SHOW_FAVOURITE_FILTER).map((category) => {
          const Icon = LIBRARY_CATEGORY_ICONS[category];
          return (
            <FilterChip
              key={category}
              active={filter === category}
              onClick={() => setFilter(category)}
              label={t(LIBRARY_CATEGORY_LABEL_KEYS[category])}
              count={counts.get(category) ?? 0}
              icon={<Icon className="h-3.5 w-3.5" strokeWidth={2} />}
            />
          );
        })}
      </div>

      <div className="mt-4 flex items-center gap-2">
        <div className="relative min-w-0 flex-1">
          <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted" strokeWidth={2} />
          <input
            value={query}
            onChange={(event) => setQuery(event.target.value)}
            placeholder={t("externalLists.search")}
            className="w-full rounded-lg border border-border bg-text/[.03] py-2 pl-9 pr-3 text-sm text-text outline-none placeholder:text-muted focus:border-text/30"
          />
        </div>
        <SelectDropdown
          className="w-44 shrink-0"
          value={sort}
          onChange={(id) => setSort(id as SortMode)}
          placeholder={t("externalLists.sort")}
          options={[
            { id: "updated", label: t("externalLists.sortUpdated") },
            { id: "title", label: t("externalLists.sortTitle") },
            { id: "score", label: t("externalLists.sortScore") },
          ]}
        />
        <button
          type="button"
          onClick={() => refresh.mutate()}
          disabled={refresh.isPending || !anyConnected}
          aria-label={t("externalLists.refresh")}
          className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg border border-border bg-text/[.03] text-muted transition-colors hover:text-text disabled:opacity-50"
        >
          <RefreshCw className={cn("h-4 w-4", refresh.isPending && "animate-spin")} strokeWidth={2} />
        </button>
      </div>

      {failures.length > 0 && (
        <p className="mt-3 select-text text-xs leading-relaxed text-rose-500">
          {failures.map((index) => `${TRACKERS[TRACKER_IDS[index]].name}: ${lists[index].error instanceof Error ? lists[index].error.message : String(lists[index].error)}`).join(" · ")}
        </p>
      )}

      {!anyConnected ? (
        <EmptyState
          settings
          text={service === "all" ? t("externalLists.noAccounts") : t("externalLists.signedOut", { tracker: TRACKERS[service].name })}
        />
      ) : merged.length === 0 && loading ? (
        <LoadingState />
      ) : merged.length === 0 ? (
        <EmptyState text={t("externalLists.empty")} />
      ) : sorted.length === 0 ? (
        <EmptyState text={t("externalLists.categoryEmpty")} />
      ) : (
        <>
          <div className="mt-4 grid grid-cols-5 gap-x-4 gap-y-6 mobile:grid-cols-3 mobile:gap-x-3 mobile:gap-y-5">
            {sorted.slice(0, limit).map((row) => <ExternalCard key={row.key} row={row} showServices={service === "all" || row.sources.length > 1} onOpen={() => setOpenedKey(row.key)} />)}
          </div>
          {loading && <div className="mt-4 flex justify-center"><Spinner className="h-5 w-5" /></div>}
          {limit < sorted.length && <div ref={sentinel} className="h-1" />}
        </>
      )}
      <EntrySheet row={opened} onClose={() => setOpenedKey(null)} />
    </div>
  );
}

/** The app's loading mark - the ring the catalog and search screens use - centred. */
function Spinner({ className }: { className?: string }) {
  return <div className={cn("animate-spin rounded-full border-2 border-border border-t-accent", className ?? "h-7 w-7")} />;
}

function LoadingState() {
  return <div className="flex min-h-[40vh] items-center justify-center"><Spinner /></div>;
}

// Session memory for covers: a URL that loaded once fades instantly when its card comes back
// (Chromium's HTTP cache holds the bytes), and one that failed is not retried on every render -
// the app mark stays instead of a broken image flashing in.
const loadedCovers = new Set<string>();
const failedCovers = new Set<string>();

/**
 * A poster over the app mark: the mark fills the slot until the picture is really there, so a slow
 * or broken image never shows as an empty or broken frame.
 */
function Cover({ url, className, markClassName }: { url: string | null; className?: string; markClassName?: string }) {
  const [shown, setShown] = useState(false);
  // Read once: on the first load the fade should play, on a remount it should not.
  const [cachedAtMount] = useState(() => Boolean(url && loadedCovers.has(url)));
  const failed = Boolean(url && failedCovers.has(url));
  return (
    <div className={cn("relative overflow-hidden bg-surface", className)}>
      <div className="absolute inset-0 flex items-center justify-center">
        <HibikiMark className={cn("text-text/15", markClassName ?? "h-7 w-7")} />
      </div>
      {url && !failed && (
        <PosterImage
          lazy
          src={url}
          alt=""
          onLoad={() => {
            loadedCovers.add(url);
            setShown(true);
          }}
          onError={() => {
            failedCovers.add(url);
          }}
          className={cn(
            "relative h-full w-full object-cover transition-[opacity,transform] ease-out group-hover:scale-[1.035]",
            cachedAtMount ? "duration-0" : "duration-500",
            shown ? "opacity-100" : "opacity-0",
          )}
        />
      )}
    </div>
  );
}

/** One poster card - the library's card, at the library's grid rhythm. */
function ExternalCard({ row, showServices, onOpen }: { row: MergedExternalEntry; showServices: boolean; onOpen: () => void }) {
  const { t } = useTranslation();
  const meta = [
    `${row.progress}${row.episodes ? ` / ${row.episodes}` : ""} ${t("externalLists.episodes")}`,
    row.score != null ? `${row.score}/10` : null,
  ].filter(Boolean).join(" · ");

  return (
    <button type="button" onClick={onOpen} className="group min-w-0 text-left">
      <div className="relative aspect-[2/3] overflow-hidden rounded-xl bg-surface ring-1 ring-border transition-[transform,box-shadow] duration-300 ease-out group-hover:-translate-y-1 group-hover:shadow-[0_18px_36px_-8px_rgba(0,0,0,.6)] group-hover:ring-white/20">
        <Cover url={row.coverUrl} className="h-full w-full" />
        <div className="pointer-events-none absolute inset-0 bg-gradient-to-t from-black/95 via-black/55 to-transparent opacity-0 transition-opacity duration-300 group-hover:opacity-100" />
        <div className="pointer-events-none absolute inset-x-0 bottom-0 translate-y-1 p-2 opacity-0 transition-[opacity,transform] duration-300 group-hover:translate-y-0 group-hover:opacity-100">
          {row.sources.map((source) => (
            <p key={source.tracker} className="truncate text-[10px] leading-relaxed text-zinc-300">
              {TRACKERS[source.tracker].name} · {source.status ? t(`tracking.status.${source.status}`) : t("externalLists.noStatus")} · {source.progress}{source.episodes ? `/${source.episodes}` : ""}{source.score != null ? ` · ${source.score}` : ""}
            </p>
          ))}
        </div>
        {showServices && (
          <div className="absolute left-1.5 top-1.5 flex max-w-[calc(100%-3rem)] flex-wrap gap-1">
            {row.sources.map((source) => (
              <span key={source.tracker} title={TRACKERS[source.tracker].name} className={cn("flex h-4 w-4 items-center justify-center rounded-sm text-white shadow-sm", SERVICE_BADGE[source.tracker])}>
                <ServiceIcon tracker={source.tracker} className="h-2.5 w-2.5" />
              </span>
            ))}
          </div>
        )}
        {row.status && (
          <span className="absolute right-1.5 top-1.5 max-w-[calc(100%-3rem)] truncate rounded bg-black/65 px-1 py-px text-[9px] font-semibold text-white/90">
            {t(`tracking.status.${row.status}`)}
          </span>
        )}
      </div>
      <p className="mt-3 line-clamp-2 text-base font-semibold leading-snug tracking-[-.01em] text-text/90 transition-colors group-hover:text-text mobile:mt-2 mobile:text-[13px] mobile:leading-[1.25]">{row.title}</p>
      <p className="mt-1 line-clamp-1 text-sm text-muted mobile:mt-0.5 mobile:text-[11.5px]">{meta}</p>
    </button>
  );
}

/** Statuses the sheet offers. No rewatching: Shikimori resets episodes for it and MAL treats it
 * as a flag on top of a status, so it needs its own design. */
const EDITABLE_STATUSES: TrackerStatus[] = ["watching", "planned", "completed", "dropped", "on_hold"];

/** Synopsis text as the services send it (HTML tags, entities) turned into plain lines. */
function plainText(value: string | null | undefined): string {
  if (!value) return "";
  return value
    .replace(/<br\s*\/?>/gi, "\n")
    .replace(/<[^>]+>/g, "")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&#0?39;/g, "'")
    .replace(/&amp;/g, "&")
    .trim();
}

/**
 * One title across the services it is on: poster, synopsis and every service's own numbers, and a
 * form that writes status/episodes/score to the service picked at the top. The write goes through
 * the same provider the list came from, so each service's own rules apply.
 */
function EntrySheet({ row, onClose }: { row: MergedExternalEntry | null; onClose: () => void }) {
  const { t } = useTranslation();
  const queryClient = useQueryClient();
  const sources = row?.sources ?? [];
  const [picked, setPicked] = useState<TrackerId | null>(null);
  const active = sources.find((source) => source.tracker === picked) ?? sources[0] ?? null;

  const media = useQuery({
    // Disabled until an entry is picked; the fallback key is never fetched.
    queryKey: trackingKeys.media(active?.tracker ?? "anilist", active?.mediaId ?? 0),
    queryFn: () => {
      if (!active) throw new Error("no entry selected");
      return hibiki.tracking.media(active.tracker, active.mediaId);
    },
    enabled: Boolean(active),
    staleTime: 5 * 60_000,
  });

  const [status, setStatus] = useState("");
  const [progress, setProgress] = useState("0");
  const [score, setScore] = useState("0");
  // A new entry (or a refetched one) starts the form from what the service says.
  useEffect(() => {
    if (!active) return;
    setStatus(active.status ?? "");
    setProgress(String(active.progress));
    setScore(active.score != null ? String(active.score) : "0");
  }, [active?.tracker, active?.mediaId, active?.status, active?.progress, active?.score]);

  const save = useMutation({
    mutationFn: () => {
      if (!active) throw new Error("no entry selected");
      return hibiki.tracking.saveEntry(active.tracker, active.mediaId, {
        status: status === "" ? undefined : (status as TrackerStatus),
        progress: Math.max(0, Number(progress) || 0),
        score: Math.max(0, Math.min(10, Number(score) || 0)),
      });
    },
    onSuccess: () => {
      if (!active) return;
      // Show the write at once: the sheet's numbers and the card both read the query cache, and
      // the refetch below only confirms (or corrects) them a moment later.
      const next = {
        status: status === "" ? null : (status as TrackerStatus),
        progress: Math.max(0, Number(progress) || 0),
        score: Number(score) > 0 ? Number(score) : null,
      };
      queryClient.setQueryData<TrackerListEntry[]>(trackingKeys.list(active.tracker), (entries) =>
        entries?.map((entry) => entry.mediaId === active.mediaId ? { ...entry, ...next } : entry),
      );
      void queryClient.invalidateQueries({ queryKey: trackingKeys.list(active.tracker) });
      void queryClient.invalidateQueries({ queryKey: trackingKeys.media(active.tracker, active.mediaId) });
    },
  });

  if (!row) return null;
  const total = active?.episodes ?? media.data?.episodes ?? null;
  const description = plainText(media.data?.description);
  const fieldLabel = "w-16 shrink-0 text-xs text-muted";

  return (
    <BottomSheet open onClose={onClose} title={row.title}>
      <div className="px-1 pb-2">
        <div className="flex gap-3">
          <Cover url={row.coverUrl} className="h-36 w-24 shrink-0 rounded-xl ring-1 ring-border" markClassName="h-6 w-6" />
          <div className="min-w-0">
            <p className="text-base font-bold leading-tight text-text">{row.title}</p>
            {row.altTitle && <p className="mt-0.5 text-xs text-muted">{row.altTitle}</p>}
            <div className="mt-2 flex flex-wrap gap-1">
              {sources.map((source) => (
                <span key={source.tracker} className={cn("flex items-center gap-1 rounded px-1.5 py-0.5 text-[10px] font-bold text-white", SERVICE_BADGE[source.tracker])}>
                  <ServiceIcon tracker={source.tracker} className="h-2.5 w-2.5" />
                  {TRACKERS[source.tracker].name}
                </span>
              ))}
            </div>
            <p className="mt-2 text-xs tabular-nums leading-relaxed text-muted">
              {row.progress}{total ? ` / ${total}` : ""} {t("externalLists.episodes")}
              {row.score != null ? ` · ${row.score}/10` : ""}
              {row.status ? ` · ${t(`tracking.status.${row.status}`)}` : ""}
            </p>
          </div>
        </div>

        {description ? (
          <p className="mt-3 line-clamp-5 whitespace-pre-line text-xs leading-relaxed text-muted">{description}</p>
        ) : media.isPending ? (
          <div className="mt-3 flex justify-center"><Spinner className="h-5 w-5" /></div>
        ) : null}

        {sources.length > 1 && (
          <div className="mt-4 flex flex-wrap gap-1.5">
            {sources.map((source) => (
              <FilterChip
                key={source.tracker}
                active={active?.tracker === source.tracker}
                onClick={() => setPicked(source.tracker)}
                label={TRACKERS[source.tracker].name}
                icon={<ServiceIcon tracker={source.tracker} className="h-3 w-3" />}
              />
            ))}
          </div>
        )}

        {active && (
          <div className="mt-4 rounded-2xl border border-border bg-text/[.03] p-3.5">
            <p className="text-[10px] font-bold uppercase tracking-wide text-muted">{t("externalLists.edit", { tracker: TRACKERS[active.tracker].name })}</p>
            <div className="mt-3 flex items-center gap-2">
              <span className={fieldLabel}>{t("externalLists.fieldStatus")}</span>
              <SelectDropdown
                className="min-w-0 flex-1"
                value={status}
                onChange={setStatus}
                placeholder={t("externalLists.noStatus")}
                options={EDITABLE_STATUSES.map((value) => ({ id: value, label: t(`tracking.status.${value}`) }))}
              />
            </div>
            <div className="mt-2 flex items-center gap-2">
              <span className={fieldLabel}>{t("externalLists.fieldProgress")}</span>
              <div className="flex min-w-0 flex-1 items-center gap-1.5">
                <button type="button" onClick={() => setProgress(String(Math.max(0, (Number(progress) || 0) - 1)))} className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-text/[.06] text-text transition-colors hover:bg-text/[.12]">
                  <Minus className="h-3.5 w-3.5" strokeWidth={2.5} />
                </button>
                <input
                  value={progress}
                  onChange={(event) => setProgress(event.target.value.replace(/[^0-9]/g, ""))}
                  inputMode="numeric"
                  className="min-w-0 flex-1 rounded-lg border border-border bg-text/[.03] px-2 py-1.5 text-center text-sm tabular-nums text-text outline-none focus:border-text/30"
                />
                <button type="button" onClick={() => setProgress(String((Number(progress) || 0) + 1))} className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-text/[.06] text-text transition-colors hover:bg-text/[.12]">
                  <Plus className="h-3.5 w-3.5" strokeWidth={2.5} />
                </button>
                {total != null && <span className="shrink-0 text-xs tabular-nums text-muted">/ {total}</span>}
              </div>
            </div>
            <div className="mt-2 flex items-center gap-2">
              <span className={fieldLabel}>{t("externalLists.fieldScore")}</span>
              <SelectDropdown
                className="min-w-0 flex-1"
                value={score}
                onChange={setScore}
                placeholder={t("externalLists.fieldScore")}
                options={[
                  { id: "0", label: t("externalLists.noScore") },
                  ...Array.from({ length: 10 }, (_, index) => ({ id: String(index + 1), label: `${index + 1}/10` })),
                ]}
              />
            </div>
            <button
              type="button"
              onClick={() => save.mutate()}
              disabled={save.isPending}
              className="mt-3 flex w-full items-center justify-center gap-2 rounded-xl bg-accent px-3 py-2 text-sm font-semibold text-accent-fg transition-opacity disabled:opacity-60"
            >
              {save.isPending && <Spinner className="h-4 w-4 border-accent-fg/30 border-t-accent-fg" />}
              {t("externalLists.save")}
            </button>
            {save.isError && <p className="mt-2 select-text text-xs leading-relaxed text-rose-500">{save.error instanceof Error ? save.error.message : String(save.error)}</p>}
          </div>
        )}
      </div>
    </BottomSheet>
  );
}

function EmptyState({ text, settings = false }: { text: string; settings?: boolean }) {
  const { t } = useTranslation();
  return (
    <div className="flex min-h-[calc(100vh-300px)] items-center justify-center mobile:min-h-[40vh]">
      <div className="max-w-sm text-center">
        <div className="mx-auto mb-5 flex h-14 w-14 items-center justify-center rounded-2xl bg-text/[.06]">
          <FileText className="h-6 w-6 text-muted" strokeWidth={1.75} />
        </div>
        <p className="text-sm leading-6 text-muted">{text}</p>
        {settings && (
          <Link to="/settings" className="mt-4 inline-block rounded-full bg-text/[.08] px-4 py-2 text-sm font-semibold text-text transition-colors hover:bg-text/[.14]">
            {t("externalLists.openSettings")}
          </Link>
        )}
      </div>
    </div>
  );
}
