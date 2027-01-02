import { create } from "zustand";
import { downloadKeyId } from "@shared/downloadKey";
import type { ActiveDownload, DownloadProgress } from "@shared/types";
import { hibiki } from "@/lib/hibiki";

/** A download that ended in an error this session - kept until retried or dismissed. */
export interface FailedDownload extends ActiveDownload {
  /** null: the source offers nothing this app can save ("unsupported"). */
  message: string | null;
}

interface ActiveDownloadsState {
  /** Queued, running and paused, in the order they were asked for. */
  items: ActiveDownload[];
  failed: FailedDownload[];
  /** Finished since the queue was last empty - "3 episodes downloaded" once it empties again. */
  completed: number;
  /** When the last one finished and nothing was left; the indicator lingers a moment after it. */
  finishedAt: number | null;
  retry: (key: string) => void;
  dismiss: (key: string) => void;
}

export const useActiveDownloadsStore = create<ActiveDownloadsState>((set, get) => ({
  items: [],
  failed: [],
  completed: 0,
  finishedAt: null,
  retry: (key) => {
    const entry = get().failed.find((item) => downloadKeyId(item) === key);
    if (!entry) return;
    void hibiki.downloads.start(entry).then(() => {
      restoredWaiting.delete(key);
      set((state) => ({ failed: state.failed.filter((item) => item !== entry) }));
      saveWaiting(get().items);
    }, (error: unknown) => {
      set((state) => ({ failed: state.failed.map((item) => item === entry ? { ...item, message: String(error) } : item) }));
    });
  },
  dismiss: (key) => {
    restoredWaiting.delete(key);
    set((state) => ({ failed: state.failed.filter((item) => downloadKeyId(item) !== key) }));
    saveWaiting(get().items);
  },
}));

let started = false;

// Downloads waiting for Wi-Fi outlive the app: the queue is in memory only, and by the time there is
// Wi-Fi the phone has often ended the app. Asked for again at the next start, from the beginning.
const WAITING_KEY = "hibiki-waiting-downloads";
const restoredWaiting = new Map<string, ActiveDownload>();

function savedWaiting(): ActiveDownload[] {
  try {
    const saved = JSON.parse(localStorage.getItem(WAITING_KEY) ?? "[]") as ActiveDownload[];
    return Array.isArray(saved) ? saved.filter((item) => item?.sourceId && item.animeId && item.episodeId) : [];
  } catch {
    return [];
  }
}

function saveWaiting(items: ActiveDownload[]): void {
  const waiting = new Map(restoredWaiting);
  for (const item of items) if (item.waiting === "wifi") waiting.set(downloadKeyId(item), item);
  try {
    if (waiting.size > 0) localStorage.setItem(WAITING_KEY, JSON.stringify([...waiting.values()]));
    else localStorage.removeItem(WAITING_KEY);
  } catch {
    // Not kept: they still wait for as long as the app runs.
  }
}

/**
 * Keeps the store in step with the backend for the whole session: the list it holds now, then
 * every progress event. An event only carries a download's key and state, so one for a download
 * the store has not seen yet (just queued, from any screen) fetches the list again - batched, as a
 * whole title queues a dozen at once.
 */
export function startActiveDownloads(): void {
  if (started) return;
  started = true;
  for (const item of savedWaiting()) restoredWaiting.set(downloadKeyId(item), item);
  let waitingNow: ActiveDownload[] | null = null;
  useActiveDownloadsStore.subscribe(({ items }) => {
    if (items === waitingNow) return;
    waitingNow = items;
    saveWaiting(items);
  });
  let refreshTimer: number | undefined;
  let refreshing = false;
  let refreshAgain = false;
  let modifiedSinceRequest: Set<string> | null = null;
  const refresh = () => {
    if (refreshing) {
      refreshAgain = true;
      return;
    }
    window.clearTimeout(refreshTimer);
    refreshTimer = window.setTimeout(() => {
      refreshing = true;
      const modified = new Set<string>();
      modifiedSinceRequest = modified;
      void hibiki.downloads.active().then((snapshot) => {
        for (const item of snapshot) restoredWaiting.delete(downloadKeyId(item));
        useActiveDownloadsStore.setState((state) => {
          const items = [
            ...snapshot.filter((item) => !modified.has(downloadKeyId(item))),
            ...state.items.filter((item) => modified.has(downloadKeyId(item))),
          ];
          const wasEmpty = state.items.length === 0;
          return { items, ...(wasEmpty && items.length > 0 ? { completed: 0, finishedAt: null } : {}) };
        });
      }).catch(() => undefined).finally(() => {
        modifiedSinceRequest = null;
        refreshing = false;
        if (refreshAgain) {
          refreshAgain = false;
          refresh();
        }
      });
    }, 120);
  };
  refresh();

  hibiki.downloads.onProgress((progress: DownloadProgress) => {
    const key = downloadKeyId(progress);
    modifiedSinceRequest?.add(key);
    restoredWaiting.delete(key);
    const { items } = useActiveDownloadsStore.getState();
    const current = items.find((item) => downloadKeyId(item) === key);
    const status = progress.status;
    if (status === "queued" || status === "downloading" || status === "paused") {
      const next: ActiveDownload | undefined = current ?? (progress.request ? {
        ...progress.request, quality: progress.request.quality ?? null, playerName: progress.request.playerName ?? null,
        status, percent: 0,
      } : undefined);
      if (!next) return refresh();
      const { waiting: _previousWaiting, playlistChanged: _previousPlaylistChanged, ...job } = next;
      const updated: ActiveDownload = { ...job, status, percent: progress.percent ?? next.percent,
        ...(progress.waiting ? { waiting: progress.waiting } : {}),
        ...(progress.playlistChanged ? { playlistChanged: true } : {}),
      };
      useActiveDownloadsStore.setState({
        ...(items.length === 0 ? { completed: 0, finishedAt: null } : {}),
        items: current ? items.map((item) => item === current ? updated : item) : [...items, updated],
      });
      return;
    }
    if (!current) return;
    const rest = items.filter((item) => item !== current);
    useActiveDownloadsStore.setState((state) => ({
      items: rest,
      failed: status === "error" || status === "unsupported"
        ? [...state.failed.filter((item) => downloadKeyId(item) !== key), { ...current, message: status === "error" ? progress.message ?? null : null }]
        : state.failed,
      completed: status === "done" ? state.completed + 1 : state.completed,
      finishedAt: rest.length === 0 ? Date.now() : null,
    }));
  });
  for (const [key, item] of restoredWaiting) {
    void hibiki.downloads.start(item).catch((error: unknown) => {
      if (!restoredWaiting.has(key)) return;
      useActiveDownloadsStore.setState((state) => ({
        failed: [...state.failed.filter((entry) => downloadKeyId(entry) !== key), { ...item, message: String(error) }],
      }));
    });
  }
}
