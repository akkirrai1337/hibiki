import { useEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { useQueries, useQueryClient } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import { FileText, Search } from "lucide-react";
import { TRACKERS, TRACKER_IDS } from "@shared/trackers";
import { mergeExternalEntries, type MergedExternalEntry } from "@shared/externalList";
import type { LibraryCategory, TrackerId, TrackerListEntry, TrackerStatus } from "@shared/types";
import { hibiki } from "@/lib/hibiki";
import { TRACKING_KEY } from "@/lib/tracking";
import { ALL_LIBRARY_CATEGORIES, LIBRARY_CATEGORY_ICONS, LIBRARY_CATEGORY_LABEL_KEYS } from "@/lib/libraryCategories";
import { AniListLogo } from "@/components/AniListLogo";
import { MalLogo } from "@/components/MalLogo";
import { ShikimoriLogo } from "@/components/ShikimoriLogo";
import { PosterImage } from "@/components/PosterImage";
import { FilterChip } from "@/components/FilterChip";
import { SelectDropdown } from "@/components/SelectDropdown";
import { cn } from "@/lib/cn";

type ServiceTab = TrackerId | "all";
type SortMode = "updated" | "title" | "score";

// TODO: turn on once every service can report favourites - Shikimori keeps them outside
// user_rates and MAL v2 has no favourites API at all. The filter itself is implemented below.
const SHOW_FAVOURITE_FILTER = false;

/** Cards mounted at first; the sentinel at the bottom adds another page as it nears the screen. */
const PAGE_SIZE = 48;

const SERVICE_BADGE: Record<TrackerId, { short: string; className: string }> = {
  anilist: { short: "AL", className: "bg-[#02a9ff]/85" },
  shikimori: { short: "Shiki", className: "bg-[#f7a500]/85" },
  mal: { short: "MAL", className: "bg-[#2e51a2]/85" },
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

  useEffect(
    () => hibiki.tracking.onChanged(() => {
      void queryClient.invalidateQueries({ queryKey: [TRACKING_KEY] });
      void queryClient.invalidateQueries({ queryKey: ["trackerList"] });
    }),
    [queryClient],
  );

  const accounts = useQueries({
    queries: TRACKER_IDS.map((tracker) => ({
      queryKey: [TRACKING_KEY, tracker, "account"],
      queryFn: () => hibiki.tracking.account(tracker),
      staleTime: 30_000,
    })),
  });
  const lists = useQueries({
    queries: TRACKER_IDS.map((tracker, index) => ({
      // Cached per service and kept for the session: switching tabs or coming back reuses it,
      // and tracking:changed (sign-in, import) is what invalidates it.
      queryKey: ["trackerList", tracker],
      queryFn: () => hibiki.tracking.list(tracker),
      enabled: Boolean(accounts[index].data?.user),
      staleTime: 5 * 60_000,
    })),
  });

  const entriesByTracker = new Map<TrackerId, TrackerListEntry[]>(
    TRACKER_IDS.map((tracker, index) => [tracker, lists[index].data ?? []]),
  );

  const shown = service === "all"
    ? TRACKER_IDS.flatMap((tracker) => entriesByTracker.get(tracker) ?? [])
    : entriesByTracker.get(service) ?? [];
  const merged = mergeExternalEntries(shown);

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
          <div className="mt-4 grid grid-cols-6 gap-x-3 gap-y-5 xl:grid-cols-7 mobile:grid-cols-4 mobile:gap-x-2.5 mobile:gap-y-4">
            {sorted.slice(0, limit).map((row) => <ExternalCard key={row.key} row={row} showServices={service === "all" || row.sources.length > 1} />)}
          </div>
          {loading && <div className="mt-4 flex justify-center"><Spinner className="h-5 w-5" /></div>}
          {limit < sorted.length && <div ref={sentinel} className="h-1" />}
        </>
      )}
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

// Posters that finished loading once stay visible when a card unmounts and comes back (filter or
// tab switch) instead of fading in again; the browser cache holds the bytes either way.
const loadedCovers = new Set<string>();

function Cover({ url }: { url: string | null }) {
  const { t } = useTranslation();
  const [loaded, setLoaded] = useState(() => Boolean(url && loadedCovers.has(url)));
  if (!url) return <div className="flex h-full items-center justify-center px-2 text-center text-[11px] text-muted">{t("common.noPoster")}</div>;
  return (
    <PosterImage
      lazy
      src={url}
      alt=""
      onLoad={() => {
        loadedCovers.add(url);
        setLoaded(true);
      }}
      className={cn("h-full w-full object-cover transition-[opacity,transform] duration-500 ease-out group-hover:scale-[1.035]", loaded ? "opacity-100" : "opacity-0")}
    />
  );
}

/** One poster card - the library's card, a size smaller: 6/7 columns here against its 5. */
function ExternalCard({ row, showServices }: { row: MergedExternalEntry; showServices: boolean }) {
  const { t } = useTranslation();
  const meta = [
    `${row.progress}${row.episodes ? ` / ${row.episodes}` : ""} ${t("externalLists.episodes")}`,
    row.score != null ? `${row.score}/10` : null,
  ].filter(Boolean).join(" · ");

  return (
    <div className="group min-w-0">
      <div className="relative aspect-[2/3] overflow-hidden rounded-lg bg-surface ring-1 ring-border transition-[transform,box-shadow] duration-300 ease-out group-hover:-translate-y-1 group-hover:shadow-[0_18px_36px_-8px_rgba(0,0,0,.6)] group-hover:ring-white/20">
        <Cover url={row.coverUrl} />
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
              <span key={source.tracker} className={cn("rounded px-1 py-px text-[9px] font-bold leading-[1.4] text-white shadow-sm", SERVICE_BADGE[source.tracker].className)}>
                {SERVICE_BADGE[source.tracker].short}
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
      <p className="mt-2 line-clamp-2 text-[13px] font-semibold leading-snug tracking-[-.01em] text-text/90 transition-colors group-hover:text-text mobile:text-[12px]">{row.title}</p>
      <p className="mt-0.5 line-clamp-1 text-[11px] text-muted">{meta}</p>
    </div>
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
