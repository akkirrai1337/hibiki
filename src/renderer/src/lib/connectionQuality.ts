// How fast the connection is, and so what quality an episode starts at (data saver "auto").
//
// Two signals, the better one first:
//  - what this app itself measured: how fast the last video segments actually downloaded. That is
//    the real speed to the CDN that matters, on whatever network the phone is on right now;
//  - the browser's network type (navigator.connection.effectiveType) and the system's
//    data saver switch (saveData), for before anything has been played.
// A network change (Wi-Fi -> mobile data) throws the measurement away: it described another network.
// Measured per provider: a slow CDN says nothing of how another one will play on the same line.
import { useSyncExternalStore } from "react";
import { usePlayerPrefsStore } from "@/stores/playerPrefsStore";
import { BUFFER_SECONDS, LIGHT_BUFFER_SECONDS, useNetworkPrefsStore } from "@/stores/networkPrefsStore";
import { hibiki } from "@/lib/hibiki";
import { linkProvider } from "@/lib/playerLinks";

interface NetworkInformationLike extends EventTarget {
  type?: string;
  effectiveType?: string;
  downlink?: number;
  rtt?: number;
  saveData?: boolean;
}

// Old measurements describe where the phone was, not where it is.
const MEASUREMENT_TTL_MS = 10 * 60 * 1000;
// A response this small measures the round trip, not the bandwidth.
const MIN_MEASURED_BYTES = 200_000;

const connection = typeof navigator !== "undefined"
  ? (navigator as Navigator & { connection?: NetworkInformationLike }).connection
  : undefined;

type Measurement = { mbps: number; at: number };
const measured = new Map<string, Measurement>();
const listeners = new Set<() => void>();
const notify = () => { for (const listener of listeners) listener(); };

connection?.addEventListener?.("change", () => {
  measured.clear();
  notify();
});

// The phone's own word on mobile data: Android's WebView reports navigator.connection.type as
// "unknown" whatever the network is. Null where the host has no such signal (desktop).
let hostMetered: boolean | null = null;
/** Whether that word is still to come: until it does, nobody knows this is not mobile data. */
let awaitingHost = false;
const HOST_ANSWER_MS = 5_000;
try {
  if (hibiki?.network?.onMeteredChange) {
    awaitingHost = true;
    setTimeout(() => {
      if (!awaitingHost) return;
      awaitingHost = false;
      notify();
    }, HOST_ANSWER_MS);
  }
  hibiki?.network?.onMeteredChange?.((metered) => {
    awaitingHost = false;
    if (hostMetered === metered) return;
    if (hostMetered !== null) measured.clear();
    hostMetered = metered;
    notify();
  });
} catch {
  // No host (tests): navigator.connection alone.
}

const providerOf = (url: string | undefined) => (url ? linkProvider(url) ?? "" : "");

/** What is known of `url`'s provider; of one not played from lately (or with no url), the fastest
 * there is - the line carries at least that much. */
function freshMeasurement(url?: string): Measurement | null {
  const fresh = (entry: Measurement | undefined) => (entry && Date.now() - entry.at < MEASUREMENT_TTL_MS ? entry : null);
  const own = url ? fresh(measured.get(providerOf(url))) : null;
  if (own) return own;
  return [...measured.values()].reduce<Measurement | null>((best, entry) => (fresh(entry) && (!best || entry.mbps > best.mbps) ? entry : best), null);
}

/** One finished download, from the player: `bytes` of the stream at `url` received over `ms` of transfer. */
export function recordThroughput(bytes: number, ms: number, url?: string): void {
  if (bytes < MIN_MEASURED_BYTES || !(ms > 0)) return;
  const before = [autoQualityCap(url), autoQualityCap()];
  const mbps = (bytes * 8) / ms / 1000;
  const previous = measured.get(providerOf(url));
  const known = previous && Date.now() - previous.at < MEASUREMENT_TTL_MS ? previous : null;
  // Smoothed, so one segment from a briefly busy edge node doesn't flip the verdict.
  measured.set(providerOf(url), { mbps: known ? known.mbps * 0.6 + mbps * 0.4 : mbps, at: Date.now() });
  if (autoQualityCap(url) !== before[0] || autoQualityCap() !== before[1]) notify();
}

/** Speed tiers for "auto": the tallest picture a connection this fast plays without waiting.
 * HLS anime streams run about 1.4 Mbit/s at 720p and 2-4 at 1080p; each tier leaves headroom
 * for the CDN being slower than the line. Faster than the last tier: no limit at all. */
const QUALITY_TIERS: Array<{ minMbps: number; maxHeight: number }> = [
  { minMbps: 15, maxHeight: Infinity },
  { minMbps: 6, maxHeight: 1080 },
  { minMbps: 3, maxHeight: 720 },
  { minMbps: 1.5, maxHeight: 480 },
  { minMbps: 0, maxHeight: 360 },
];

