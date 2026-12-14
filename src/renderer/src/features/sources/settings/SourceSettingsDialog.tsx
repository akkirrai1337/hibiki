import { useEffect, useState } from "react";
import { createPortal } from "react-dom";
import { useTranslation } from "react-i18next";
import { motion } from "motion/react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { X } from "lucide-react";
import { hibiki } from "@/lib/hibiki";
import { Switch } from "@/components/Switch";
import { cn } from "@/lib/cn";
import type { SourceInfo, SourceSetting } from "@shared/types";
import { forgetPersisted } from "@/lib/persistedQuery";
import { RowHeader } from "./rowParts";
import { AccountRow } from "./AccountRow";
import { LibrarySyncRow } from "./LibrarySyncRow";
import { PAGE_AREA } from "@/components/pageArea";

/**
 * One settings screen for every source.
 *
 * The app renders what a source declares - field types, not source names - so adding settings to a
 * source is a manifest change and nothing here has to learn about it. The one row that is not a
 * value is ACCOUNT: it stands for the sign-in block, which the app draws from the source's own
 * login/logout/getAccount, since a password field and a signed-in card are the same two states for
 * every source that has an account at all.
 */
export function SourceSettingsDialog({ source, onClose }: { source: SourceInfo; onClose: () => void }) {
  const { t } = useTranslation();
  const rows = source.settings ?? [];

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);

  return createPortal(
    <>
      <div className="fixed inset-0 z-[60]" onClick={onClose}>
        <div className={cn("absolute bg-black/50", PAGE_AREA)} />
      </div>
      <div className={cn("pointer-events-none fixed z-[61] flex items-center justify-center p-6", PAGE_AREA)}>
        <motion.div
          initial={{ opacity: 0, y: 8 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ type: "spring", stiffness: 500, damping: 45 }}
          className="pointer-events-auto flex max-h-[80vh] w-full max-w-lg flex-col overflow-hidden rounded-2xl border border-border bg-surface shadow-2xl"
        >
          <div className="flex items-center gap-3 border-b border-border px-5 py-4">
            <div className="flex h-8 w-8 shrink-0 items-center justify-center overflow-hidden rounded-full bg-text/[.06]">
              {source.iconUrl ? <img src={source.iconUrl} alt="" className="h-full w-full object-cover" /> : null}
            </div>
            <div className="min-w-0 flex-1">
              <p className="truncate text-sm font-bold text-text">{source.name}</p>
              <p className="truncate text-xs text-muted">{t("sources.settingsTitle")}</p>
            </div>
            <button
              onClick={onClose}
              className="flex h-8 w-8 items-center justify-center rounded-lg text-muted transition-colors hover:bg-text/[.06] hover:text-text"
            >
              <X className="h-4 w-4" strokeWidth={2} />
            </button>
          </div>

          <div className="flex flex-col gap-5 overflow-y-auto p-5">
            {rows.length === 0 && (
              <p className="py-4 text-center text-sm text-muted">{t("sources.settingsEmpty")}</p>
            )}
            {rows.map((row) =>
              row.type === "ACCOUNT" ? (
                <AccountRow key={row.key} sourceId={source.id} row={row} />
              ) : row.type === "LIBRARY_SYNC" ? (
                <LibrarySyncRow key={row.key} sourceId={source.id} row={row} />
              ) : (
                <ValueRow key={row.key} sourceId={source.id} row={row} />
              ),
            )}
          </div>
        </motion.div>
      </div>
    </>,
    document.body,
  );
}

function ValueRow({ sourceId, row }: { sourceId: string; row: SourceSetting }) {
  const queryClient = useQueryClient();
  const stored = useQuery({
    queryKey: ["sourceSettings", sourceId],
    queryFn: () => hibiki.sources.settings.read(sourceId),
  });
  const value = stored.data?.[row.key];

  const save = useMutation({
    mutationFn: (next: string | null) => hibiki.sources.settings.write(sourceId, row.key, next),
    onSuccess: () => {
      // A changed setting (mirror, language, ...) can change what the source answers.
      forgetPersisted(sourceId);
      return queryClient.invalidateQueries({ queryKey: ["sourceSettings", sourceId] });
    },
  });

  if (row.type === "TOGGLE" || row.type === "ACTIVITY_SYNC") {
    // A stored value wins; the manifest's default only decides what an untouched toggle shows.
    const checked = value === undefined ? row.default === true : value === "true";
    return (
      <div className="flex items-start gap-4">
        <RowHeader row={row} />
        <Switch checked={checked} onChange={(next) => save.mutate(String(next))} />
      </div>
    );
  }

  if (row.type === "SELECT") {
    const options = row.options ?? [];
    const current = value ?? (typeof row.default === "string" ? row.default : options[0]?.id);
    return (
      <div className="flex flex-col gap-2">
        <RowHeader row={row} />
        <div className="flex flex-wrap gap-1.5">
          {options.map((option) => (
            <button
              key={option.id}
              onClick={() => save.mutate(option.id)}
              className={cn(
                "rounded-lg border px-2.5 py-1.5 text-xs font-semibold transition-colors",
                option.id === current ? "border-accent bg-accent text-accent-fg" : "border-border text-text/80 hover:bg-text/[.06]",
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
