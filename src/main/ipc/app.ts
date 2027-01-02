import { app, ipcMain, session } from "electron";
import { IPC } from "@shared/ipc";
import { log } from "../../core/logger";
import { chooseBackupDestination, createBackup, restoreBackup } from "../backup";
import { holdPendingPushesForRestore } from "../../core/tracking/pendingSync";
import { isHardwareAccelerationEnabled, setHardwareAccelerationEnabled } from "../hardwareAcceleration";
import { isRememberWindowEnabled, setRememberWindowEnabled } from "../windowState";
import { collectMemorySnapshot, formatMemorySnapshot } from "../memoryDiagnostics";

export function registerAppHandlers(): void {
  ipcMain.handle(IPC.appGetVersion, () => app.getVersion());
  ipcMain.handle(IPC.appHttpCacheSize, () => session.defaultSession.getCacheSize());
  ipcMain.handle(IPC.appClearHttpCache, () => session.defaultSession.clearCache());
  // Chromium names the GPU only in its "complete" info, as ANGLE's renderer string
  // ("ANGLE (NVIDIA, NVIDIA GeForce RTX 3070 Direct3D11 ...)").
  ipcMain.handle(IPC.appGpu, async () => {
    try {
      const info = (await app.getGPUInfo("complete")) as { auxAttributes?: { glRenderer?: string } };
      const name = info.auxAttributes?.glRenderer ?? "";
      return { name, nvidiaRtx: /NVIDIA/i.test(name) && /\bRTX\b/i.test(name) };
    } catch {
      return { name: "", nvidiaRtx: false };
    }
  });
  ipcMain.handle(IPC.appGetHardwareAcceleration, () => isHardwareAccelerationEnabled());
  ipcMain.handle(IPC.appSetHardwareAcceleration, (_e, enabled: boolean) => setHardwareAccelerationEnabled(enabled === true));
  ipcMain.handle(IPC.appGetRememberWindow, () => isRememberWindowEnabled());
  ipcMain.handle(IPC.appSetRememberWindow, (_e, enabled: boolean) => setRememberWindowEnabled(enabled === true));
  // Per-process memory for Settings > Diagnostics. `record` also writes the snapshot into the log,
  // so an exported log carries the numbers the user was looking at.
  ipcMain.handle(IPC.diagnosticsMemory, (_e, record?: boolean) => {
    const snapshot = collectMemorySnapshot();
    if (record) log("info", "memory", formatMemorySnapshot(snapshot));
    return snapshot;
  });
  const approvedDestinations = new Map<number, string>();
  ipcMain.handle(IPC.backupChooseDestination, async (event) => {
    const destination = await chooseBackupDestination();
    if (destination) approvedDestinations.set(event.sender.id, destination);
    else approvedDestinations.delete(event.sender.id);
    return destination;
  });
  ipcMain.handle(IPC.backupCreate, (event, localStorageEntries: Record<string, string>, destination?: string) => {
    if (destination !== undefined && destination !== approvedDestinations.get(event.sender.id)) throw new Error("No backup destination was selected");
    approvedDestinations.delete(event.sender.id);
    return createBackup(localStorageEntries, destination);
  });
  ipcMain.handle(IPC.backupRestore, (_event, labels?: Parameters<typeof restoreBackup>[0]) => restoreBackup(labels, holdPendingPushesForRestore));
  // Restoring a backup replaces hibiki.db and the extensions directory out from under this same
  // running process (see backup.ts) - relaunching is simpler and more robust than trying to
  // reopen the DB and re-run ExtensionRuntime.reload() live mid-session, and matches how a restore
  // reads to the user anyway ("this is a fresh start from the backup"), not a hot-reload.
  ipcMain.on(IPC.appRelaunch, () => {
    app.relaunch();
    app.exit();
  });
}
