import { useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import { DatabaseBackup, Info, RotateCcw, TriangleAlert } from "lucide-react";
import { cn } from "@/lib/cn";
import { hibiki } from "@/lib/hibiki";
import { offerMissingSourcesAfterRestart } from "@/components/MissingSourcesPrompt";
import { proxyWithoutPassword } from "@shared/proxy";
import { SettingsSection, SettingsRow } from "./primitives";

// Everything zustand's persist middleware could have written for this origin - not a hardcoded
// list of store names, so a future new persisted store is automatically included without anyone
// having to remember to update this. Safe to dump wholesale: nothing else in the app uses
// localStorage for anything but these persisted stores.
// The one exception: the proxy's password stays on this machine (the login stays in it, so restoring asks
// only for the password again) - a backup file is easily passed on.
function readAllLocalStorageRaw(): Record<string, string> {
  const entries: Record<string, string> = {};
  for (let i = 0; i < localStorage.length; i++) {
    const key = localStorage.key(i);
    if (key !== null) entries[key] = localStorage.getItem(key)!;
  }
  return entries;
}

function readAllLocalStorage(): Record<string, string> {
  const entries = readAllLocalStorageRaw();
  if (entries[NETWORK_PREFS_KEY]) entries[NETWORK_PREFS_KEY] = withoutProxyPassword(entries[NETWORK_PREFS_KEY]);
  return entries;
}

const NETWORK_PREFS_KEY = "hibiki-network-prefs";

function withoutProxyPassword(raw: string): string {
  try {
    const saved = JSON.parse(raw) as { state?: { proxy?: unknown } };
    if (typeof saved.state?.proxy !== "string") return raw;
    return JSON.stringify({ ...saved, state: { ...saved.state, proxy: proxyWithoutPassword(saved.state.proxy) } });
  } catch {
    return raw;
  }
}

export type BackupStatus = { kind: "success" | "error"; message: string };

// Backs up hibiki.db and every persisted setting (see readAllLocalStorage) to a single file the user
// picks the location for - and restores the same. The sources themselves are not in it: after a
// restore the app offers to install the ones the data uses (MissingSourcesPrompt). It also excludes
// downloaded episodes (see main/backup.ts) - those can be many GB and are re-downloadable from the
// source at any time, unlike a watch history or an installed-but-since-removed source's script.
export function BackupSection() {
  const { t } = useTranslation();
  const [busy, setBusy] = useState(false);
  const [status, setStatus] = useState<BackupStatus | null>(null);
  const [confirmingRestore, setConfirmingRestore] = useState(false);
  const [version, setVersion] = useState<string | null>(null);
  useEffect(() => { hibiki.app.getVersion().then(setVersion); }, []);

  const handleCreate = async () => {
    setBusy(true);
    setStatus(null);
    try {
      const filePath = await hibiki.backup.create(readAllLocalStorage());
      if (filePath) setStatus({ kind: "success", message: t("settings.data.backupCreated", { path: filePath }) });
    } catch (error) {
      setStatus({ kind: "error", message: error instanceof Error ? error.message : String(error) });
    } finally {
      setBusy(false);
    }
  };

  const handleRestore = async () => {
    setConfirmingRestore(false);
    setBusy(true);
    setStatus(null);
    try {
      const result = await hibiki.backup.restore();
      if (!result) { setBusy(false); return; }
      // Applied here (not by main/backup.ts itself) - the main process has no access to this
      // origin's localStorage, only the renderer does. `hibiki.app.relaunch()` right after is what
      // actually makes the restored data take effect - see the IPC handler for why a fresh start
      // is simpler and safer here than trying to hot-swap the live DB connection and re-read every
      // already-mounted store mid-session.
      // The files are already in place (main/backup.ts checked the copy whole before), so a failure
      // here (storage full) puts the settings back as they were rather than leaving them half-written.
      const previous = readAllLocalStorageRaw();
      try {
        localStorage.clear();
        for (const [key, value] of Object.entries(result.localStorage)) localStorage.setItem(key, value);
        offerMissingSourcesAfterRestart();
      } catch (error) {
        localStorage.clear();
        for (const [key, value] of Object.entries(previous)) localStorage.setItem(key, value);
        throw error;
      }
      // A short delay, not an immediate relaunch - `localStorage.setItem` returns before Chromium's
      // storage backend has necessarily flushed those writes to disk, and app.exit() right after
      // would risk tearing the process down before that finishes, silently reverting some of what
      // was just restored the moment the new process reads localStorage back on its own first load.
      await new Promise((resolve) => setTimeout(resolve, 250));
      hibiki.app.relaunch();
    } catch (error) {
      setStatus({ kind: "error", message: error instanceof Error ? error.message : String(error) });
      setBusy(false);
    }
  };

  return (
    <SettingsSection>
      <SettingsRow icon={<DatabaseBackup className="h-[18px] w-[18px]" strokeWidth={2} />}>
        <p className="text-sm font-semibold text-text">{t("settings.data.backup")}</p>
        <p className="mt-0.5 text-xs leading-relaxed text-muted">{t("settings.data.backupHint")}</p>
        <button
          onClick={handleCreate}
          disabled={busy}
          className="mt-3 rounded-lg bg-text/8 px-3 py-1.5 text-sm font-semibold text-text transition-colors hover:bg-text/[.14] disabled:opacity-50"
        >
          {t("settings.data.backupAction")}
        </button>
      </SettingsRow>

      <SettingsRow icon={<RotateCcw className="h-[18px] w-[18px]" strokeWidth={2} />}>
        <p className="text-sm font-semibold text-text">{t("settings.data.restore")}</p>
        <p className="mt-0.5 text-xs leading-relaxed text-muted">{t("settings.data.restoreHint")}</p>
        {confirmingRestore ? (
          <div className="mt-3 rounded-lg border border-rose-400/30 bg-rose-400/10 p-3 dark:border-rose-400/20 dark:bg-rose-400/5">
            <p className="flex items-start gap-1.5 text-xs leading-relaxed text-rose-700 dark:text-rose-200">
              <TriangleAlert className="mt-0.5 h-3.5 w-3.5 shrink-0" strokeWidth={2} />
              {t("settings.data.restoreConfirm")}
            </p>
            <div className="mt-2.5 flex gap-2">
              <button onClick={handleRestore} disabled={busy} className="rounded-lg bg-rose-500 px-3 py-1.5 text-xs font-bold text-white transition-opacity hover:opacity-90 disabled:opacity-50">
                {t("settings.data.restoreConfirmAction")}
              </button>
              <button onClick={() => setConfirmingRestore(false)} disabled={busy} className="rounded-lg px-3 py-1.5 text-xs font-semibold text-muted transition-colors hover:bg-text/6 disabled:opacity-50">
                {t("common.cancel")}
              </button>
            </div>
          </div>
        ) : (
          <button
            onClick={() => setConfirmingRestore(true)}
            disabled={busy}
            className="mt-3 rounded-lg bg-text/8 px-3 py-1.5 text-sm font-semibold text-text transition-colors hover:bg-text/[.14] disabled:opacity-50"
          >
            {t("settings.data.restoreAction")}
          </button>
        )}
      </SettingsRow>

      {status && (
        <p className={cn("select-text px-1 text-xs leading-relaxed", status.kind === "error" ? "text-rose-500" : "text-muted")}>
          {status.message}
        </p>
      )}

      {version && (
        <p className="flex items-center gap-1.5 px-1 text-xs text-muted">
          <Info className="h-3 w-3 shrink-0" strokeWidth={2} />
          {t("settings.data.version", { version })}
        </p>
      )}
    </SettingsSection>
  );
}
