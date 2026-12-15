import { useEffect, useState } from "react";
import { createPortal } from "react-dom";
import { useTranslation } from "react-i18next";
import { AnimatePresence, motion } from "motion/react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Radio, RefreshCw, Trash2, X } from "lucide-react";
import { hibiki } from "@/lib/hibiki";
import { syncSiteHistory } from "@/lib/historySync";
import { BottomSheet } from "@/components/BottomSheet";
import { Switch } from "@/components/Switch";
import { cn } from "@/lib/cn";
import { isMobile } from "@/lib/mobile";
import type { SourceInfo, SourceSetting } from "@shared/types";
import { forgetPersisted } from "@/lib/persistedQuery";
import { languageBadge } from "../language";
import { RowHeader } from "./rowParts";
import { AccountRow } from "./AccountRow";
import { LibrarySyncRow } from "./LibrarySyncRow";
import { PAGE_AREA } from "@/components/pageArea";

/** What the sources page can do with the source besides its settings; left out where there is only signing in to do. */
export interface SourceActions {
  /** The version an update would bring, null when there is none. The same as the installed one when only a player it depends on is newer. */
  updateTo: string | null;
  updating: boolean;
  error?: string;
  isApk: boolean;
  onUpdate: () => void;
  onUninstall: () => void;
}

/**
 * Everything about one installed source in one window: what it is, its update, its settings, its removal.
 * Null `source` is the window closed. The phone's is a sheet, the desktop's a dialog.
 *
 * The app renders what a source declares - field types, not source names - so adding settings to a
 * source is a manifest change and nothing here has to learn about it. The one row that is not a
 * value is ACCOUNT: it stands for the sign-in block, which the app draws from the source's own
 * login/logout/getAccount, since a password field and a signed-in card are the same two states for
 * every source that has an account at all.
 */
export function SourceSettingsDialog({ source, actions, onClose }: { source: SourceInfo | null; actions?: SourceActions; onClose: () => void }) {
  if (isMobile) return (
    <BottomSheet
      open={source !== null}
      onClose={onClose}
      title={source && <SourceHeading source={source} actions={actions} />}
      footer={source && actions && <UninstallButton actions={actions} />}
    >
      {source && <div className="flex flex-col gap-5 px-3 pb-2 pt-3"><SourceBody source={source} actions={actions} /></div>}
    </BottomSheet>
  );
  return <AnimatePresence>{source && <DesktopDialog key="source" source={source} actions={actions} onClose={onClose} />}</AnimatePresence>;
}

function DesktopDialog({ source, actions, onClose }: { source: SourceInfo; actions?: SourceActions; onClose: () => void }) {
  const { t } = useTranslation();
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);

  return createPortal(
    <motion.div initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }} transition={{ duration: 0.15 }}>
      <div className="fixed inset-0 z-[60]" onClick={onClose}>
        <div className={cn("absolute bg-black/50", PAGE_AREA)} />
      </div>
      <div className={cn("pointer-events-none fixed z-[61] flex items-center justify-center p-6", PAGE_AREA)}>
        <motion.div
          role="dialog"
          aria-modal="true"
          aria-label={source.name}
          initial={{ y: 8 }}
          animate={{ y: 0 }}
          transition={{ type: "spring", stiffness: 500, damping: 45 }}
          className="pointer-events-auto flex max-h-[80vh] w-full max-w-lg flex-col overflow-hidden rounded-2xl border border-border bg-surface shadow-2xl"
        >
          <div className="flex items-center gap-3 border-b border-border px-5 py-4">
            <SourceHeading source={source} actions={actions} />
            <button
              onClick={onClose}
              aria-label={t("common.close")}
              className="flex h-8 w-8 items-center justify-center rounded-lg text-muted transition-colors hover:bg-text/[.06] hover:text-text"
            >
              <X className="h-4 w-4" strokeWidth={2} />
            </button>
          </div>
          <div className="flex flex-col gap-5 overflow-y-auto p-5"><SourceBody source={source} actions={actions} /></div>
          {actions && <div className="border-t border-border px-5 py-3"><UninstallButton actions={actions} /></div>}
        </motion.div>
      </div>
    </motion.div>,
    document.body,
  );
}

function SourceHeading({ source, actions }: { source: SourceInfo; actions?: SourceActions }) {
  const { t } = useTranslation();
  const facts = [source.lang ? languageBadge(source.lang) : null, source.version, actions?.isApk ? "APK" : null].filter(Boolean).join(" · ");
  return <div className="flex min-w-0 flex-1 items-center gap-3">
    <div className="flex h-10 w-10 shrink-0 items-center justify-center overflow-hidden rounded-full bg-text/[.06]">
      {source.iconUrl ? <img src={source.iconUrl} alt="" className="h-full w-full object-cover" /> : <Radio className="h-4 w-4 text-muted" strokeWidth={1.75} />}
    </div>
    <div className="min-w-0 flex-1">
      <p className="truncate text-[15px] font-bold text-text">{source.name}</p>
      <p className="truncate text-xs font-medium text-muted">{facts}{source.isNsfw && <span className="font-bold text-rose-400"> · {t("sources.nsfwBadge")}</span>}</p>
    </div>
  </div>;
}

