import { afterEach, expect, it, vi } from "vitest";
import { openDevice } from "./sync/syncDevices.testkit";
import { installPlatform } from "./platform";
import { skipTimesFor } from "./skipTimes";
import { DAY } from "./metadata";
import type { Platform } from "../platform/types";

afterEach(() => vi.useRealTimers());

it.each([90, 3])("reuses AniSkip answers across restarts for %i days and separates durations", async (days) => {
  vi.useFakeTimers();
  const db = await openDevice();
  const body = JSON.stringify({ found: true, results: [{ skipType: "op", interval: { startTime: 5, endTime: 80 } }] });
  const request = vi.fn().mockResolvedValue({ status: days === 90 ? 200 : 404, body, headers: {} });
  const start = () => installPlatform({ db: { get: () => db }, http: { request } } as unknown as Platform);
  const load = (seconds = 100) => skipTimesFor("src", "1", 1, seconds * 1000, 1, async () => null);
  start();
  const first = await load();
  start();
  vi.advanceTimersByTime(days * DAY - 1);
  expect(await load()).toEqual(first);
  expect(request).toHaveBeenCalledTimes(1);
  await load(105);
  vi.advanceTimersByTime(1);
  await load();
  expect(request).toHaveBeenCalledTimes(3);
});

it("does not persist transport failures, malformed replies or server errors", async () => {
  const db = await openDevice();
  const request = vi.fn().mockRejectedValueOnce(new Error("offline")).mockResolvedValueOnce({ status: 200, body: "invalid", headers: {} })
    .mockResolvedValueOnce({ status: 503, body: "", headers: {} }).mockResolvedValue({ status: 200, body: '{"found":false}', headers: {} });
  installPlatform({ db: { get: () => db }, http: { request } } as unknown as Platform);
  for (let i = 0; i < 5; i++) await skipTimesFor("src", "1", 1, 100000, 1, async () => null);
  expect(request).toHaveBeenCalledTimes(4);
});
