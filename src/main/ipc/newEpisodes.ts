import { ipcMain } from "electron";
import { IPC } from "@shared/ipc";
import type { EpisodeBell } from "@shared/types";
import { checkDue, getBell, listNotices, markNoticesRead, setBell } from "../../core/newEpisodes/checker";
import type { ExtensionRuntime } from "../../core/extensions/runtime";

/** New-episode checks on the desktop: the same as the phone's; what they find goes to the bell's list only. */
export function registerNewEpisodesHandlers(runtime: ExtensionRuntime): void {
  ipcMain.handle(IPC.newEpisodesCheckDue, () => checkDue(runtime));
  ipcMain.handle(IPC.newEpisodesGetBell, (_e, sourceId: string, animeId: string) => getBell(sourceId, animeId));
  ipcMain.handle(IPC.newEpisodesSetBell, (_e, sourceId: string, animeId: string, bell: EpisodeBell) => setBell(sourceId, animeId, bell));
  ipcMain.handle(IPC.newEpisodesList, () => listNotices());
  ipcMain.handle(IPC.newEpisodesMarkRead, (_e, ids: number[]) => markNoticesRead(ids));
}
