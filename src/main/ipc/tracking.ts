import { ipcMain } from "electron";
import { IPC } from "@shared/ipc";
import type { TrackerEntryChange, TrackerId } from "@shared/types";
import { createTrackingApi } from "../../core/api/tracking";
import type { ExtensionRuntime } from "../../core/extensions/runtime";

export function registerTrackingHandlers(runtime: ExtensionRuntime): void {
  const tracking = createTrackingApi(runtime);
  ipcMain.handle(IPC.trackingAccount, (_e, tracker: TrackerId) => tracking.account(tracker));
  ipcMain.handle(IPC.trackingSignIn, (_e, tracker: TrackerId) => tracking.signIn(tracker));
  ipcMain.handle(IPC.trackingSignOut, (_e, tracker: TrackerId) => tracking.signOut(tracker));
  ipcMain.handle(IPC.trackingGetLink, (_e, tracker: TrackerId, sourceId: string, animeId: string, find?: boolean) => tracking.getLink(tracker, sourceId, animeId, find));
  ipcMain.handle(IPC.trackingEditLinked, (_e, tracker: TrackerId, sourceId: string, animeId: string, change: TrackerEntryChange) =>
    tracking.editLinked(tracker, sourceId, animeId, change));
  ipcMain.handle(IPC.trackingSearch, (_e, tracker: TrackerId, query: string) => tracking.search(tracker, query));
  ipcMain.handle(IPC.trackingSetLink, (_e, tracker: TrackerId, sourceId: string, animeId: string, mediaId: number | null) =>
    tracking.setLink(tracker, sourceId, animeId, mediaId),
  );
  ipcMain.handle(IPC.trackingRemoveFromList, (_e, tracker: TrackerId, sourceId: string, animeId: string) => tracking.removeFromList(tracker, sourceId, animeId));
  ipcMain.handle(IPC.trackingSetFavourite, (_e, tracker: TrackerId, sourceId: string, animeId: string, favourite: boolean) =>
    tracking.setFavourite(tracker, sourceId, animeId, favourite),
  );
  ipcMain.handle(IPC.trackingImport, (_e, tracker: TrackerId, sourceId: string) => tracking.importLibrary(tracker, sourceId));
  ipcMain.handle(IPC.trackingPrepareImport, (_e, from: { tracker: TrackerId } | { fileName: string; content: string }, sourceId: string) => tracking.prepareImport(from, sourceId));
  ipcMain.handle(IPC.trackingApplyImport, (_e, planId: number) => tracking.applyImport(planId));
  ipcMain.handle(IPC.trackingPushStatus, (_e, tracker: TrackerId) => tracking.pushStatus(tracker));
  ipcMain.handle(IPC.trackingRetryPushes, (_e, tracker: TrackerId) => tracking.retryPushes(tracker));
  ipcMain.handle(IPC.trackingResolveHeldPushes, (_e, ...args: Parameters<typeof tracking.resolveHeldPushes>) => tracking.resolveHeldPushes(...args));
  ipcMain.handle(IPC.trackingSetSync, (_e, tracker: TrackerId, on: boolean) => tracking.setSync(tracker, on));
  ipcMain.handle(IPC.trackingWatchTarget, (_e, tracker: TrackerId, mediaId: number, sourceId: string) => tracking.watchTarget(tracker, mediaId, sourceId));
  ipcMain.handle(IPC.trackingList, (_e, tracker: TrackerId, refresh?: boolean) => tracking.list(tracker, refresh === true));
  ipcMain.handle(IPC.trackingMedia, (_e, tracker: TrackerId, mediaId: number) => tracking.media(tracker, mediaId));
  ipcMain.handle(IPC.trackingSaveEntry, (_e, tracker: TrackerId, mediaId: number, change: TrackerEntryChange) => tracking.saveEntry(tracker, mediaId, change));
}
