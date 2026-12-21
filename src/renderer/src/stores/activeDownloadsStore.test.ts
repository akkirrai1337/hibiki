// @vitest-environment jsdom
import { expect, it, vi } from "vitest";
import type { DownloadProgress } from "@shared/types";

const api = vi.hoisted(() => ({ start: vi.fn(async () => undefined), active: vi.fn(async (): Promise<unknown[]> => []), tell: (_progress: DownloadProgress) => {} }));
vi.mock("@/lib/hibiki", () => ({ hibiki: { downloads: { start: api.start, active: api.active, onProgress: (callback: (progress: DownloadProgress) => void) => { api.tell = callback; } } } }));

const key = { sourceId: "s", animeId: "a", episodeId: "e" };
const KEY = "hibiki-waiting-downloads";

it("asks again for what waited for Wi-Fi when the app ended, and forgets it once it runs", async () => {
  const waiting = { ...key, status: "queued", percent: 0, waiting: "wifi" };
  localStorage.setItem(KEY, JSON.stringify([waiting]));
  api.active.mockResolvedValue([waiting, { ...key, episodeId: "other", status: "paused", percent: 10 }]);
  const { startActiveDownloads } = await import("./activeDownloadsStore");
  startActiveDownloads();
  expect(api.start).toHaveBeenCalledExactlyOnceWith(waiting);
  await vi.waitFor(() => expect(JSON.parse(localStorage.getItem(KEY)!)).toEqual([waiting]));
  await new Promise((resolve) => setTimeout(resolve, 150));
  api.tell({ ...key, status: "downloading", percent: 1 });
  expect(localStorage.getItem(KEY)).toBeNull();
});
