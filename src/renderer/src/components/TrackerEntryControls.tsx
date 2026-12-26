import { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { useMutation } from "@tanstack/react-query";
import { useTranslation } from "react-i18next";
import { Loader2, Minus, Plus } from "lucide-react";
import type { TrackerEntryChange, TrackerId, TrackerStatus } from "@shared/types";
import { ScoreStar } from "./score/ScoreStar";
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
export function TrackerEntryControls({ tracker, entry, episodes, version, save, stateSlot }: {
  tracker: TrackerId;
  entry: TrackerEntryValues | null;
  episodes: number | null;
  /** Changes when the service's answer is in (the entry's update time): what is drawn resets to it. */
  version?: unknown;
  save: (change: TrackerEntryChange) => Promise<unknown>;
  /** Where "Saving", "Saved" and a failure are said: a place in the heading, so no empty line is kept for them here. */
  stateSlot: HTMLElement | null;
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
  // The slider is held: what it passes on the way is not what was chosen, so nothing goes out yet.
  const dragging = useRef(false);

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
    settleProgress();
  };
  const settleProgress = () => {
    if (progressTimer.current !== null) window.clearTimeout(progressTimer.current);
    progressTimer.current = null;
    if (dragging.current) return;
    progressTimer.current = window.setTimeout(() => {
      progressTimer.current = null;
      queuedProgress.current = null;
      const progressDelta = queuedDelta.current;
      queuedDelta.current = 0;
      if (progressDelta) mutation.mutate({ progressDelta });
      else setDraft(({ progress: _progress, ...rest }) => rest);
    }, PROGRESS_SETTLE_MS);
  };
  const release = () => {
    if (!dragging.current) return;
    dragging.current = false;
    if (queuedProgress.current !== null) settleProgress();
  };
  // Closed with presses still gathering: they go out anyway.
  useEffect(() => () => {
    if (progressTimer.current !== null) window.clearTimeout(progressTimer.current);
    if (queuedDelta.current) void latestSave.current({ progressDelta: queuedDelta.current }).catch((error: unknown) => useTrackerSaveErrorStore.getState().report(tracker, error instanceof Error ? error.message : String(error)));
  }, []);

  const onList = status !== null;

  const state = mutation.isPending || queuedProgress.current !== null ? (
    <span className="inline-flex items-center gap-1"><Loader2 className="h-3 w-3 animate-spin" strokeWidth={2.5} />{t("trackers.saving")}</span>
  ) : mutation.isError ? (
    <span className="select-text break-words text-rose-500">{t("trackers.saveFailed", { error: (mutation.error as Error).message })}</span>
  ) : mutation.isSuccess ? (
    t("trackers.saved", { name: trackerName(tracker) })
  ) : null;

  return (
    <div className="space-y-2">
      <div role="group" aria-label={t("trackers.statusLabel")} className="grid grid-cols-3 gap-1.5">
        {TRACKER_STATUSES.map((value) => {
          const Icon = TRACKER_STATUS_ICONS[value];
          const selected = value === status;
          return (
            <button
              key={value}
              onClick={() => !selected && send({ status: value })}
              aria-pressed={selected}
              className={cn(
                "flex min-w-0 flex-col items-center gap-1.5 rounded-xl px-1 py-2.5 text-xs ring-1 ring-inset transition-colors",
                selected ? "bg-accent/10 font-semibold text-text ring-accent/70" : "bg-text/5 font-medium text-muted ring-transparent hover:bg-text/8 hover:text-text",
              )}
            >
              <Icon className={cn("h-[18px] w-[18px]", selected && "text-accent-text")} strokeWidth={2} />
              <span className="max-w-full truncate">{t(TRACKER_STATUS_LABEL_KEYS[value])}</span>
            </button>
          );
        })}
      </div>

      {onList ? (
        <>
          <div className={PLATE}>
            <div className="flex items-center justify-between gap-3">
              <span className={PLATE_LABEL}>{t("trackers.episodesLabel")}</span>
              <div className="flex items-center gap-1">
                <StepButton label={t("trackers.episodeLess")} disabled={progress <= 0} onClick={() => changeProgress(-1)}><Minus className="h-4 w-4" strokeWidth={2.5} /></StepButton>
                <span className="min-w-16 text-center text-sm font-bold tabular-nums text-text">
                  {progress}<span className="font-medium text-muted"> / {episodes ?? "?"}</span>
                </span>
                <StepButton label={t("trackers.episodeMore")} disabled={episodes != null && progress >= episodes} onClick={() => changeProgress(1)}><Plus className="h-4 w-4" strokeWidth={2.5} /></StepButton>
              </div>
            </div>
            {!!episodes && (
              <input
                type="range"
                min={0}
                max={episodes}
                step={1}
                value={Math.min(progress, episodes)}
                aria-label={t("trackers.episodesLabel")}
                onPointerDown={() => { dragging.current = true; }}
                onPointerUp={release}
                onPointerCancel={release}
                onLostPointerCapture={release}
                onBlur={release}
                onChange={(event) => changeProgress(Number(event.target.value) - shownProgress.current)}
                // The app's own slider look (see .range-slider in globals.css), filled up to the episode.
                className="range-slider mt-2 w-full"
                style={{ "--fill": `${Math.min(100, (progress / episodes) * 100)}%` } as React.CSSProperties}
              />
            )}
          </div>
          <ScorePicker score={score} onPick={(value) => send({ score: value === score ? 0 : value })} />
        </>
      ) : (
        <p className="pt-1 text-xs leading-relaxed text-muted">{t("trackers.pickStatusToAdd", { name: trackerName(tracker) })}</p>
      )}
      {stateSlot && createPortal(state, stateSlot)}
    </div>
  );
}

const PLATE = "rounded-xl bg-text/5 px-3 py-2.5";
const PLATE_LABEL = "text-[13px] font-semibold text-text";

function StepButton({ label, disabled, onClick, children }: { label: string; disabled?: boolean; onClick: () => void; children: React.ReactNode }) {
  return (
    <button
      onClick={onClick}
      disabled={disabled}
      aria-label={label}
      className="flex h-8 w-8 items-center justify-center rounded-lg bg-text/6 text-text transition-colors hover:bg-text/10 disabled:opacity-40 mobile:h-10 mobile:w-10 mobile:rounded-full"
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
    <div className={PLATE}>
      <p className="flex items-baseline justify-between gap-3">
        <span className={PLATE_LABEL}>{t("trackers.scoreLabel")}</span>
        {shown == null
          ? <span className="text-xs text-muted">{t("trackers.noScore")}</span>
          : <span className="min-w-0 truncate text-xs text-muted"><span className={cn("text-sm font-bold tabular-nums", scoreTone(shown))}>{shown}</span> · {t(`detail.rating.labels.${shown}`)}</span>}
      </p>
      <div className="-mx-1.5 mt-1 flex" onMouseLeave={() => setHovered(null)}>
        {Array.from({ length: 10 }, (_, index) => index + 1).map((value) => (
          <button
            key={value}
            onMouseEnter={() => setHovered(value)}
            onClick={() => onPick(value)}
            aria-label={String(value)}
            className="group/star flex h-8 min-w-0 flex-1 items-center justify-center rounded-md transition-colors hover:bg-text/6 mobile:h-11"
          >
            <ScoreStar filled={shown != null && value <= shown} tone={shown != null ? scoreTone(shown) : ""} />
          </button>
        ))}
      </div>
    </div>
  );
}
