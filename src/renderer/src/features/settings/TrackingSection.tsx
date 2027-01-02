import { useEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { LogIn, LogOut, ArrowDownToLine, ChevronDown, FileUp, Radio, RefreshCw, TriangleAlert } from "lucide-react";
import { cn } from "@/lib/cn";
import { useUiStore } from "@/stores/uiStore";
import { SelectDropdown } from "@/components/SelectDropdown";
import { Switch } from "@/components/Switch";
import { hibiki } from "@/lib/hibiki";
import { useRelativeTime } from "@/lib/relativeTime";
import { TRACKING_KEY, isTracking, useTrackerAccount } from "@/lib/tracking";
import { TRACKERS, TrackerMark, trackerName } from "@/lib/trackers";
import type { LibraryCategory, TrackerId, TrackerImportPlan, TrackerImportProgress, TrackerImportReport } from "@shared/types";
import { SettingsSection, SettingsRow } from "./primitives";

/**
 * The list sites: each account, and bringing a list into the library - from a signed-in service or
 * from an exported file. AniList also mirrors the library once signed in (see core/tracking); the
 * others are shown and edited on the Trackers screen.
 */
export function TrackingSection() {
  const accounts = useTrackerAccounts();
  return (
    <SettingsSection>
      {TRACKERS.map((tracker) => <TrackerAccountRow key={tracker.id} tracker={tracker.id} />)}
      {accounts.every((account) => account.data) && <TrackingImportRow signedIn={TRACKERS.map((tracker) => tracker.id).filter((_, index) => isTracking(accounts[index].data))} />}
    </SettingsSection>
  );
}

function useTrackerAccounts() {
  return [useTrackerAccount("anilist"), useTrackerAccount("mal"), useTrackerAccount("shikimori")];
}

function TrackerAccountRow({ tracker }: { tracker: TrackerId }) {
  const { t } = useTranslation();
  const queryClient = useQueryClient();
  const account = useTrackerAccount(tracker);
  const [waiting, setWaiting] = useState(false);
  const name = trackerName(tracker);
  const signIn = useMutation({
    mutationFn: () => hibiki.tracking.signIn(tracker),
    onSuccess: () => setWaiting(true),
  });
  const setSync = useMutation({
    mutationFn: (on: boolean) => hibiki.tracking.setSync(tracker, on),
    onError: () => queryClient.invalidateQueries({ queryKey: [TRACKING_KEY, tracker] }),
  });
  const signOut = useMutation({
    mutationFn: () => hibiki.tracking.signOut(tracker),
    onError: () => queryClient.invalidateQueries({ queryKey: [TRACKING_KEY, tracker] }),
  });
  const data = account.data;
  // The browser came back: whichever way it went, stop saying it is awaited.
  useEffect(() => {
    if (data?.user || data?.signInError) setWaiting(false);
  }, [data?.user, data?.signInError]);
  if (!data) return null;
  const user = data.user;
  const anilist = tracker === "anilist";

  return (
    <SettingsRow icon={<TrackerMark tracker={tracker} className="h-[18px] w-[18px]" />}>
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          <p className="text-sm font-semibold text-text">{name}</p>
          {user ? (
            <div className="mt-2 flex items-center gap-2.5">
              {user.avatarUrl
                ? <img src={user.avatarUrl} alt="" className="h-8 w-8 shrink-0 rounded-full object-cover" />
                : <span className="h-8 w-8 shrink-0 rounded-full bg-text/10" />}
              <span className="truncate text-sm font-medium text-text">{user.name}</span>
            </div>
          ) : (
            <p className="mt-0.5 text-xs leading-relaxed text-muted">
              {!data.configured ? t("tracking.notConfigured", { name }) : anilist ? t("tracking.anilist.signedOutHint") : t("tracking.signedOutHint", { name })}
            </p>
          )}
        </div>
        {user && (
          <button
            onClick={() => signOut.mutate()}
            disabled={signOut.isPending}
            className="flex shrink-0 items-center gap-1.5 rounded-lg px-2.5 py-1.5 text-xs font-semibold text-muted transition-colors hover:bg-text/6 hover:text-text disabled:opacity-50"
          >
            <LogOut className="h-3.5 w-3.5" strokeWidth={2} />
            {t("tracking.anilist.signOut")}
          </button>
        )}
      </div>
      {data.needsSignIn && (
        <p className="mt-3 flex items-start gap-1.5 text-xs leading-relaxed text-amber-600 dark:text-amber-300">
          <TriangleAlert className="mt-0.5 h-3.5 w-3.5 shrink-0" strokeWidth={2} />
          {anilist ? t("tracking.anilist.expired") : t("trackers.expired", { name })}
        </p>
      )}
      {data.configured && (!user || data.needsSignIn) && (
        <button
          onClick={() => signIn.mutate()}
          disabled={signIn.isPending}
          className="mt-3 flex items-center gap-2 rounded-lg bg-text/8 px-3 py-1.5 text-sm font-semibold text-text transition-colors hover:bg-text/[.14] disabled:opacity-50 mobile:rounded-full mobile:px-4 mobile:py-2"
        >
          <LogIn className="h-4 w-4" strokeWidth={2} />
          {data.needsSignIn ? t("tracking.anilist.signInAgain") : t("trackers.signIn", { name })}
        </button>
      )}
      {waiting && !user && <p className="mt-2 text-xs leading-relaxed text-muted">{t("trackers.waiting")}</p>}
      {/* A failure is old news once the account works. */}
      {data.signInError && (!user || data.needsSignIn) && <p className="mt-2 select-text text-xs leading-relaxed text-rose-500">{t("trackers.signInFailed", { error: data.signInError })}</p>}
      {user && !data.needsSignIn && (
        <div className="mt-3 flex items-center gap-3 rounded-xl bg-text/4 px-3 py-2.5">
          <div className="min-w-0 flex-1">
            <p className="text-[13px] font-semibold text-text">{t("tracking.sync.title", { name })}</p>
            <p className="mt-0.5 text-xs leading-relaxed text-muted">{data.sync ? t("tracking.sync.on", { name }) : t("tracking.sync.off", { name })}</p>
          </div>
          <Switch checked={data.sync} onChange={(on) => setSync.mutate(on)} />
        </div>
      )}
      <PushStatus tracker={tracker} accountId={user && !data.needsSignIn ? user.id : null} showActivity={!!user && !data.needsSignIn && data.sync} />
    </SettingsRow>
  );
}

/** Whether what is watched here has reached the service: when it last did, or what waits and why. */
function PushStatus({ tracker, accountId, showActivity }: { tracker: TrackerId; accountId: number | null; showActivity: boolean }) {
  const { t } = useTranslation();
  const queryClient = useQueryClient();
  const relative = useRelativeTime();
  const key = [TRACKING_KEY, tracker, "pushStatus"];
  // Looked at again while on screen: a push goes and comes back without anything here being touched.
  const { data } = useQuery({ queryKey: key, queryFn: () => hibiki.tracking.pushStatus(tracker), staleTime: 0, refetchInterval: (query) => (query.state.data?.sending ? 700 : showActivity ? 5_000 : false) });
  const retry = useMutation({ mutationFn: () => hibiki.tracking.retryPushes(tracker), onSettled: () => queryClient.invalidateQueries({ queryKey: key }) });
  const resolve = useMutation({
    mutationFn: ({ id, action }: { id: number; action: "discard" | "recalculate" }) => hibiki.tracking.resolveHeldPushes(tracker, id, action),
    onSettled: () => queryClient.invalidateQueries({ queryKey: key }),
  });
  if (!data) return null;
  const sending = data.sending || retry.isPending;
  const minutes = data.nextAt === null ? null : Math.max(1, Math.ceil((data.nextAt - Date.now()) / 60_000));

  const held = data.heldAccounts?.map(({ userId, count }) => (
    <div key={userId} className="mt-2 rounded-xl border border-amber-400/25 bg-amber-400/6 px-3 py-2.5 text-xs">
      <p className="font-semibold text-text">{t("tracking.push.heldAfterRestore", { account: userId, count })}</p>
      {accountId !== userId && <p className="mt-1 text-muted">{t("tracking.push.heldSignIn")}</p>}
      <div className="mt-2 flex flex-wrap gap-2">
        {accountId === userId && <button type="button" disabled={resolve.isPending} onClick={() => resolve.mutate({ id: userId, action: "recalculate" })}
          className="rounded-lg bg-text/8 px-3 py-1.5 font-semibold text-text hover:bg-text/[.14] disabled:opacity-50">{t("tracking.push.recalculateHeld")}</button>}
        <button type="button" disabled={resolve.isPending} onClick={() => {
          if (window.confirm(t("tracking.push.discardHeldConfirm"))) resolve.mutate({ id: userId, action: "discard" });
        }} className="rounded-lg px-3 py-1.5 font-semibold text-muted hover:bg-text/8 disabled:opacity-50">{t("tracking.push.discardHeld")}</button>
      </div>
      {resolve.isError && resolve.variables?.id === userId && <p role="alert" className="mt-1 text-rose-500">{t("tracking.push.heldFailed")}</p>}
    </div>
  ));

  if (!showActivity) return <>{held}</>;
  if (data.pending === 0) {
    return <>
      {held}
      <p className="mt-2 px-3 text-xs leading-relaxed text-muted">
        {sending ? t("tracking.push.sending") : data.lastSentAt ? t("tracking.push.lastSent", { when: relative(data.lastSentAt) }) : t("tracking.push.nothing")}
      </p>
    </>;
  }
  return (
    <>
    {held}
    <div className="mt-2 flex items-center gap-3 rounded-xl border border-amber-400/25 bg-amber-400/6 px-3 py-2.5">
      <div className="min-w-0 flex-1 text-xs leading-relaxed">
        <p className="font-semibold text-text">{t("tracking.push.waiting", { count: data.pending })}</p>
        {data.error && <p className="mt-0.5 select-text wrap-break-word text-muted">{pushErrorText(data.error, t)}</p>}
        <p className="mt-0.5 text-muted">
          {[
            sending ? t("tracking.push.sending") : minutes !== null ? t("tracking.push.next", { minutes }) : null,
            data.lastSentAt ? t("tracking.push.lastSent", { when: relative(data.lastSentAt) }) : null,
          ].filter(Boolean).join(" · ")}
        </p>
      </div>
      <button
        type="button"
        onClick={() => retry.mutate()}
        disabled={sending}
        className="flex shrink-0 items-center gap-1.5 rounded-lg bg-text/8 px-3 py-1.5 text-xs font-semibold text-text transition-colors hover:bg-text/[.14] disabled:opacity-50 mobile:rounded-full mobile:py-2"
      >
        <RefreshCw className={cn("h-3.5 w-3.5", sending && "animate-spin")} strokeWidth={2} />
        {t("tracking.push.retry")}
      </button>
    </div>
    </>
  );
}

function pushErrorText(error: string, t: (key: string) => string): string {
  if (/\b429\b|too many requests|rate limit/i.test(error)) return t("tracking.push.busy");
  if (/fetch failed|network|timed? ?out|abort|ENOTFOUND|ECONN|EAI_AGAIN|unable to resolve|failed to connect/i.test(error)) return t("tracking.push.offline");
  return error;
}

/** What the import is about to do, title by title, before anything is done. */
function ImportPlan({ plan, sourceName, onApply, onCancel }: { plan: TrackerImportPlan; sourceName: string; onApply: () => void; onCancel: () => void }) {
  const { t } = useTranslation();
  const category = (id: LibraryCategory) => t(`library.categories.${id}`, { defaultValue: id });
  const found = plan.added.length + plan.changed.length + plan.unchanged;
  return (
    <div className="mt-3 rounded-xl bg-text/4 px-3.5 py-3 text-xs leading-relaxed">
      <p className="text-[13px] font-semibold text-text">{t("tracking.import.plan.title")}</p>
      <div className="mt-1.5 space-y-1">
        <PlanGroup title={t("tracking.import.plan.added", { count: plan.added.length })} items={plan.added} />
        <PlanGroup
          title={t("tracking.import.plan.changed", { count: plan.changed.length })}
          items={plan.changed.map(({ title, from, to }) => `${title}: ${category(from)} → ${category(to)}`)}
        />
        {plan.unchanged > 0 && <p className="text-muted">{t("tracking.import.plan.unchanged", { count: plan.unchanged })}</p>}
        <PlanGroup title={`${t("tracking.import.unmatched", { source: sourceName })}: ${plan.unmatched.length}`} items={plan.unmatched} />
        {plan.failed > 0 && <p className="text-muted">{t("tracking.import.failed", { count: plan.failed })}</p>}
      </div>
      <div className="mt-3 flex flex-wrap gap-2">
        <button type="button" onClick={onApply} disabled={found === 0} className="rounded-lg bg-text px-3.5 py-1.5 text-sm font-bold text-bg transition-opacity hover:opacity-90 disabled:opacity-50 mobile:rounded-full mobile:px-4 mobile:py-2">
          {t("tracking.import.action")}
        </button>
        <button type="button" onClick={onCancel} className="rounded-lg px-3 py-1.5 text-sm font-semibold text-muted transition-colors hover:bg-text/6 hover:text-text mobile:rounded-full mobile:px-4 mobile:py-2">
          {t("common.cancel")}
        </button>
      </div>
    </div>
  );
}

/** A count that opens into the titles behind it; nothing for none. */
function PlanGroup({ title, items }: { title: string; items: string[] }) {
  const [open, setOpen] = useState(false);
  if (items.length === 0) return null;
  return (
    <div>
      <button type="button" onClick={() => setOpen((value) => !value)} aria-expanded={open} className="inline-flex items-center gap-1 font-semibold text-text/85 transition-colors hover:text-text">
        {title}
        <ChevronDown className={cn("h-3.5 w-3.5 transition-transform", open && "rotate-180")} strokeWidth={2.5} />
      </button>
      {open && <ul className="mt-1 max-h-56 select-text list-disc space-y-0.5 overflow-y-auto pl-4 text-muted">{items.map((item, index) => <li key={index}>{item}</li>)}</ul>}
    </div>
  );
}

/** A signed-in service's list, or an exported file, into the library on a chosen source. */
function TrackingImportRow({ signedIn }: { signedIn: TrackerId[] }) {
  const { t } = useTranslation();
  const queryClient = useQueryClient();
  const sources = useQuery({ queryKey: ["sources"], queryFn: () => hibiki.sources.list() });
  const activeSourceId = useUiStore((s) => s.activeSourceId);
  const [picked, setPicked] = useState<string | null>(null);
  const sourceId = picked ?? activeSourceId ?? sources.data?.[0]?.id ?? "";
  const sourceName = sources.data?.find((source) => source.id === sourceId)?.name ?? sourceId;
  const [pickedTracker, setPickedTracker] = useState<TrackerId | null>(null);
  const tracker = pickedTracker && signedIn.includes(pickedTracker) ? pickedTracker : signedIn[0] ?? null;
  const fileInput = useRef<HTMLInputElement>(null);
  const [progress, setProgress] = useState<TrackerImportProgress | null>(null);
  const [report, setReport] = useState<TrackerImportReport | null>(null);
  const [unmatchedOpen, setUnmatchedOpen] = useState(false);
  useEffect(() => hibiki.tracking.onImportProgress(setProgress), []);
  // First what it would do, then - once agreed to - the doing.
  const [plan, setPlan] = useState<TrackerImportPlan | null>(null);
  const prepare = useMutation({
    mutationFn: async (from: { tracker: TrackerId } | { file: File }) =>
      hibiki.tracking.prepareImport("file" in from ? { fileName: from.file.name, content: await from.file.text() } : from, sourceId),
    onMutate: () => {
      apply.reset();
      setPlan(null);
      setReport(null);
      setProgress(null);
      setUnmatchedOpen(false);
    },
    onSuccess: setPlan,
    onSettled: () => setProgress(null),
  });
  const apply = useMutation({
    mutationFn: (planId: number) => hibiki.tracking.applyImport(planId),
    onMutate: () => setPlan(null),
    onSuccess: setReport,
    onSettled: () => queryClient.invalidateQueries({ queryKey: ["library"] }),
  });
  const pending = prepare.isPending || apply.isPending;
  const error = prepare.error ?? apply.error;

  return (
    <SettingsRow icon={<ArrowDownToLine className="h-[18px] w-[18px]" strokeWidth={2} />}>
      <p className="text-sm font-semibold text-text">{t("tracking.import.title")}</p>
      <p className="mt-0.5 text-xs leading-relaxed text-muted">{t("tracking.import.hint")}</p>
      <div className="mt-3 flex flex-wrap items-center gap-2">
        <SelectDropdown
          className="min-w-48 flex-1"
          value={sourceId}
          // Worked out for the other source: no longer what would happen.
          onChange={(id) => { setPicked(id); setPlan(null); }}
          disabled={pending || !sources.data?.length}
          placeholder={t("tracking.import.source")}
          options={(sources.data ?? []).map((source) => ({
            id: source.id,
            label: source.name,
            icon: source.iconUrl ? <img src={source.iconUrl} alt="" className="h-full w-full object-cover" /> : <Radio className="h-3 w-3 text-muted" strokeWidth={1.75} />,
            // An Aniyomi extension (Android), the way the Sources screen marks one.
            badge: source.id.startsWith("apk:") ? "APK" : undefined,
          }))}
        />
      </div>
      <div className="mt-2 flex flex-wrap items-center gap-2">
        {signedIn.length > 0 && tracker && (
          <>
            {signedIn.length > 1 && (
              <SelectDropdown
                className="min-w-40"
                value={tracker}
                onChange={(id) => setPickedTracker(id as TrackerId)}
                disabled={pending}
                placeholder={t("tracking.import.service")}
                options={signedIn.map((id) => ({ id, label: trackerName(id), icon: <TrackerMark tracker={id} className="h-3 w-3 text-muted" /> }))}
              />
            )}
            <button
              onClick={() => prepare.mutate({ tracker })}
              disabled={pending || !sourceId}
              className="rounded-lg bg-text/8 px-3 py-1.5 text-sm font-semibold text-text transition-colors hover:bg-text/[.14] disabled:opacity-50 mobile:rounded-full mobile:px-4 mobile:py-2"
            >
              {t("tracking.import.fromTracker", { name: trackerName(tracker) })}
            </button>
          </>
        )}
        <button
          onClick={() => fileInput.current?.click()}
          disabled={pending || !sourceId}
          className="flex items-center gap-1.5 rounded-lg bg-text/8 px-3 py-1.5 text-sm font-semibold text-text transition-colors hover:bg-text/[.14] disabled:opacity-50 mobile:rounded-full mobile:px-4 mobile:py-2"
        >
          <FileUp className="h-4 w-4" strokeWidth={2} />
          {t("tracking.import.fromFile")}
        </button>
        <input
          ref={fileInput}
          type="file"
          accept=".xml,.json,application/xml,text/xml,application/json"
          className="hidden"
          onChange={(event) => {
            const file = event.target.files?.[0];
            event.target.value = "";
            if (file) prepare.mutate({ file });
          }}
        />
      </div>
      {plan && <ImportPlan key={plan.id} plan={plan} sourceName={sourceName} onApply={() => apply.mutate(plan.id)} onCancel={() => setPlan(null)} />}
      {prepare.isPending && progress && progress.total > 0 && (
        <div className="mt-3">
          <p className="text-xs tabular-nums text-muted">{t("tracking.import.checking", { done: progress.done, total: progress.total })}</p>
          <div className="mt-1.5 h-1 overflow-hidden rounded-full bg-text/10">
            <div className="h-full rounded-full bg-accent-solid transition-[width] duration-300" style={{ width: `${(progress.done / progress.total) * 100}%` }} />
          </div>
        </div>
      )}
      {error && <p className="mt-2 select-text text-xs leading-relaxed text-rose-500">{t("tracking.import.error", { error: error.message })}</p>}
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
