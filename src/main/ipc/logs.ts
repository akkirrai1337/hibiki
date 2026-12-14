import { ipcMain } from "electron";
import { IPC } from "@shared/ipc";
import { log, recentEntries, type LogEntry, type LogLevel } from "../../core/logger";
import { exportLog, openLogFolder } from "../logExport";

export function registerLogHandlers(): void {
  ipcMain.handle(IPC.logsExport, () => exportLog());
  ipcMain.handle(IPC.logsRecent, (_e, limit?: number): LogEntry[] => recentEntries(limit ?? 300));
  ipcMain.on(IPC.logsOpenFolder, () => openLogFolder());
  // The renderer half of the log: playback errors (hls.js, <video> media errors, a failed
  // resolvePlayerLink) only ever surface there, and those are exactly the lines that make an
  // exported log answer "why didn't this episode play" instead of stopping at "the links loaded".
  ipcMain.on(IPC.logsAppend, (_e, level: LogLevel, scope: string, message: string) => {
    log(level, `ui:${scope}`, String(message).slice(0, 4000));
  });
}
