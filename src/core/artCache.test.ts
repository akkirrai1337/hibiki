import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type { AnimeTitle } from "@shared/types";
import type { Platform } from "../platform/types";
import { installPlatform } from "./platform";
import { openDevice } from "./sync/syncDevices.testkit";
import { titleLogoFor } from "./titleLogo";
import { DAY } from "./metadata";

const request = vi.fn();
const show = { name: "Bebop", year: 1998, id: "kitsu:1", logo: "https://a/logo", background: "https://a/bg" };
const title = async () => ({ englishName: show.name, year: show.year, type: "tv" } as AnimeTitle);
const load = () => titleLogoFor("src", "1", title);
const answer = (data: unknown) => ({ status: 200, headers: {}, body: JSON.stringify(data) });

beforeEach(async () => {
  vi.useFakeTimers();
  request.mockReset();
  const db = await openDevice();
  installPlatform({ db: { get: () => db }, http: { request } } as unknown as Platform);
});
afterEach(() => { vi.useRealTimers(); });

it("shares a catalog request, skips redundant meta and reuses the saved ID only for the same release", async () => {
  request.mockResolvedValueOnce(answer({ metas: [show] })).mockResolvedValueOnce(answer({ meta: show })).mockResolvedValue(answer({ metas: [] }));
  const a = load();
  expect(load()).toBe(a);
  expect((await a)?.url).toBe(show.logo);
  expect(request).toHaveBeenCalledTimes(1);
  vi.advanceTimersByTime(31 * DAY);
  await load();
  expect(request.mock.calls[1][0].url).toContain("/meta/series/kitsu");
  await titleLogoFor("src", "1", async () => ({ ...await title(), year: 2024 }));
  expect(request.mock.calls[2][0].url).toContain("/catalog/");
});

it("releases a failed promise and retries after ten minutes, not seven days", async () => {
  request.mockRejectedValueOnce(new Error("offline")).mockResolvedValue(answer({ metas: [] }));
  await expect(load()).rejects.toThrow("offline");
  await expect(load()).rejects.toThrow("cooling");
  expect(request).toHaveBeenCalledTimes(1);
  vi.advanceTimersByTime(600_000);
  expect(await load()).toBeNull();
  const count = request.mock.calls.length;
  vi.advanceTimersByTime(6 * DAY);
  await load();
  expect(request).toHaveBeenCalledTimes(count);
  vi.advanceTimersByTime(DAY);
  await load();
  expect(request.mock.calls.length).toBeGreaterThan(count);
});

it("revalidates public metadata after expiry and uses the saved body on 304", async () => {
  request.mockResolvedValueOnce(answer({ metas: [{ ...show, background: undefined }] }))
    .mockResolvedValueOnce({ ...answer({ meta: show }), headers: { etag: ["tag"], "last-modified": ["date"] } })
    .mockResolvedValueOnce({ status: 304, headers: {}, body: "" });
  expect((await load())?.background).toBe(show.background);
  vi.advanceTimersByTime(31 * DAY);
  expect((await load())?.background).toBe(show.background);
  expect(request.mock.calls[2][0].headers).toMatchObject({ "If-None-Match": "tag", "If-Modified-Since": "date" });
});
