import { ipcMain } from "electron";
import { IPC } from "@shared/ipc";
import type { DiscordPresence } from "@shared/types";
import { clearDiscordPresence, setDiscordRpcEnabled, setIdleDiscordPresence, updateDiscordPresence } from "../discordRpc";

export function registerDiscordHandlers(): void {
  ipcMain.handle(IPC.discordSetEnabled, (_e, enabled: boolean) => setDiscordRpcEnabled(enabled));
  ipcMain.handle(IPC.discordUpdatePresence, (_e, presence: DiscordPresence) => updateDiscordPresence(presence));
  ipcMain.handle(IPC.discordSetIdlePresence, () => setIdleDiscordPresence());
  ipcMain.handle(IPC.discordClearPresence, () => clearDiscordPresence());
}
