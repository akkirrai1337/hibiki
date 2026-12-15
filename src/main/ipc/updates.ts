import { ipcMain, shell } from "electron";
import { IPC } from "@shared/ipc";
import type { AppUpdate, UpdateDownloadProgress } from "@shared/types";
import { logger } from "../../core/logger";
import { checkForUpdate, downloadAndInstall, releaseNotes } from "../../core/updates";

export function registerUpdateHandlers(): void {
  ipcMain.handle(IPC.updatesCheck, () => checkForUpdate());
  ipcMain.handle(IPC.updatesReleaseNotes, () => releaseNotes());
  // One handler for both halves on purpose - see downloadAndInstall in core/updates.ts.
  ipcMain.handle(IPC.updatesDownloadAndInstall, (event, update: AppUpdate) =>
    downloadAndInstall(update, (receivedBytes, totalBytes) => {
      if (!event.sender.isDestroyed()) {
        event.sender.send(IPC.updatesProgress, { receivedBytes, totalBytes } satisfies UpdateDownloadProgress);
      }
    }),
  );
  ipcMain.handle(IPC.updatesOpenRelease, (_e, url: string) => {
    // Only this project's own releases - shell.openExternal hands the string to the OS, so an
    // arbitrary one from the renderer would be a way to launch anything the shell knows how to.
    if (/^https:\/\/github\.com\/akkirrai1337\/hibiki\/releases\//.test(url)) return shell.openExternal(url);
    logger.warn("update", `refused to open a non-release URL: ${url}`);
    return Promise.resolve();
  });
}