/** The best guess at the line's speed: this app's own measurement (video segments as they
 * arrived), or the browser's network type when it is plainly slow. Not navigator.connection's
 * downlink: Chromium reports a fixed 1.65 Mbit/s until it has samples of its own, and Electron
 * seen live never got past it - that would hold every fast line to 480p. */
function estimatedMbps(url?: string): number | null {
  const fresh = freshMeasurement(url);
  if (fresh) return fresh.mbps;
  const type = connection?.effectiveType;
  if (type === "slow-2g" || type === "2g") return 0.5;
  if (type === "3g") return 1.5;
  return null;
}

const lowest = (...caps: Array<number | null>): number | null => {
  const set = caps.filter((cap): cap is number => cap !== null && cap > 0);
  return set.length > 0 ? Math.min(...set) : null;
};

/** The limit without the one set for Wi-Fi: what the line, or saving data, calls for. */
function saverCap(url?: string): number | null {
  const mode = usePlayerPrefsStore.getState().dataSaver;
  if (mode === "off") return null;
  // On mobile data however fast the line is: 1080p costs about twice 720p's traffic (~1.3 GB an
  // hour against ~0.6), and on a phone's screen the difference hardly shows - so 720p unless set
  // otherwise. The phone's own word (hostMetered); desktop has none and is never capped here.
  const mobileLimit = hostMetered === true ? useNetworkPrefsStore.getState().mobileMaxHeight : null;
  if (mode === "on" || connection?.saveData) return lowest(480, mobileLimit);
  const mbps = estimatedMbps(url);
  const tier = mbps === null ? null : QUALITY_TIERS.find((t) => mbps >= t.minMbps) ?? QUALITY_TIERS[QUALITY_TIERS.length - 1];
  const bySpeed = tier && Number.isFinite(tier.maxHeight) ? tier.maxHeight : null;
  return lowest(bySpeed, mobileLimit);
}

/**
 * The tallest picture an episode should play in, or null for no limit; `url` is the stream it is
 * asked for, whose server's own speed counts first. Data saver "on" holds to 480p; "auto" picks by
 * speed (QUALITY_TIERS); both stay under the limits of Settings > Network. "off", or no idea of the
 * speed at all, leaves the source's own pick alone. A stream made of several renditions follows it
 * while it plays; one that would have to be reloaded never does by itself.
 */
export function autoQualityCap(url?: string): number | null {
  if (usePlayerPrefsStore.getState().dataSaver === "off") return null;
  return lowest(saverCap(url), hostMetered === true ? null : useNetworkPrefsStore.getState().wifiMaxHeight);
}

/** Whether the connection calls for the light end (480p or lower) - what sources are told when
 * they can pick a lighter stream themselves, and what keeps Home's saved rows longer. */
export function isDataSaverActive(): boolean {
  // Not the Wi-Fi limit: a picture kept small by choice does not make the line a poor one.
  const cap = saverCap();
  return cap !== null && cap <= 480;
}

/** For log lines: what the verdict was made from. */
export function describeConnection(url?: string): string {
  const fresh = freshMeasurement(url);
  const parts = [
    fresh ? `measured ${fresh.mbps.toFixed(1)} Mbit/s` : null,
    connection?.effectiveType ? `effectiveType=${connection.effectiveType}` : null,
    typeof connection?.downlink === "number" ? `downlink=${connection.downlink}` : null,
    connection?.saveData ? "saveData" : null,
    hostMetered ? "mobile data" : null,
  ].filter(Boolean);
  return parts.join(", ") || "no connection info";
}

function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
}

// Another limit picked in the settings is another verdict.
useNetworkPrefsStore.subscribe((state, previous) => {
  if (state.wifiMaxHeight !== previous.wifiMaxHeight || state.mobileMaxHeight !== previous.mobileMaxHeight) notify();
});
usePlayerPrefsStore.subscribe((state, previous) => {
  if (state.dataSaver !== previous.dataSaver) notify();
});

/** Called when the network changes or the auto quality verdict does. */
export const subscribeConnection = subscribe;

/** How far ahead the player downloads (Settings > Network > Buffer), shorter on mobile data or
 * with data saver on (LIGHT_BUFFER_SECONDS). */
export function playerBufferSeconds(): number {
  const mode = useNetworkPrefsStore.getState().bufferMode;
  return isCellular() || isDataSaverActive() ? LIGHT_BUFFER_SECONDS[mode] : BUFFER_SECONDS[mode];
}

/** The live quality cap, for showing it (Settings) - never for choosing what plays. */
export function useAutoQualityCap(): number | null {
  return useSyncExternalStore(subscribe, autoQualityCap);
}

/** Mobile data (on Android, from the system's metered flag; desktop Chromium has no such signal).
 * A reason not to re-download things the app already has, a shorter read-ahead, and "auto"
 * quality held to the limit set for it. */
export function isCellular(): boolean {
  return hostMetered ?? connection?.type === "cellular";
}

/** Mobile data, or not known yet not to be: for what must not run on it even for a moment. */
export function maybeCellular(): boolean {
  return awaitingHost || isCellular();
}
