// Hands Settings > Network to the host at start and on every change: core applies the download
// limit and request timeout, the proxy on every platform, DNS-over-HTTPS on the desktop. With them
// goes what downloads have to wait for right now: Wi-Fi, or the player.
import { hibiki } from "@/lib/hibiki";
import { maybeCellular, subscribeConnection } from "@/lib/connectionQuality";
import { playerNeedsNetwork, subscribePlayerPriority } from "@/lib/playerPriority";
import { useNetworkPrefsStore } from "@/stores/networkPrefsStore";
import { startTrafficStats } from "@/lib/trafficStats";
import type { NetworkConfig } from "@shared/types";
import { log } from "@/lib/log";

let applied = "";
let pending: { key: string; config: NetworkConfig } | null = null;
let sending = false;

async function applyPending(): Promise<void> {
  sending = true;
  try {
    while (pending) {
      const { key, config } = pending;
      pending = null;
      if (key === applied) continue;
      try {
        await hibiki.network.configure(config);
        applied = key;
      } catch (error) {
        log.warn("network", "could not apply preferences:", error);
      }
    }
  } finally {
    sending = false;
  }
}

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
  if (!hibiki.network) return;
  pending = { key, config };
  if (!sending) void applyPending();
}

let started = false;
export function startNetworkSync(): void {
  if (started) return;
  started = true;
  push();
  useNetworkPrefsStore.subscribe(push);
  subscribeConnection(push);
  subscribePlayerPriority(push);
  window.addEventListener("online", push);
  startTrafficStats();
}
