import { useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { LogIn, LogOut, ArrowDownToLine, ChevronDown, Info, Radio, TriangleAlert } from "lucide-react";
import { cn } from "@/lib/cn";
import { useUiStore } from "@/stores/uiStore";
import { SelectDropdown } from "@/components/SelectDropdown";
import { hibiki } from "@/lib/hibiki";
import { AniListLogo } from "@/components/AniListLogo";
import { TRACKING_KEY, useTrackerAccount } from "@/lib/tracking";
import type { TrackerImportProgress, TrackerImportReport } from "@shared/types";
import { SettingsSection, SettingsRow } from "./primitives";

/**
 * AniList: the account, and bringing its lists in. Everything after signing in runs by itself (see
 * core/tracking), so this is the one place tracking asks anything of the user.
 */
export function TrackingSection() {
  const { t } = useTranslation();
  const queryClient = useQueryClient();
  const account = useTrackerAccount();
  const [waiting, setWaiting] = useState(false);
  const signIn = useMutation({
    mutationFn: () => hibiki.tracking.signIn("anilist"),
    onSuccess: () => setWaiting(true),
  });
  const signOut = useMutation({
    mutationFn: () => hibiki.tracking.signOut("anilist"),
    onSettled: () => queryClient.invalidateQueries({ queryKey: [TRACKING_KEY] }),
  });
  const data = account.data;
  // The browser came back: whichever way it went, stop saying it is awaited.
  useEffect(() => {
    if (data?.user || data?.signInError) setWaiting(false);
  }, [data?.user, data?.signInError]);
  if (!data) return null;
  const user = data.user;

  return (
    <SettingsSection>
      <SettingsRow icon={<AniListLogo className="h-[18px] w-[18px]" />}>
        <div className="flex items-start justify-between gap-3">
          <div className="min-w-0">
            <p className="text-sm font-semibold text-text">AniList</p>
            {user ? (
              <div className="mt-2 flex items-center gap-2.5">
                {user.avatarUrl
                  ? <img src={user.avatarUrl} alt="" className="h-8 w-8 shrink-0 rounded-full object-cover" />
                  : <span className="h-8 w-8 shrink-0 rounded-full bg-text/10" />}
                <span className="truncate text-sm font-medium text-text">{user.name}</span>
              </div>
            ) : (
              <p className="mt-0.5 text-xs leading-relaxed text-muted">{data.configured ? t("tracking.anilist.signedOutHint") : t("tracking.anilist.notConfigured")}</p>
            )}
          </div>
          {user && (
            <button
              onClick={() => signOut.mutate()}
              disabled={signOut.isPending}
              className="flex shrink-0 items-center gap-1.5 rounded-lg px-2.5 py-1.5 text-xs font-semibold text-muted transition-colors hover:bg-text/[.06] hover:text-text disabled:opacity-50"
            >
              <LogOut className="h-3.5 w-3.5" strokeWidth={2} />
              {t("tracking.anilist.signOut")}
            </button>
          )}
        </div>
        {data.needsSignIn && (
          <p className="mt-3 flex items-start gap-1.5 text-xs leading-relaxed text-amber-600 dark:text-amber-300">
            <TriangleAlert className="mt-0.5 h-3.5 w-3.5 shrink-0" strokeWidth={2} />
            {t("tracking.anilist.expired")}
          </p>
        )}
        {data.configured && (!user || data.needsSignIn) && (
          <button
            onClick={() => signIn.mutate()}
            disabled={signIn.isPending}
            className="mt-3 flex items-center gap-2 rounded-lg bg-text/[.08] px-3 py-1.5 text-sm font-semibold text-text transition-colors hover:bg-text/[.14] disabled:opacity-50 mobile:rounded-full mobile:px-4 mobile:py-2"
          >
            <LogIn className="h-4 w-4" strokeWidth={2} />
            {data.needsSignIn ? t("tracking.anilist.signInAgain") : t("tracking.anilist.signIn")}
          </button>
        )}
        {waiting && !user && <p className="mt-2 text-xs leading-relaxed text-muted">{t("tracking.anilist.waiting")}</p>}
        {data.signInError && <p className="mt-2 select-text text-xs leading-relaxed text-rose-500">{t("tracking.anilist.signInFailed", { error: data.signInError })}</p>}
        {user && !data.needsSignIn && (
          <p className="mt-3 flex items-start gap-1.5 text-xs leading-relaxed text-muted">
            <Info className="mt-0.5 h-3.5 w-3.5 shrink-0" strokeWidth={2} />
            {t("tracking.anilist.howItWorks")}
          </p>
        )}
      </SettingsRow>
      {user && !data.needsSignIn && <TrackingImportRow />}
    </SettingsSection>
  );
}

function TrackingImportRow() {
  const { t } = useTranslation();
  const queryClient = useQueryClient();
  const sources = useQuery({ queryKey: ["sources"], queryFn: () => hibiki.sources.list() });
  const activeSourceId = useUiStore((s) => s.activeSourceId);
  const [picked, setPicked] = useState<string | null>(null);
  const sourceId = picked ?? activeSourceId ?? sources.data?.[0]?.id ?? "";
  const sourceName = sources.data?.find((source) => source.id === sourceId)?.name ?? sourceId;
  const [progress, setProgress] = useState<TrackerImportProgress | null>(null);
  const [report, setReport] = useState<TrackerImportReport | null>(null);
  const [unmatchedOpen, setUnmatchedOpen] = useState(false);
  useEffect(() => hibiki.tracking.onImportProgress(setProgress), []);
  const run = useMutation({
    mutationFn: () => hibiki.tracking.importLibrary("anilist", sourceId),
    onMutate: () => {
      setReport(null);
      setProgress(null);
      setUnmatchedOpen(false);
    },
    onSuccess: (result) => setReport(result),
    onSettled: () => {
      setProgress(null);
      void queryClient.invalidateQueries({ queryKey: ["library"] });
    },
  });

  return (
    <SettingsRow icon={<ArrowDownToLine className="h-[18px] w-[18px]" strokeWidth={2} />}>
      <p className="text-sm font-semibold text-text">{t("tracking.import.title")}</p>
      <p className="mt-0.5 text-xs leading-relaxed text-muted">{t("tracking.import.hint")}</p>
      <div className="mt-3 flex flex-wrap items-center gap-2">
        <SelectDropdown
          className="min-w-[12rem] flex-1"
          value={sourceId}
          onChange={setPicked}
          disabled={run.isPending || !sources.data?.length}
          placeholder={t("tracking.import.source")}
          options={(sources.data ?? []).map((source) => ({
            id: source.id,
            label: source.name,
            icon: source.iconUrl ? <img src={source.iconUrl} alt="" className="h-full w-full object-cover" /> : <Radio className="h-3 w-3 text-muted" strokeWidth={1.75} />,
            // An Aniyomi extension (Android), the way the Sources screen marks one.
            badge: source.id.startsWith("apk:") ? "APK" : undefined,
          }))}
        />
        <button
          onClick={() => run.mutate()}
          disabled={run.isPending || !sourceId}
          className="rounded-lg bg-text/[.08] px-3 py-1.5 text-sm font-semibold text-text transition-colors hover:bg-text/[.14] disabled:opacity-50 mobile:rounded-full mobile:px-4 mobile:py-2"
        >
          {t("tracking.import.action")}
        </button>
      </div>
      {run.isPending && progress && progress.total > 0 && (
        <div className="mt-3">
          <p className="text-xs tabular-nums text-muted">{t("tracking.import.running", { done: progress.done, total: progress.total })}</p>
          <div className="mt-1.5 h-1 overflow-hidden rounded-full bg-text/10">
            <div className="h-full rounded-full bg-accent-solid transition-[width] duration-300" style={{ width: `${(progress.done / progress.total) * 100}%` }} />
          </div>
        </div>
      )}
      {run.error && <p className="mt-2 select-text text-xs leading-relaxed text-rose-500">{t("tracking.import.error", { error: run.error instanceof Error ? run.error.message : String(run.error) })}</p>}
      {report && (
        <div className="mt-3 text-xs leading-relaxed">
          <p className="font-semibold text-text">{t("tracking.import.result", { added: report.added, updated: report.updated, missing: report.unmatched.length })}</p>
          {report.failed > 0 && <p className="mt-1 text-muted">{t("tracking.import.failed", { count: report.failed })}</p>}
          {report.unmatched.length > 0 && (
            <>
              <button onClick={() => setUnmatchedOpen((v) => !v)} className="mt-1.5 inline-flex items-center gap-1 font-semibold text-muted transition-colors hover:text-text">
                {t("tracking.import.unmatched", { source: sourceName })}
                <ChevronDown className={cn("h-3.5 w-3.5 transition-transform", unmatchedOpen && "rotate-180")} strokeWidth={2.5} />
              </button>
              {unmatchedOpen && <ul className="mt-1.5 max-h-56 select-text list-disc space-y-0.5 overflow-y-auto pl-4 text-muted">{report.unmatched.map((name) => <li key={name}>{name}</li>)}</ul>}
            </>
          )}
        </div>
      )}
    </SettingsRow>
  );
}
