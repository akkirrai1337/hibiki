import { describe, expect, it } from "vitest";
import type { TFunction } from "i18next";
import type { Episode, PlaybackGroup, WatchProgress } from "@shared/types";
import { isUpcomingDay, resolveContinue } from "./continue";

const t = ((key: string, options?: Record<string, unknown>) => (options ? `${key} ${JSON.stringify(options)}` : key)) as unknown as TFunction;
const episode = (id: string, number: number) => ({ id, number }) as Episode;
const group = (episodes: Episode[]) => ({ id: "g", title: "Dub", episodes }) as unknown as PlaybackGroup;
const progress = (episodeId: string, rest: Partial<WatchProgress>) => [episodeId, { episodeId, positionMs: 0, durationMs: 0, watched: false, updatedAt: 0, ...rest } as WatchProgress] as const;

describe("resolveContinue", () => {
  it("has nothing for a missing or empty group", () => {
    expect(resolveContinue(undefined, new Map(), t)).toBeNull();
    expect(resolveContinue(group([]), new Map(), t)).toBeNull();
  });

  it("starts at the first episode when nothing was watched", () => {
    const result = resolveContinue(group([episode("1", 1), episode("2", 2)]), new Map(), t);
    expect(result).toEqual({ episode: episode("1", 1), label: "detail.watch" });
  });

  it("continues the most recently touched unfinished episode, with the minutes left", () => {
    const map = new Map([
      progress("1", { positionMs: 60_000, durationMs: 600_000, updatedAt: 1 }),
      progress("2", { positionMs: 0, durationMs: 300_000, updatedAt: 2 }),
    ]);
    const result = resolveContinue(group([episode("1", 1), episode("2", 2)]), map, t);
    expect(result?.episode.id).toBe("2");
    expect(result?.label).toBe('detail.continueNext {"number":2} · detail.continueRemaining {"minutes":5}');
  });

  it("goes to the next unwatched episode after a watched one, and offers a rewatch at the end", () => {
    const episodes = [episode("1", 1), episode("2", 2)];
    const one = new Map([progress("1", { watched: true })]);
    expect(resolveContinue(group(episodes), one, t)?.label).toBe('detail.continueNext {"number":2}');
    const all = new Map([progress("1", { watched: true }), progress("2", { watched: true })]);
    expect(resolveContinue(group(episodes), all, t)).toEqual({ episode: episodes[0], label: "detail.rewatch" });
  });
});

describe("isUpcomingDay", () => {
  it("keeps today and later, drops earlier days", () => {
    const now = new Date();
    const today = new Date(now.getFullYear(), now.getMonth(), now.getDate(), 0, 1).getTime();
    expect(isUpcomingDay(today)).toBe(true);
    expect(isUpcomingDay(today + 3 * 86_400_000)).toBe(true);
    expect(isUpcomingDay(today - 86_400_000)).toBe(false);
  });
});
