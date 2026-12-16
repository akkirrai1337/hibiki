import { ipcMain } from "electron";
import { IPC } from "@shared/ipc";
import type { NetworkConfig, TrafficSnapshot } from "@shared/types";
import { forgetAllClearances } from "../../core/extensions/cloudflare";
import { clearHttpCache, httpCacheSize } from "../../core/extensions/httpCache";
import { clearTitleSnapshots, titleSnapshotsSize } from "../../core/extensions/titleSnapshots";
import { dataBytesThisSession, setNetworkConfig } from "../../core/networkConfig";
import { imageBytesThisSession } from "../imageStats";
import { trafficBreakdown } from "../../core/traffic";
import { applyNetworkConfig, clearCloudflareCookies } from "../network";

export function registerNetworkHandlers(): void {
  ipcMain.handle(IPC.networkConfigure, async (_e, config: NetworkConfig) => {
    setNetworkConfig(config);
    await applyNetworkConfig(config);
  });
  ipcMain.handle(IPC.networkResetCloudflare, async () => {
    forgetAllClearances();
    await clearCloudflareCookies();
  });
  ipcMain.handle(IPC.networkTraffic, (): TrafficSnapshot => ({ data: dataBytesThisSession(), images: imageBytesThisSession(), breakdown: trafficBreakdown() }));
  // Source pages kept for revalidation, and the titles' saved episode lists.
  ipcMain.handle(IPC.networkSourceCacheSize, async () => (await httpCacheSize()) + (await titleSnapshotsSize()));
  ipcMain.handle(IPC.networkClearSourceCache, async () => { await clearHttpCache(); await clearTitleSnapshots(); });
}
