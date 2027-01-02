import { expect, it, vi } from "vitest";
import { episodeNotice, episodeWatch, library, watchProgress } from "../db/schema";
import type { ExtensionRuntime } from "../extensions/runtime";
import { on, openDevice } from "../sync/syncDevices.testkit";
import { checkDue, listNotices, markNoticesRead } from "./checker";

vi.mock("../logger", () => ({ logger: { debug: vi.fn(), info: vi.fn(), warn: vi.fn(), error: vi.fn() } }));

const DAY = 24 * 60 * 60 * 1000;
const NOW = 100 * DAY;
const notice = (createdAt: number, episodeId: string) => ({
  sourceId: "s", animeId: "a", title: "Title", posterUrl: null, groupId: "g", groupTitle: "Dub",
  episodeId, numbers: JSON.stringify([Number(episodeId)]), createdAt,
});

it("lists the bell's notices newest first, a month back, and marks them read", async () => {
  const db = on(await openDevice());
  await db.insert(episodeNotice).values([notice(NOW - 40 * DAY, "1"), notice(NOW - 2 * DAY, "2"), notice(NOW - DAY, "3")]).run();
  const listed = await listNotices(NOW);
  expect(listed.map((item) => [item.episodeId, item.numbers, item.read])).toEqual([["3", [3], false], ["2", [2], false]]);
  await markNoticesRead([listed[1].id]);
  expect((await listNotices(NOW)).map((item) => item.read)).toEqual([false, true]);
});

it("drops notices older than a month after a check", async () => {
  const db = on(await openDevice());
  await db.insert(episodeNotice).values([notice(NOW - 40 * DAY, "1"), notice(NOW - DAY, "2")]).run();
  await checkDue({ list: () => [] } as unknown as ExtensionRuntime, NOW);
  expect((await db.select().from(episodeNotice).all()).map((row) => row.episodeId)).toEqual(["2"]);
});

it("gives a notice found without a poster the title's own from the library", async () => {
  const db = on(await openDevice());
  await db.insert(library).values({ sourceId: "s", animeId: "a", category: "watching", addedAt: 1, animeJson: JSON.stringify({ id: "a", posterUrl: "poster.jpg" }) }).run();
  await db.insert(episodeNotice).values([notice(NOW - DAY, "1")]).run();
  expect((await listNotices(NOW))[0].posterUrl).toBe("poster.jpg");
});

const HOUR = 60 * 60 * 1000;
const episodes = (...numbers: number[]) => numbers.map((number) => ({ id: `e${number}`, number }));

it("looks again for an episode that came out with no playable link yet, with no dub followed", async () => {
  const db = on(await openDevice());
  await db.insert(episodeWatch).values({ sourceId: "s", animeId: "a", bell: "on", knownCount: 1, knownMax: 1 }).run();
  let playable = false;
  const runtime = {
    list: () => [{ id: "s" }],
    getById: async () => ({ id: "a", sourceId: "s", availableEpisodeCount: 2, episodeCount: 10 }),
    getPlaybackGroups: async () => [{ id: "g", title: "Dub", episodes: episodes(1, 2) }],
    hasPlayableLink: vi.fn(async () => playable),
  } as unknown as ExtensionRuntime;
  expect(await checkDue(runtime, NOW)).toEqual([]);
  playable = true;
  // The count has not moved since, yet the episode is looked for again and announced.
  expect((await checkDue(runtime, NOW + 7 * DAY)).map((notice) => notice.numbers)).toEqual([[2]]);
});

it("announces a playable release even when another new episode has no working link", async () => {
  const db = on(await openDevice());
  await db.insert(episodeWatch).values({ sourceId: "s", animeId: "a", bell: "on", knownCount: 1, knownMax: 1 }).run();
  let secondReady = false;
  const runtime = {
    list: () => [{ id: "s" }],
    getById: async () => ({ id: "a", sourceId: "s", availableEpisodeCount: 3, episodeCount: 10 }),
    getPlaybackGroups: async () => [{ id: "g", title: "Dub", episodes: episodes(1, 2, 3) }],
    hasPlayableLink: vi.fn(async (_s: string, _a: string, _g: string, id: string) => id === "e3" || secondReady),
  } as unknown as ExtensionRuntime;
  expect((await checkDue(runtime, NOW)).map((notice) => notice.numbers)).toEqual([[3]]);
  secondReady = true;
  expect((await checkDue(runtime, NOW + 7 * DAY)).map((notice) => notice.numbers)).toEqual([[2]]);
});

it("finds an episode added below the last known number when the source count stays unchanged", async () => {
  const db = on(await openDevice());
  await db.insert(episodeWatch).values({ sourceId: "s", animeId: "a", bell: "on", knownCount: 2, knownMax: 3 }).run();
  let available = episodes(1, 3);
  const runtime = {
    list: () => [{ id: "s" }],
    getById: async () => ({ id: "a", sourceId: "s", availableEpisodeCount: 2, episodeCount: 10 }),
    getPlaybackGroups: async () => [{ id: "g", title: "Dub", episodes: available }],
    hasPlayableLink: async () => true,
  } as unknown as ExtensionRuntime;
  expect(await checkDue(runtime, NOW)).toEqual([]);
  available = episodes(1, 2, 3);
  expect((await checkDue(runtime, NOW + 7 * DAY)).map((notice) => notice.numbers)).toEqual([[2]]);
});

it("keeps waiting for the final episode in the followed dub after the title has finished", async () => {
  const db = on(await openDevice());
  await db.insert(library).values({ sourceId: "s", animeId: "a", category: "watching", addedAt: 1, animeJson: JSON.stringify({ id: "a", status: "ongoing" }) }).run();
  await db.insert(watchProgress).values({
    sourceId: "s", titleId: "a", episodeId: "e11", episodeNumber: 11, groupId: "mine", quality: null, translation: null, playerName: null,
    positionMs: 1, durationMs: 2, watched: true, updatedAt: 1, thumbnailDataUrl: null,
  }).run();
  await db.insert(episodeWatch).values({ sourceId: "s", animeId: "a", knownCount: 11, knownMax: 11 }).run();
  let mine = episodes(1, 11);
  const runtime = {
    list: () => [{ id: "s" }],
    getById: async () => ({ id: "a", sourceId: "s", status: "released", availableEpisodeCount: 12, episodeCount: 12 }),
    getPlaybackGroups: async () => [{ id: "other", title: "Other", episodes: episodes(1, 12) }, { id: "mine", title: "Mine", episodes: mine }],
    hasPlayableLink: async () => true,
  } as unknown as ExtensionRuntime;
  // Out in another dub only: the title has finished, but the wait for the followed one goes on.
  expect(await checkDue(runtime, NOW)).toEqual([]);
  mine = episodes(1, 11, 12);
  expect((await checkDue(runtime, NOW + 2 * HOUR)).map((notice) => [notice.groupId, notice.numbers])).toEqual([["mine", [12]]]);
});
