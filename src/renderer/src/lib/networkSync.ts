// Hands Settings > Network to the host at start and on every change: core applies the download
// limit and request timeout, the proxy on every platform, DNS-over-HTTPS on the desktop. With them
// goes what downloads have to wait for right now: Wi-Fi, or the player.
import { hibiki } from "@/lib/hibiki";
import { maybeCellular, subscribeConnection } from "@/lib/connectionQuality";
import { playerNeedsNetwork, subscribePlayerPriority } from "@/lib/playerPriority";
import { useNetworkPrefsStore } from "@/stores/networkPrefsStore";
import { startTrafficStats } from "@/lib/trafficStats";
import type { NetworkConfig } from "@shared/types";

let pushed = "";

function push(): void {
  const s = useNetworkPrefsStore.getState();
  const config: NetworkConfig = {
    maxDownloads: s.maxDownloads,
    requestTimeoutMs: s.requestTimeoutSeconds * 1000,
    proxy: s.proxy,
    doh: s.doh,
    downloadsWaitForWifi: s.wifiOnlyDownloads && maybeCellular(),
    downloadsYield: playerNeedsNetwork(),
  };
  const key = JSON.stringify(config);
  if (key === pushed) return;
  pushed = key;
  void hibiki.network?.configure(config).catch(() => undefined);
}

export function startNetworkSync(): void {
  push();
  useNetworkPrefsStore.subscribe(push);
  subscribeConnection(push);
  subscribePlayerPriority(push);
  startTrafficStats();
}
