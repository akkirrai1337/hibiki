import { useEffect } from "react";
import { useTranslation } from "react-i18next";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { FileText } from "lucide-react";
import { TRACKERS, TRACKER_IDS } from "@shared/trackers";
import type { TrackerId, TrackerListEntry } from "@shared/types";
import { hibiki } from "@/lib/hibiki";
import { useTrackerAccount } from "@/lib/tracking";
import { AniListLogo } from "@/components/AniListLogo";
import { cn } from "@/lib/cn";

/**
 * Each service's own list, side by side but separate: what MAL says is MAL's, what Shikimori says
 * is Shikimori's. Merging them is the sync feature's job and happens on request, never silently
 * here - a combined row would hide that the two lists disagree.
 */
export function ExternalListsPage() {
  const { t } = useTranslation();
  const queryClient = useQueryClient();
  useEffect(
    () => hibiki.tracking.onChanged(() => void queryClient.invalidateQueries({ queryKey: ["trackerList"] })),
    [queryClient],
  );

  return (
    <div className="mx-auto w-full max-w-3xl px-6 py-8 mobile:px-4 mobile:pb-6 mobile:pt-2">
      <h1 className="text-xl font-bold tracking-[-.02em] text-text">{t("externalLists.title")}</h1>
      <p className="mt-1 text-sm leading-relaxed text-muted">{t("externalLists.hint")}</p>
      {TRACKER_IDS.map((tracker) => <TrackerListSection key={tracker} tracker={tracker} />)}
    </div>
  );
}

function TrackerIcon({ tracker, className }: { tracker: TrackerId; className?: string }) {
  return tracker === "anilist"
    ? <AniListLogo className={className} />
    : <FileText className={className} strokeWidth={2} />;
}

function TrackerListSection({ tracker }: { tracker: TrackerId }) {
  const { t } = useTranslation();
  const descriptor = TRACKERS[tracker];
  const account = useTrackerAccount(tracker);
  const signedIn = Boolean(account.data?.user);
  const list = useQuery({
    queryKey: ["trackerList", tracker],
    queryFn: () => hibiki.tracking.list(tracker),
    enabled: signedIn,
    staleTime: 60_000,
  });

  return (
    <section className="mt-7">
      <header className="flex items-center gap-2.5 border-b border-border pb-2">
        <TrackerIcon tracker={tracker} className="h-5 w-5" />
        <h2 className="text-base font-bold text-text">{descriptor.name}</h2>
        {account.data?.user && <span className="truncate text-xs text-muted">{account.data.user.name}</span>}
        {account.data?.needsSignIn && <span className="text-xs font-semibold text-amber-500">{t("externalLists.signInAgain")}</span>}
      </header>

      {!signedIn ? (
        <p className="py-4 text-sm leading-relaxed text-muted">{t("externalLists.signedOut", { tracker: descriptor.name })}</p>
      ) : list.isPending ? (
        <p className="py-4 text-sm text-muted">{t("externalLists.loading")}</p>
      ) : list.isError ? (
        <p className="select-text py-4 text-sm text-rose-500">{t("externalLists.error", { error: list.error instanceof Error ? list.error.message : String(list.error) })}</p>
      ) : (list.data?.length ?? 0) === 0 ? (
        <p className="py-4 text-sm text-muted">{t("externalLists.empty")}</p>
      ) : (
        <ul>{list.data?.map((entry) => <ListRow key={entry.mediaId} entry={entry} />)}</ul>
      )}
    </section>
  );
}

function ListRow({ entry }: { entry: TrackerListEntry }) {
  const { t } = useTranslation();
  return (
    <li className="flex items-center gap-3 border-b border-border/60 py-2.5">
      {entry.coverUrl
        ? <img src={entry.coverUrl} alt="" loading="lazy" className="h-14 w-10 shrink-0 rounded object-cover" />
        : <span className="h-14 w-10 shrink-0 rounded bg-text/10" />}
      <div className="min-w-0 flex-1">
        <p className="truncate text-sm font-semibold text-text">{entry.title}</p>
        {entry.altTitle && <p className="truncate text-xs text-muted">{entry.altTitle}</p>}
        <p className="mt-0.5 flex flex-wrap items-center gap-x-1.5 text-xs text-muted">
          <span className="tabular-nums">{entry.progress}{entry.episodes ? ` / ${entry.episodes}` : ""} {t("externalLists.episodes")}</span>
          <span aria-hidden>·</span>
          <span className={cn(entry.status === "completed" && "text-emerald-500", entry.status === "dropped" && "text-rose-400")}>
            {entry.status ? t(`tracking.status.${entry.status}`) : t("externalLists.noStatus")}
          </span>
          {entry.score != null && <><span aria-hidden>·</span><span className="tabular-nums">{entry.score}/10</span></>}
        </p>
      </div>
    </li>
  );
}
