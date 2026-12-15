import { useEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { ArrowDownToLine, ChevronDown, FileText, Info, LogIn, LogOut, Radio, TriangleAlert } from "lucide-react";
import { cn } from "@/lib/cn";
import { useUiStore } from "@/stores/uiStore";
import { SelectDropdown } from "@/components/SelectDropdown";
import { Switch } from "@/components/Switch";
import { hibiki } from "@/lib/hibiki";
import { AniListLogo } from "@/components/AniListLogo";
import { HibikiMark } from "@/components/HibikiMark";
import { MalLogo } from "@/components/MalLogo";
import { ShikimoriLogo } from "@/components/ShikimoriLogo";
import { trackingKeys, useTrackerAccount } from "@/lib/tracking";
import { TRACKERS, TRACKER_IDS } from "@shared/trackers";
import type { TrackerId, TrackerImportProgress, TrackerImportReport } from "@shared/types";
import { SettingsSection, SettingsRow } from "./primitives";

/**
 * External Lists: one card per tracker - its account, and bringing its lists in. Everything after
 * signing in runs by itself (see core/tracking), so this is the one place tracking asks anything
 * of the user.
 */
export function TrackingSection() {
  const { t } = useTranslation();
  // TODO: temporary switch - move to uiStore once it stops being a test aid. The default is the
  // OAuth application; for now the in-app window is on.
  const [inApp, setInApp] = useState(true);
  return (
    <SettingsSection>
      <SettingsRow icon={<FileText className="h-[18px] w-[18px]" strokeWidth={2} />}>
        <div className="flex items-center justify-between gap-3">
          <div className="min-w-0">
            <p className="text-sm font-semibold text-text">{t("tracking.signInMode.title")}</p>
            <p className="mt-0.5 text-xs leading-relaxed text-muted">{t("tracking.signInMode.hint")}</p>
          </div>
          <Switch checked={inApp} onChange={setInApp} />
        </div>
      </SettingsRow>
      {TRACKER_IDS.map((tracker) => <TrackerCard key={tracker} tracker={tracker} inApp={inApp} />)}
      <FileImportRow />
    </SettingsSection>
  );
}

/** The service's mark, in the app's own text colour. */
function TrackerIcon({ tracker, className }: { tracker: TrackerId; className?: string }) {
  switch (tracker) {
    case "anilist":
      return <AniListLogo className={className} />;
    case "shikimori":
      return <ShikimoriLogo className={className} />;
    case "mal":
      return <MalLogo className={className} />;
  }
}

function TrackerCard({ tracker, inApp }: { tracker: TrackerId; inApp: boolean }) {
  const { t } = useTranslation();
  const queryClient = useQueryClient();
  const descriptor = TRACKERS[tracker];
  const account = useTrackerAccount(tracker);
  const [waiting, setWaiting] = useState(false);
  const signIn = useMutation({
    mutationFn: () => hibiki.tracking.signIn(tracker, inApp),
    onSuccess: () => setWaiting(true),
  });
  const signOut = useMutation({
    mutationFn: () => hibiki.tracking.signOut(tracker),
    onSettled: () => queryClient.invalidateQueries({ queryKey: trackingKeys.all(tracker) }),
  });
  const data = account.data;
  // The browser came back: whichever way it went, stop saying it is awaited.
  useEffect(() => {
    if (data?.user || data?.signInError) setWaiting(false);
  }, [data?.user, data?.signInError]);
  if (!data) return null;
  const user = data.user;
  const name = descriptor.name;

  return (
    <>
      <SettingsRow icon={<TrackerIcon tracker={tracker} className="h-[18px] w-[18px]" />}>
        <div className="flex items-start justify-between gap-3">
          <div className="min-w-0">
            <p className="text-sm font-semibold text-text">{name}</p>
            {!descriptor.available ? (
              <p className="mt-0.5 text-xs leading-relaxed text-muted">{t("tracking.account.comingSoon", { tracker: name })}</p>
            ) : user ? (
              <div className="mt-2 flex items-center gap-2.5">
                {user.avatarUrl
                  ? <img src={user.avatarUrl} alt="" className="h-8 w-8 shrink-0 rounded-full object-cover" />
                  : <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-text/10"><HibikiMark className="h-4 w-4 text-muted" /></span>}
                <span className="truncate text-sm font-medium text-text">{user.name}</span>
              </div>
            ) : (
              <p className="mt-0.5 text-xs leading-relaxed text-muted">
                {data.configured
                  ? t("tracking.account.signedOutHint", { tracker: name })
                  : t("tracking.account.notConfigured", { tracker: name })}
              </p>
            )}
          </div>
          {descriptor.available && user && (
            <button
              onClick={() => signOut.mutate()}
              disabled={signOut.isPending}
              className="flex shrink-0 items-center gap-1.5 rounded-lg px-2.5 py-1.5 text-xs font-semibold text-muted transition-colors hover:bg-text/[.06] hover:text-text disabled:opacity-50"
            >
              <LogOut className="h-3.5 w-3.5" strokeWidth={2} />
              {t("tracking.account.signOut")}
            </button>
          )}
        </div>
        {descriptor.available && data.needsSignIn && (
          <p className="mt-3 flex items-start gap-1.5 text-xs leading-relaxed text-amber-600 dark:text-amber-300">
            <TriangleAlert className="mt-0.5 h-3.5 w-3.5 shrink-0" strokeWidth={2} />
            {t("tracking.account.expired", { tracker: name })}
          </p>
        )}
        {descriptor.available && data.configured && (!user || data.needsSignIn) && (
          <button
            onClick={() => signIn.mutate()}
            disabled={signIn.isPending}
            className="mt-3 flex items-center gap-2 rounded-lg bg-text/[.08] px-3 py-1.5 text-sm font-semibold text-text transition-colors hover:bg-text/[.14] disabled:opacity-50 mobile:rounded-full mobile:px-4 mobile:py-2"
          >
            <LogIn className="h-4 w-4" strokeWidth={2} />
            {data.needsSignIn ? t("tracking.account.signInAgain") : t("tracking.account.signIn", { tracker: name })}
          </button>
        )}
        {waiting && !user && <p className="mt-2 text-xs leading-relaxed text-muted">{t("tracking.account.waiting")}</p>}
        {data.signInError && <p className="mt-2 select-text text-xs leading-relaxed text-rose-500">{t("tracking.account.signInFailed", { error: data.signInError })}</p>}
        {descriptor.available && user && !data.needsSignIn && (
          <p className="mt-3 flex items-start gap-1.5 text-xs leading-relaxed text-muted">
            <Info className="mt-0.5 h-3.5 w-3.5 shrink-0" strokeWidth={2} />
            {t("tracking.account.howItWorks", { tracker: name })}
          </p>
        )}
      </SettingsRow>
      {descriptor.available && user && !data.needsSignIn && <TrackingImportRow tracker={tracker} />}
    </>
  );
}

/** A MAL XML export or a JSON list export, matched on the same source the tracker imports use. */
function FileImportRow() {
  const { t } = useTranslation();
  const queryClient = useQueryClient();
  const sources = useQuery({ queryKey: ["sources"], queryFn: () => hibiki.sources.list() });
  const activeSourceId = useUiStore((s) => s.activeSourceId);
  const [picked, setPicked] = useState<string | null>(null);
  const sourceId = picked ?? activeSourceId ?? sources.data?.[0]?.id ?? "";
  const fileInput = useRef<HTMLInputElement>(null);
  const [progress, setProgress] = useState<TrackerImportProgress | null>(null);
  const [report, setReport] = useState<TrackerImportReport | null>(null);
  useEffect(() => hibiki.tracking.onImportProgress(setProgress), []);
  const run = useMutation({
    mutationFn: async (file: File) => hibiki.tracking.importFile(sourceId, file.name, await file.text()),
    onMutate: () => {
      setReport(null);
      setProgress(null);
    },
    onSuccess: (result) => setReport(result),
    onSettled: () => {
      setProgress(null);
      void queryClient.invalidateQueries({ queryKey: ["library"] });
    },
  });

  return (
    <SettingsRow icon={<FileText className="h-[18px] w-[18px]" strokeWidth={2} />}>
      <p className="text-sm font-semibold text-text">{t("tracking.file.title")}</p>
      <p className="mt-0.5 text-xs leading-relaxed text-muted">{t("tracking.file.hint")}</p>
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
            badge: source.id.startsWith("apk:") ? "APK" : undefined,
          }))}
        />
        <input
          ref={fileInput}
          type="file"
          accept=".xml,.json,application/xml,application/json,text/xml"
          className="hidden"
          onChange={(event) => {
            const file = event.target.files?.[0];
            event.target.value = "";
            if (file) run.mutate(file);
          }}
        />
        <button
          onClick={() => fileInput.current?.click()}
          disabled={run.isPending || !sourceId}
          className="rounded-lg bg-text/[.08] px-3 py-1.5 text-sm font-semibold text-text transition-colors hover:bg-text/[.14] disabled:opacity-50 mobile:rounded-full mobile:px-4 mobile:py-2"
        >
          {t("tracking.file.action")}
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
      {report && <p className="mt-3 text-xs font-semibold leading-relaxed text-text">{t("tracking.import.result", { added: report.added, updated: report.updated, missing: report.unmatched.length })}</p>}
    </SettingsRow>
  );
}

function TrackingImportRow({ tracker }: { tracker: TrackerId }) {
  const { t } = useTranslation();
  const trackerName = TRACKERS[tracker].name;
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
    mutationFn: () => hibiki.tracking.importLibrary(tracker, sourceId),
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
      <p className="text-sm font-semibold text-text">{t("tracking.import.title", { tracker: trackerName })}</p>
      <p className="mt-0.5 text-xs leading-relaxed text-muted">{t("tracking.import.hint", { tracker: trackerName })}</p>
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
