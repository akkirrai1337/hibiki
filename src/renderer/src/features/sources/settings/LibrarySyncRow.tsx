// The source settings' library sync row: the switch, the first-run reconciliation and its choice dialog.
import { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { useTranslation } from "react-i18next";
import { motion } from "motion/react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { AlertTriangle, ArrowDownToLine, ArrowLeftRight, ArrowUpFromLine, Clock, Library, X, type LucideIcon } from "lucide-react";
import { hibiki } from "@/lib/hibiki";
import { Switch } from "@/components/Switch";
import { cn } from "@/lib/cn";
import { useBackHandler } from "@/lib/mobile";
import { DialogTitle } from "@/components/dialogParts";
import { planSize, planSync, type SyncDirection } from "@/lib/librarySync";
import type { SourceSetting } from "@shared/types";
import { forgetPersisted } from "@/lib/persistedQuery";
import { useSourceText, RowHeader, messageOf } from "./rowParts";
import { PAGE_AREA } from "@/components/pageArea";

/**
 * The library-sync switch, and the one question it has to ask.
 *
 * Turning it on is the only moment where both libraries already hold things and disagree. Someone
 * with fifty titles here and three in their account wants the fifty pushed; someone with ten here
 * and a hundred there wants the hundred pulled. Neither is the right default, so the switch stops
 * and asks - with the real counts, because a choice between "push" and "pull" is meaningless
 * without knowing which side is bigger.
 *
 * Turning it off asks nothing: stopping is never destructive.
 */
export function LibrarySyncRow({ sourceId, row }: { sourceId: string; row: SourceSetting }) {
  const { t } = useTranslation();
  const queryClient = useQueryClient();
  const [choosing, setChoosing] = useState(false);
  const [confirmingPull, setConfirmingPull] = useState(false);
  const [progress, setProgress] = useState<{ done: number; total: number } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const cancelled = useRef(false);

  const { title: rowTitle } = useSourceText(row);
  const stored = useQuery({
    queryKey: ["sourceSettings", sourceId],
    queryFn: () => hibiki.sources.settings.read(sourceId),
  });
  const enabled = stored.data?.[row.key] === undefined ? row.default === true : stored.data?.[row.key] === "true";

  const save = useMutation({
    mutationFn: (next: boolean) => hibiki.sources.settings.write(sourceId, row.key, String(next)),
    onSuccess: () => {
      // A changed setting (mirror, language, ...) can change what the source answers.
      forgetPersisted(sourceId);
      return queryClient.invalidateQueries({ queryKey: ["sourceSettings", sourceId] });
    },
  });

  // Both sides, fetched only once the switch is actually being turned on - listLibrary is a real
  // network walk through the account's pages, not something to do on every settings visit.
  const sides = useQuery({
    queryKey: ["librarySyncSides", sourceId],
    enabled: choosing,
    queryFn: async () => {
      const [localAll, remote] = await Promise.all([hibiki.library.list(), hibiki.sources.listLibrary(sourceId)]);
      return { local: localAll.filter((entry) => entry.sourceId === sourceId), remote };
    },
    staleTime: 0,
    gcTime: 0,
  });

  async function run(direction: SyncDirection) {
    if (!sides.data) return;
    const plan = planSync(direction, sides.data.local, sides.data.remote);
    const total = planSize(plan);
    cancelled.current = false;
    setError(null);
    setProgress({ done: 0, total });

    try {
      let done = 0;
      // One write at a time with a pause between them: this API rate limits, and fifty requests
      // fired at once is how a first sync turns into a wall of failures.
      for (const entry of plan.push) {
        if (cancelled.current) break;
        await hibiki.sources.syncLibraryEntry(sourceId, { animeId: entry.animeId, category: entry.category });
        setProgress({ done: ++done, total });
        await sleep(SYNC_WRITE_GAP_MS);
      }
      for (const entry of plan.pull) {
        if (cancelled.current) break;
        // Enough of a title to store and to draw a card from; opening it fills in the rest from
        // the source, the same way a title added from search does.
        await hibiki.library.upsert({
          animeId: entry.animeId,
          sourceId,
          category: entry.category,
          addedAt: Date.now(),
          anime: { id: entry.animeId, sourceId, russianName: entry.title ?? null, posterUrl: entry.posterUrl ?? null },
        });
        setProgress({ done: ++done, total });
      }
      for (const entry of plan.removeLocal) {
        if (cancelled.current) break;
        await hibiki.library.remove(sourceId, entry.animeId);
        setProgress({ done: ++done, total });
      }

      if (!cancelled.current) {
        save.mutate(true);
        setChoosing(false);
      }
    } catch (failure) {
      setError(messageOf(failure));
    } finally {
      setProgress(null);
      setConfirmingPull(false);
      queryClient.invalidateQueries({ queryKey: ["library"] });
    }
  }

  const plans = sides.data
    ? {
        push: planSync("push", sides.data.local, sides.data.remote),
        pull: planSync("pull", sides.data.local, sides.data.remote),
        merge: planSync("merge", sides.data.local, sides.data.remote),
      }
    : null;

  return (
    <div className="flex flex-col gap-3">
      <div className="flex items-start gap-4">
        <RowHeader row={row} />
        <Switch
          // `choosing` keeps it up while the question is open: flipping back down under a dialog
          // asking about it would read as the switch refusing.
          checked={enabled || choosing}
          onChange={(next) => {
            setError(null);
            if (next) setChoosing(true);
            else {
              setChoosing(false);
              save.mutate(false);
            }
          }}
        />
      </div>

      {choosing && (
        <SyncChoiceDialog
          title={rowTitle}
          // Only while nothing is being written: stopping half way through a first sync leaves
          // both libraries in a state nobody chose, so the way out during a run is Stop, not Esc.
          onDismiss={progress ? undefined : () => { setChoosing(false); setConfirmingPull(false); }}
        >
          {sides.isLoading && <p className="text-sm text-muted">{t("sources.syncCounting")}</p>}
          {sides.isError && <p className="select-text text-xs text-rose-400">{messageOf(sides.error)}</p>}

          {sides.data && plans && !progress && (
            <>
              <div className="flex items-center gap-2 rounded-lg bg-text/[.04] px-3 py-2">
                <Library className="h-4 w-4 shrink-0 text-muted" strokeWidth={2} />
                <p className="text-sm text-text">
                  {t("sources.syncCounts", { here: sides.data.local.length, there: sides.data.remote.length })}
                </p>
              </div>
              {confirmingPull ? (
                <>
                  {/* The only choice that deletes, so it says how many and asks again. */}
                  <div className="flex items-start gap-2">
                    <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-rose-400" strokeWidth={2} />
                    <p className="text-sm text-rose-400">
                      {t("sources.syncPullWarning", { count: plans.pull.removeLocal.length })}
                    </p>
                  </div>
                  <div className="flex flex-wrap gap-2">
                    <SyncButton label={t("sources.syncConfirmPull")} danger onClick={() => run("pull")} />
                    <SyncButton label={t("sources.syncBack")} onClick={() => setConfirmingPull(false)} />
                  </div>
                </>
              ) : (
                <div className="flex flex-col gap-2">
                  {/* An icon each, and the destructive one in red: the four differ by direction
                      more than by wording, and an arrow says a direction faster than a sentence
                      does. */}
                  <SyncChoice
                    icon={ArrowUpFromLine}
                    title={t("sources.syncPushTitle")}
                    description={t("sources.syncPushDescription", { count: plans.push.push.length })}
                    onClick={() => run("push")}
                  />
                  <SyncChoice
                    icon={ArrowDownToLine}
                    danger={plans.pull.removeLocal.length > 0}
                    title={t("sources.syncPullTitle")}
                    description={t("sources.syncPullDescription", { count: plans.pull.pull.length })}
                    onClick={() => (plans.pull.removeLocal.length > 0 ? setConfirmingPull(true) : run("pull"))}
                  />
                  <SyncChoice
                    icon={ArrowLeftRight}
                    title={t("sources.syncMergeTitle")}
                    description={t("sources.syncMergeDescription", {
                      up: plans.merge.push.length,
                      down: plans.merge.pull.length,
                    })}
                    onClick={() => run("merge")}
                  />
                  <SyncChoice
                    icon={Clock}
                    title={t("sources.syncForwardTitle")}
                    description={t("sources.syncForwardDescription")}
                    onClick={() => run("forward")}
                  />
                </div>
              )}
            </>
          )}

          {progress && (
            <div className="flex flex-col gap-2">
              <p className="text-sm text-text">{t("sources.syncProgress", { done: progress.done, total: progress.total })}</p>
              <div className="h-1.5 w-full overflow-hidden rounded-full bg-text/[.10]">
                <div
                  className="h-full rounded-full bg-accent transition-[width]"
                  style={{ width: `${progress.total === 0 ? 100 : (progress.done / progress.total) * 100}%` }}
                />
              </div>
              <SyncButton label={t("sources.syncCancel")} onClick={() => { cancelled.current = true; }} />
            </div>
          )}

          {error && <p className="select-text text-xs text-rose-400">{error}</p>}
        </SyncChoiceDialog>
      )}
    </div>
  );
}

/**
 * The reconciliation question, in front of the settings screen rather than inside it.
 *
 * Four choices and a warning do not belong in a list of switches - inline, the settings screen had
 * to be scrolled to read a decision that has to be made now, and the row it belonged to scrolled
 * out of sight while reading it. Its own dialog also gives the destructive choice somewhere to ask
 * again without the list shifting under the pointer.
 */
function SyncChoiceDialog({
  title,
  onDismiss,
  children,
}: {
  title: string;
  /** Absent while a run is in progress - see the call site. */
  onDismiss?: () => void;
  children: React.ReactNode;
}) {
  const { t } = useTranslation();
  // The phone's Back answers this question, not the sheet under it (and nothing while a run is on).
  useBackHandler(true, () => onDismiss?.());
  useEffect(() => {
    if (!onDismiss) return;
    const onKey = (event: KeyboardEvent) => {
      if (event.key !== "Escape") return;
      // Stops the settings screen behind this one from closing too - the topmost thing on screen
      // is what Escape is for.
      event.stopPropagation();
      onDismiss();
    };
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  }, [onDismiss]);

  return createPortal(
    <>
      <div className="fixed inset-0 z-[90]" onClick={onDismiss}>
        <div className={cn("absolute bg-black/50", PAGE_AREA)} />
      </div>
      <div className={cn("pointer-events-none fixed z-[91] flex items-center justify-center p-6", PAGE_AREA)}>
        <motion.div
          initial={{ opacity: 0, y: 8 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ type: "spring", stiffness: 500, damping: 45 }}
          className="pointer-events-auto flex max-h-[80vh] w-full max-w-md flex-col overflow-hidden rounded-2xl border border-border bg-surface shadow-2xl"
        >
          <div className="flex items-center gap-3 border-b border-border px-5 py-4">
            <div className="min-w-0 flex-1">
              <DialogTitle icon={ArrowLeftRight} tone="accent">{title}</DialogTitle>
            </div>
            {onDismiss && (
              <button
                onClick={onDismiss}
                title={t("sources.syncBack")}
                className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg text-muted transition-colors hover:bg-text/[.06] hover:text-text"
              >
                <X className="h-4 w-4" strokeWidth={2} />
              </button>
            )}
          </div>
          <div className="flex flex-col gap-3 overflow-y-auto p-5">{children}</div>
        </motion.div>
      </div>
    </>,
    document.body,
  );
}

function SyncChoice({
  icon: Icon,
  title,
  description,
  onClick,
  danger = false,
}: {
  icon: LucideIcon;
  title: string;
  description: string;
  onClick: () => void;
  danger?: boolean;
}) {
  return (
    <button
      onClick={onClick}
      className="flex items-start gap-3 rounded-lg border border-border px-3 py-2.5 text-left transition-colors hover:bg-text/[.06]"
    >
      <span
        className={cn(
          "mt-0.5 flex h-8 w-8 shrink-0 items-center justify-center rounded-lg",
          danger ? "bg-rose-400/[.12] text-rose-400" : "bg-text/[.06] text-muted",
        )}
      >
        <Icon className="h-4 w-4" strokeWidth={2} />
      </span>
      <span className="min-w-0">
        <span className="block text-sm font-semibold text-text">{title}</span>
        <span className="mt-0.5 block text-xs text-muted">{description}</span>
      </span>
    </button>
  );
}

function SyncButton({ label, onClick, danger = false }: { label: string; onClick: () => void; danger?: boolean }) {
  return (
    <button
      onClick={onClick}
      className={cn(
        "self-start rounded-lg border px-3 py-1.5 text-xs font-bold transition-colors",
        danger ? "border-rose-400/40 text-rose-400 hover:bg-rose-400/10" : "border-border text-text/80 hover:bg-text/[.06]",
      )}
    >
      {label}
    </button>
  );
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

// Enough of a gap that a first sync of a large library reads as steady work rather than a burst
// the API will start refusing.
const SYNC_WRITE_GAP_MS = 350;
