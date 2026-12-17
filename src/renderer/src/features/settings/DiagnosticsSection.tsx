import { useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import { MemoryStick, FileText, FolderOpen, ScrollText } from "lucide-react";
import { cn } from "@/lib/cn";
import { isMobile, usePageVisible } from "@/lib/mobile";
import { Switch } from "@/components/Switch";
import { hibiki, type LogEntry } from "@/lib/hibiki";
import type { MemorySnapshot } from "@shared/types";
import { SettingsSection, SettingsRow } from "./primitives";
import { type BackupStatus } from "./BackupSection";

// Diagnostics. The failures this app actually gets reported for (an episode that "sometimes"
// won't load, a source that resolves in ten seconds instead of one) are network-shaped and happen
// only on the user's machine - by the time anyone describes them, the evidence is gone. Every
// extension HTTP request, resolver attempt and player error now records a timed line (see
// core/logger.ts and lib/log.ts); this is the button that gets that out of the app and into a
// file worth attaching to a bug report.
export function DiagnosticsSection() {
  const { t } = useTranslation();
  const visible = usePageVisible();
  const [busy, setBusy] = useState(false);
  const [status, setStatus] = useState<BackupStatus | null>(null);
  const [preview, setPreview] = useState<LogEntry[]>([]);
  const [expanded, setExpanded] = useState(false);

  // Only while the preview is actually open - a settings page left on screen shouldn't keep
  // pulling the whole log across IPC every two seconds for nobody to look at.
  useEffect(() => {
    if (!visible || !expanded) return;
    let cancelled = false;
    const load = () => {
      hibiki.logs.recent(200).then((entries) => { if (!cancelled) setPreview(entries); }).catch(() => {});
    };
    load();
    const timer = setInterval(load, 2000);
    return () => { cancelled = true; clearInterval(timer); };
  }, [visible, expanded]);

  const handleExport = async () => {
    setBusy(true);
    setStatus(null);
    try {
      const filePath = await hibiki.logs.export();
      if (filePath) setStatus({ kind: "success", message: t("settings.diagnostics.exported", { path: filePath }) });
    } catch (error) {
      setStatus({ kind: "error", message: error instanceof Error ? error.message : String(error) });
    } finally {
      setBusy(false);
    }
  };

  return (
    <>
    <SettingsSection>
      <SettingsRow icon={<ScrollText className="h-[18px] w-[18px]" strokeWidth={2} />}>
        <p className="text-sm font-semibold text-text">{t("settings.diagnostics.export")}</p>
        <p className="mt-0.5 text-xs leading-relaxed text-muted">{t("settings.diagnostics.exportHint")}</p>
        <div className="mt-3 flex flex-wrap gap-2">
          {/* On the phone the export goes to the system share sheet; there is no folder to open. */}
          <button
            onClick={handleExport}
            disabled={busy}
            className="rounded-lg bg-text/[.08] px-3 py-1.5 text-sm font-semibold text-text transition-colors hover:bg-text/[.14] disabled:opacity-50"
          >
            {t("settings.diagnostics.exportAction")}
          </button>
          {!isMobile && <button
            onClick={() => hibiki.logs.openFolder()}
            className="flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-sm font-semibold text-muted transition-colors hover:bg-text/[.06]"
          >
            <FolderOpen className="h-3.5 w-3.5" strokeWidth={2} />
            {t("settings.diagnostics.openFolder")}
          </button>}
          <button
            onClick={() => setExpanded((value) => !value)}
            className="flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-sm font-semibold text-muted transition-colors hover:bg-text/[.06]"
          >
            <FileText className="h-3.5 w-3.5" strokeWidth={2} />
            {expanded ? t("settings.diagnostics.hide") : t("settings.diagnostics.show")}
          </button>
        </div>

        {expanded && (
          <div className="mt-3 max-h-72 select-text overflow-auto rounded-lg border border-border bg-text/[.03] p-2 font-mono text-[11px] leading-relaxed">
            {preview.length === 0
              ? <p className="text-muted">{t("settings.diagnostics.empty")}</p>
              : preview.map((entry, index) => (
                  <p
                    key={`${entry.time}-${index}`}
                    className={cn(
                      "whitespace-pre-wrap break-all",
                      entry.level === "error" ? "text-rose-500" : entry.level === "warn" ? "text-amber-500" : "text-muted",
                    )}
                  >
                    {new Date(entry.time).toLocaleTimeString()} [{entry.scope}] {entry.message}
                  </p>
                ))}
          </div>
        )}

        {status && (
          <p className={cn("mt-2 select-text text-xs leading-relaxed", status.kind === "error" ? "text-rose-500" : "text-muted")}>
            {status.message}
          </p>
        )}
      </SettingsRow>
    </SettingsSection>
    {/* Electron's own processes and its GPU switch - nothing of the kind to show on the phone. */}
    {!isMobile && <MemoryDiagnostics />}
    </>
  );
}

// Where the app's memory actually sits: one row per Electron process, biggest first. Polled only
// while open, like the log preview above.
function MemoryDiagnostics() {
  const { t } = useTranslation();
  const visible = usePageVisible();
  const [open, setOpen] = useState(false);
  const [snapshot, setSnapshot] = useState<MemorySnapshot | null>(null);
  const [recorded, setRecorded] = useState(false);
  // undefined while the answer is on its way; `changed` once flipped, since it only applies after a restart.
  const [acceleration, setAcceleration] = useState<boolean | undefined>(undefined);
  const [changed, setChanged] = useState(false);
  useEffect(() => { hibiki.app.getHardwareAcceleration().then(setAcceleration).catch(() => {}); }, []);

  useEffect(() => {
    if (!visible || !open) return;
    let cancelled = false;
    const load = () => { hibiki.logs.memory().then((next) => { if (!cancelled) setSnapshot(next); }).catch(() => {}); };
    load();
    const timer = setInterval(load, 2000);
    return () => { cancelled = true; clearInterval(timer); };
  }, [visible, open]);

  const processLabel = (process: MemorySnapshot["processes"][number]) => {
    if (process.type === "Browser") return t("settings.diagnostics.memoryMain");
    if (process.type === "Tab") return process.url === "app" ? t("settings.diagnostics.memoryWindow") : t("settings.diagnostics.memoryHidden", { url: process.url ?? "?" });
    if (process.type === "GPU") return "GPU";
    return process.name ?? process.type;
  };

  return (
    <SettingsSection>
      <SettingsRow icon={<MemoryStick className="h-[18px] w-[18px]" strokeWidth={2} />}>
        <p className="text-sm font-semibold text-text">{t("settings.diagnostics.memory")}</p>
        <p className="mt-0.5 text-xs leading-relaxed text-muted">{t("settings.diagnostics.memoryHint")}</p>
        <div className="mt-3 flex flex-wrap gap-2">
          <button
            onClick={() => setOpen((value) => !value)}
            className="rounded-lg bg-text/[.08] px-3 py-1.5 text-sm font-semibold text-text transition-colors hover:bg-text/[.14]"
          >
            {open ? t("settings.diagnostics.memoryHide") : t("settings.diagnostics.memoryShow")}
          </button>
          {open && (
            <button
              onClick={() => { void hibiki.logs.memory(true).then(() => setRecorded(true)); }}
              className="rounded-lg px-3 py-1.5 text-sm font-semibold text-muted transition-colors hover:bg-text/[.06]"
            >
              {recorded ? t("settings.diagnostics.memoryRecorded") : t("settings.diagnostics.memoryRecord")}
            </button>
          )}
        </div>
        {open && snapshot && (
          <div className="mt-3 select-text rounded-lg border border-border bg-text/[.03] p-3 text-xs">
            <div className="mb-2 flex justify-between font-semibold text-text">
              <span>{t("settings.diagnostics.memoryTotal")}</span>
              <span>{Math.round(snapshot.totalMb)} MB</span>
            </div>
            {snapshot.processes.map((process) => (
              <div key={process.pid} className="flex justify-between gap-3 py-0.5 text-muted">
                <span className="truncate">{processLabel(process)}</span>
                <span className="shrink-0 tabular-nums">{Math.round(process.workingSetMb)} MB</span>
              </div>
            ))}
            <p className="mt-2 text-[11px] text-muted">{t("settings.diagnostics.memoryFootnote", { heap: snapshot.mainHeapUsedMb })}</p>
          </div>
        )}
        {acceleration !== undefined && (
          <div className="mt-4 flex items-start justify-between gap-4 border-t border-border pt-4">
            <div>
              <p className="text-sm font-semibold text-text">{t("settings.diagnostics.saveMemory")}</p>
              <p className="mt-0.5 text-xs leading-relaxed text-muted">{t("settings.diagnostics.saveMemoryHint")}</p>
              {changed && (
                <button
                  onClick={() => hibiki.app.relaunch()}
                  className="mt-2 rounded-lg bg-text/[.08] px-3 py-1.5 text-sm font-semibold text-text transition-colors hover:bg-text/[.14]"
                >
                  {t("settings.diagnostics.saveMemoryRestart")}
                </button>
              )}
            </div>
            <Switch
              checked={!acceleration}
              onChange={(saveMemory) => {
                setAcceleration(!saveMemory);
                setChanged(true);
                void hibiki.app.setHardwareAcceleration(!saveMemory);
              }}
            />
          </div>
        )}
      </SettingsRow>
    </SettingsSection>
  );
}
