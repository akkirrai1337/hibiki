// When the watch history of a source's account is brought in (core/watchHistory.ts): a little after start,
// on coming back to the app, and as soon as the switch is turned on or someone signs in. With the
// switch off, or nobody signed in, the core answers without asking the site anything.
import type { QueryClient } from "@tanstack/react-query";
import { hibiki } from "@/lib/hibiki";
import { log } from "@/lib/log";
import { usePlayerPrefsStore } from "@/stores/playerPrefsStore";

const START_DELAY_MS = 4_000;
const RESUME_GAP_MS = 10 * 60_000;

let lastRun = 0;
let started = false;

export async function syncSiteHistory(queryClient: QueryClient): Promise<void> {
  lastRun = Date.now();
  try {
    const sources = (await hibiki.sources.list()).filter((source) => source.capabilities.includes("HISTORY_SYNC"));
    const watchedShare = usePlayerPrefsStore.getState().watchedThresholdPercent / 100;
    const changed = await Promise.all(sources.map((source) => hibiki.sources.syncHistory(source.id, watchedShare)));
    if (changed.every((count) => count === 0)) return;
    void queryClient.invalidateQueries({ queryKey: ["recent-progress"] });
    void queryClient.invalidateQueries({ queryKey: ["progress-all"] });
  } catch (error) {
    log.warn("account", "the site's watch history was not read:", error);
  }
}

export function startHistorySync(queryClient: QueryClient): void {
  if (started) return;
  started = true;
  window.setTimeout(() => void syncSiteHistory(queryClient), START_DELAY_MS);
  document.addEventListener("visibilitychange", () => {
    if (document.visibilityState === "visible" && Date.now() - lastRun > RESUME_GAP_MS) void syncSiteHistory(queryClient);
  });
}
