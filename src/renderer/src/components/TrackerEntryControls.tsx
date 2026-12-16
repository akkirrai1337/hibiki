import { useEffect, useRef, useState } from "react";
import { useMutation } from "@tanstack/react-query";
import { useTranslation } from "react-i18next";
import { Loader2, Minus, Plus, Star } from "lucide-react";
import type { TrackerEntryChange, TrackerId, TrackerStatus } from "@shared/types";
import { cn } from "@/lib/cn";
import { TRACKER_STATUSES, TRACKER_STATUS_ICONS, TRACKER_STATUS_LABEL_KEYS, scoreTone, trackerName } from "@/lib/trackers";
import { useTrackerSaveErrorStore } from "@/stores/trackerSaveErrorStore";

/** Episode presses this close together go out as one save. */
const PROGRESS_SETTLE_MS = 700;

export interface TrackerEntryValues {
  status: TrackerStatus | null;
  progress: number;
  /** 0-10, null when not rated. */
  score: number | null;
}

/**
 * An entry's status, episodes and score, each change sent to the service at once (episode presses
 * gathered for a moment first). The entry card on the Trackers screen and the title page's trackers
 * dialog both edit through this.
 *
 * `entry` null is a title not on the list yet: picking a status puts it there. Episodes and score
 * wait for that - a service needs a status to file an entry under, and guessing one for the person
 * would put the title somewhere they did not choose.
 */
export function TrackerEntryControls({ tracker, entry, episodes, version, save }: {
  tracker: TrackerId;
  entry: TrackerEntryValues | null;
  episodes: number | null;
  /** Changes when the service's answer is in (the entry's update time): what is drawn resets to it. */
  version?: unknown;
  save: (change: TrackerEntryChange) => Promise<unknown>;
}) {
  const { t } = useTranslation();
  // What was changed here and is not yet in what the service sent back.
  const [draft, setDraft] = useState<TrackerEntryChange>({});
  const latestSave = useRef(save);
  latestSave.current = save;
  // A save that fails once this is closed is told about elsewhere: nothing here is on screen any more.
  const mounted = useRef(true);
  useEffect(() => {
    mounted.current = true;
    return () => { mounted.current = false; };
  }, []);
  const reportClosed = (error: unknown) => {
    if (!mounted.current) useTrackerSaveErrorStore.getState().report(tracker, error instanceof Error ? error.message : String(error));
  };
  const mutation = useMutation({ mutationFn: (change: TrackerEntryChange) => latestSave.current(change), onError: reportClosed });
  const status = draft.status ?? entry?.status ?? null;
  const progress = draft.progress ?? entry?.progress ?? 0;
  const score = draft.score !== undefined ? (draft.score || null) : (entry?.score ?? null);

  // Episode presses still gathering (see changeProgress); sent when the timer runs out.
  const progressTimer = useRef<number | null>(null);
  const queuedDelta = useRef(0);
  const queuedProgress = useRef<number | null>(null);

  // The service's answer arrived: it is what shows now - apart from episodes still gathering here,
  // which it has not been sent yet.
  useEffect(() => setDraft((current) => (queuedProgress.current !== null ? { progress: current.progress } : {})), [entry?.status, entry?.progress, entry?.score, version]);

  const send = (change: TrackerEntryChange) => {
    setDraft((current) => ({ ...current, ...change }));
    mutation.mutate(change);
  };

  // Counted from the last press, not from what was drawn: presses faster than a render add up.
  const shownProgress = useRef(progress);
  shownProgress.current = queuedProgress.current ?? progress;
  const changeProgress = (delta: number) => {
    const value = shownProgress.current + delta;
    const next = Math.max(0, episodes ? Math.min(value, episodes) : value);
    queuedDelta.current += next - shownProgress.current;
    shownProgress.current = next;
    setDraft((current) => ({ ...current, progress: next }));
    queuedProgress.current = next;
    if (progressTimer.current !== null) window.clearTimeout(progressTimer.current);
    progressTimer.current = window.setTimeout(() => {
      progressTimer.current = null;
      queuedProgress.current = null;
      const progressDelta = queuedDelta.current;
      queuedDelta.current = 0;
      if (progressDelta) mutation.mutate({ progressDelta });
      else setDraft(({ progress: _, ...rest }) => rest);
    }, PROGRESS_SETTLE_MS);
  };
  // Closed with presses still gathering: they go out anyway.
  useEffect(() => () => {
    if (progressTimer.current !== null) window.clearTimeout(progressTimer.current);
    if (queuedDelta.current) void latestSave.current({ progressDelta: queuedDelta.current }).catch((error: unknown) => useTrackerSaveErrorStore.getState().report(tracker, error instanceof Error ? error.message : String(error)));
  }, []);

  const onList = status !== null;

  return (
    <div>
      <p className="mb-2 text-xs font-semibold uppercase tracking-wide text-muted">{t("trackers.statusLabel")}</p>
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

      {onList ? (
        <div className="mt-4 flex flex-wrap gap-x-8 gap-y-4">
          <div>
            <p className="mb-2 text-xs font-semibold uppercase tracking-wide text-muted">{t("trackers.episodesLabel")}</p>
            <div className="flex items-center gap-1">
              <StepButton label={t("trackers.episodeLess")} disabled={progress <= 0} onClick={() => changeProgress(-1)}><Minus className="h-4 w-4" strokeWidth={2.5} /></StepButton>
              <span className="min-w-[4.5rem] text-center text-base font-bold tabular-nums text-text">
                {progress}<span className="font-medium text-muted"> / {episodes ?? "?"}</span>
              </span>
              <StepButton label={t("trackers.episodeMore")} disabled={episodes != null && progress >= episodes} onClick={() => changeProgress(1)}><Plus className="h-4 w-4" strokeWidth={2.5} /></StepButton>
            </div>
          </div>
          <ScorePicker score={score} onPick={(value) => send({ score: value === score ? 0 : value })} />
        </div>
      ) : (
        <p className="mt-2.5 text-xs leading-relaxed text-muted">{t("trackers.pickStatusToAdd", { name: trackerName(tracker) })}</p>
      )}

      <div className="mt-2 h-4 text-[11px] text-muted">
        {mutation.isPending || queuedProgress.current !== null ? (
          <span className="inline-flex items-center gap-1"><Loader2 className="h-3 w-3 animate-spin" strokeWidth={2.5} />{t("trackers.saving")}</span>
        ) : mutation.isError ? (
          <span className="select-text text-rose-500">{t("trackers.saveFailed", { error: (mutation.error as Error).message })}</span>
        ) : mutation.isSuccess ? (
          t("trackers.saved", { name: trackerName(tracker) })
        ) : null}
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
