// The list sites. Signing in happens in the system browser and comes back on its own. With a source
// installed, a signed-in service's list can be brought into the library right here; without one there
// is nothing to match the titles against yet, so it is sign-in only (the import waits in Settings).
import { useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { ArrowDownToLine, Check, Loader2, LogIn } from "lucide-react";
import { cn } from "@/lib/cn";
import { hibiki } from "@/lib/hibiki";
import { useUiStore } from "@/stores/uiStore";
import { isTracking, useTrackerAccount } from "@/lib/tracking";
import { TRACKERS, TrackerMark } from "@/lib/trackers";
import type { TrackerId, TrackerImportProgress, TrackerImportReport } from "@shared/types";
import { StepHeading } from "./parts";

const TRACKER_TONES: Record<TrackerId, string> = {
  anilist: "bg-sky-500/10 text-sky-700 dark:text-sky-300",
  mal: "bg-indigo-500/10 text-indigo-700 dark:text-indigo-300",
  shikimori: "bg-emerald-500/10 text-emerald-700 dark:text-emerald-300",
};

export function TrackersStep() {
  const { t } = useTranslation();
  const sources = useQuery({ queryKey: ["sources"], queryFn: () => hibiki.sources.list() });
  const canImport = (sources.data?.length ?? 0) > 0;
  return (
    <div className="w-full">
      <StepHeading
        title={t("onboarding.trackers.title")}
        description={canImport ? t("onboarding.trackers.descriptionImport") : t("onboarding.trackers.description")}
      />
      <div className="mt-6 grid grid-cols-1 items-start gap-3 sm:mt-9 sm:grid-cols-3 sm:gap-4">
        {TRACKERS.map((tracker) => <TrackerCard key={tracker.id} service={tracker} canImport={canImport} />)}
      </div>
      <p className="mt-5 text-center text-xs leading-relaxed text-muted">{t("onboarding.trackers.later")}</p>
    </div>
  );
}

/** Whether any service is signed in - the step's button turns from "Skip" to the way on. */
export function useAnyTrackerSignedIn(): boolean {
  const accounts = [useTrackerAccount("anilist"), useTrackerAccount("mal"), useTrackerAccount("shikimori")];
  return accounts.some((account) => isTracking(account.data));
}

function TrackerCard({ service, canImport }: { service: (typeof TRACKERS)[number]; canImport: boolean }) {
  const { id: tracker, name, site } = service;
  const { t } = useTranslation();
  const account = useTrackerAccount(tracker);
  const [waiting, setWaiting] = useState(false);
  const signIn = useMutation({ mutationFn: () => hibiki.tracking.signIn(tracker), onSuccess: () => setWaiting(true) });
  const data = account.data;
  useEffect(() => {
    if (data?.user || data?.signInError) setWaiting(false);
  }, [data?.user, data?.signInError]);
  const signedIn = isTracking(data);

  return (
    <article className={cn("flex min-w-0 flex-col rounded-2xl border p-4 transition-colors", signedIn ? "border-accent/40 bg-accent/[.07]" : "border-border bg-surface/80")}>
      <div className="flex items-center gap-3">
        <span className={cn("flex h-11 w-11 shrink-0 items-center justify-center rounded-xl", TRACKER_TONES[tracker])}>
          <TrackerMark tracker={tracker} className="h-5 w-5" />
        </span>
        <div className="min-w-0 flex-1">
          <h2 className="truncate text-[15px] font-bold text-text">{name}</h2>
          <p className="truncate text-xs text-muted">{site}</p>
        </div>
        {signedIn && <Check aria-label={t("onboarding.trackers.connected")} className="h-5 w-5 shrink-0 text-accent-text" strokeWidth={2.5} />}
      </div>

      {signedIn && data?.user ? (
        <div className="mt-4 flex min-h-10 items-center gap-2.5">
          {data.user.avatarUrl
            ? <img src={data.user.avatarUrl} alt="" className="h-7 w-7 shrink-0 rounded-full object-cover" />
            : <span className="h-7 w-7 shrink-0 rounded-full bg-text/10" />}
          <span className="truncate text-[13px] font-semibold text-text">{data.user.name}</span>
        </div>
      ) : data && !data.configured ? (
        <p className="mt-4 text-xs leading-relaxed text-muted">{t("tracking.notConfigured", { name })}</p>
      ) : (
        <button
          type="button"
          onClick={() => signIn.mutate()}
          disabled={!data || signIn.isPending}
          className="mt-4 flex min-h-10 items-center justify-center gap-2 rounded-xl bg-text px-3 py-2 text-sm font-bold text-bg transition-opacity hover:opacity-90 disabled:opacity-50 mobile:rounded-full"
        >
          <LogIn className="h-4 w-4" strokeWidth={2} />
          {t("onboarding.trackers.signIn")}
        </button>
      )}
      {waiting && !signedIn && <p className="mt-2 text-xs leading-relaxed text-muted">{t("trackers.waiting")}</p>}
      {data?.signInError && !signedIn && <p className="mt-2 select-text text-xs leading-relaxed text-rose-500">{t("trackers.signInFailed", { error: data.signInError })}</p>}
      {signedIn && canImport && <ImportList tracker={tracker} />}
    </article>
  );
}

/** One service's list into the library, on the source picked as active (the first one installed). */
function ImportList({ tracker }: { tracker: TrackerId }) {
  const { t } = useTranslation();
  const queryClient = useQueryClient();
  const sources = useQuery({ queryKey: ["sources"], queryFn: () => hibiki.sources.list() });
  const activeSourceId = useUiStore((s) => s.activeSourceId);
  const source = sources.data?.find((item) => item.id === activeSourceId) ?? sources.data?.[0];
  const [progress, setProgress] = useState<TrackerImportProgress | null>(null);
  const [report, setReport] = useState<TrackerImportReport | null>(null);
  useEffect(() => hibiki.tracking.onImportProgress(setProgress), []);
  const run = useMutation({
    mutationFn: () => hibiki.tracking.importLibrary(tracker, source!.id),
    onMutate: () => { setReport(null); setProgress(null); },
    onSuccess: setReport,
    onSettled: () => {
      setProgress(null);
      void queryClient.invalidateQueries({ queryKey: ["library"] });
    },
  });
  if (!source) return null;

  return (
    <div className="mt-4 border-t border-border pt-3">
      {report ? (
        <p className="text-xs font-semibold leading-relaxed text-text">
          {t("tracking.import.result", { added: report.added, updated: report.updated, missing: report.unmatched.length })}
        </p>
      ) : run.isPending ? (
        <div>
          <p className="flex items-center gap-1.5 text-xs tabular-nums text-muted">
            <Loader2 className="h-3.5 w-3.5 animate-spin" strokeWidth={2} />
            {progress && progress.total > 0 ? t("tracking.import.running", { done: progress.done, total: progress.total }) : t("onboarding.trackers.importing")}
          </p>
          {progress && progress.total > 0 && (
            <div className="mt-1.5 h-1 overflow-hidden rounded-full bg-text/10">
              <div className="h-full rounded-full bg-accent-solid transition-[width] duration-300" style={{ width: `${(progress.done / progress.total) * 100}%` }} />
            </div>
          )}
        </div>
      ) : (
        <>
          <button
            type="button"
            onClick={() => run.mutate()}
            className="flex min-h-10 w-full items-center justify-center gap-2 rounded-xl bg-accent-solid px-3 text-sm font-bold text-accent-solid-fg transition-opacity hover:opacity-90 mobile:rounded-full"
          >
            <ArrowDownToLine className="h-4 w-4" strokeWidth={2} />
            {t("onboarding.trackers.import")}
          </button>
          <p className="mt-1.5 text-[11px] leading-snug text-muted">{t("onboarding.trackers.importInto", { source: source.name })}</p>
        </>
      )}
      {run.error && <p className="mt-2 select-text text-xs leading-relaxed text-rose-500">{t("tracking.import.error", { error: run.error instanceof Error ? run.error.message : String(run.error) })}</p>}
    </div>
  );
}
