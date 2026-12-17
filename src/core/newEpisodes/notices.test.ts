import { expect, it, vi } from "vitest";
import { episodeNotice, library } from "../db/schema";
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