function SourceBody({ source, actions }: { source: SourceInfo; actions?: SourceActions }) {
  const { t } = useTranslation();
  const rows = source.settings ?? [];
  return <>
    {actions && actions.updateTo !== null && (
      <button
        onClick={actions.onUpdate}
        disabled={actions.updating}
        className="flex min-h-10 w-full shrink-0 items-center justify-center gap-2 rounded-xl bg-text px-4 py-2.5 text-sm font-bold text-bg transition-opacity hover:opacity-90 disabled:opacity-60"
      >
        <RefreshCw className={cn("h-4 w-4", actions.updating && "animate-spin")} strokeWidth={2.25} />
        {t("sources.update")}{actions.updateTo !== source.version && ` · ${actions.updateTo}`}
      </button>
    )}
    {actions?.error && <p className="select-text text-xs text-rose-400">{actions.error}</p>}
    {rows.length === 0 && <p className="py-4 text-center text-sm text-muted">{t("sources.settingsEmpty")}</p>}
    {rows.map((row) =>
      row.type === "ACCOUNT" ? (
        <AccountRow key={row.key} sourceId={source.id} row={row} />
      ) : row.type === "LIBRARY_SYNC" ? (
        <LibrarySyncRow key={row.key} sourceId={source.id} row={row} />
      ) : (
        <ValueRow key={row.key} sourceId={source.id} row={row} />
      ),
    )}
  </>;
}

function UninstallButton({ actions }: { actions: SourceActions }) {
  const { t } = useTranslation();
  return <button
    onClick={actions.onUninstall}
    disabled={actions.updating}
    className="flex items-center gap-2 rounded-xl px-3 py-2 text-sm font-semibold text-rose-500 transition-colors hover:bg-rose-500/10 disabled:opacity-50 dark:text-rose-400 mobile:min-h-12 mobile:w-full mobile:justify-center mobile:bg-rose-500/10 mobile:active:bg-rose-500/20 -ml-3 mobile:ml-0"
  >
    <Trash2 className="h-4 w-4" strokeWidth={2} />
    {t("sources.uninstall")}
  </button>;
}

/** A MULTI_SELECT's value: the ids chosen. */
function parseChoices(value: string | undefined): string[] {
  try {
    const parsed: unknown = JSON.parse(value ?? "[]");
    return Array.isArray(parsed) ? parsed.filter((id): id is string => typeof id === "string") : [];
  } catch {
    return [];
  }
}

export function ValueRow({ sourceId, row }: { sourceId: string; row: SourceSetting }) {
  const queryClient = useQueryClient();
  const stored = useQuery({
    queryKey: ["sourceSettings", sourceId],
    queryFn: () => hibiki.sources.settings.read(sourceId),
  });
  const value = stored.data?.[row.key];

  const save = useMutation({
    mutationFn: (next: string | null) => hibiki.sources.settings.write(sourceId, row.key, next),
    onSuccess: (_, next) => {
      if (row.type === "HISTORY_SYNC" && next === "true") void syncSiteHistory(queryClient);
      // A changed setting (mirror, language, ...) can change what the source answers.
      forgetPersisted(sourceId);
      return queryClient.invalidateQueries({ queryKey: ["sourceSettings", sourceId] });
    },
  });

  if (row.type === "TOGGLE" || row.type === "ACTIVITY_SYNC" || row.type === "HISTORY_SYNC") {
    // A stored value wins; the manifest's default only decides what an untouched toggle shows.
    const checked = value === undefined ? row.default === true : value === "true";
    return (
      <div className="flex items-start gap-4">
        <RowHeader row={row} />
        <Switch checked={checked} onChange={(next) => save.mutate(String(next))} />
      </div>
    );
  }

  if (row.type === "SELECT" || row.type === "MULTI_SELECT") {
    const options = row.options ?? [];
    const multi = row.type === "MULTI_SELECT";
    const saved = value ?? (typeof row.default === "string" ? row.default : undefined);
    const chosen = multi ? parseChoices(saved) : [saved ?? options[0]?.id];
    const pick = (id: string) => {
      if (!multi) return save.mutate(id);
      const next = chosen.includes(id) ? chosen.filter((other) => other !== id) : [...chosen, id];
      save.mutate(JSON.stringify(next));
    };
    return (
      <div className="flex flex-col gap-2">
        <RowHeader row={row} />
        <div className="flex flex-wrap gap-1.5">
          {options.map((option) => (
            <button
              key={option.id}
              aria-pressed={chosen.includes(option.id)}
              // One change at a time: the next one is built on what this one stored.
              disabled={multi && (save.isPending || saved === undefined)}
              onClick={() => pick(option.id)}
              className={cn(
                "rounded-lg border px-2.5 py-1.5 text-xs font-semibold transition-colors",
                chosen.includes(option.id) ? "border-accent bg-accent text-accent-fg" : "border-border text-text/80 hover:bg-text/[.06]",
              )}
            >
              {option.title}
            </button>
          ))}
        </div>
      </div>
    );
  }

  return <TextRow row={row} value={value ?? (typeof row.default === "string" ? row.default : "")} onSave={(next) => save.mutate(next)} />;
}

function TextRow({ row, value, onSave }: { row: SourceSetting; value: string; onSave: (next: string) => void }) {
  const [draft, setDraft] = useState(value);
  useEffect(() => setDraft(value), [value]);
  return (
    <div className="flex flex-col gap-2">
      <RowHeader row={row} />
      <input
        value={draft}
        onChange={(event) => setDraft(event.target.value)}
        // Committed on blur and on Enter rather than per keystroke: every save crosses to the main
        // process and rewrites the source's store on disk.
        onBlur={() => draft !== value && onSave(draft)}
        onKeyDown={(event) => {
          if (event.key === "Enter") event.currentTarget.blur();
        }}
        className="w-full rounded-lg border border-border bg-text/[.04] px-3 py-2 text-sm text-text outline-none focus:border-accent"
      />
    </div>
  );
}
