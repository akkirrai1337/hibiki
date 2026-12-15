import { describe, expect, it } from "vitest";
import { mergeExternalEntries } from "@shared/externalList";
import type { TrackerId, TrackerListEntry } from "@shared/types";
import { planListSync } from "./planListSync";

function entry(tracker: TrackerId, overrides: Partial<TrackerListEntry> = {}): TrackerListEntry {
  return {
    tracker,
    mediaId: 1,
    malId: 1,
    title: "Title",
    altTitle: null,
    coverUrl: null,
    status: null,
    favourite: false,
    progress: 0,
    episodes: null,
    score: null,
    updatedAt: null,
    url: null,
    ...overrides,
  };
}

function plan(sources: TrackerListEntry[]) {
  return planListSync(mergeExternalEntries(sources));
}

describe("planListSync", () => {
  it("raises the lower progress to the maximum", () => {
    const actions = plan([
      entry("mal", { progress: 8, episodes: 12 }),
      entry("shikimori", { mediaId: 9, progress: 7, episodes: 12 }),
    ]);

    expect(actions).toHaveLength(1);
    expect(actions[0]).toMatchObject({ tracker: "shikimori", change: { progress: 8 }, reasons: ["progress"] });
  });

  it("never lowers a service's progress", () => {
    const actions = plan([
      entry("mal", { progress: 8 }),
      entry("shikimori", { mediaId: 9, progress: 10 }),
    ]);

    expect(actions.some((action) => action.change.progress === 8 && action.tracker === "shikimori")).toBe(false);
    expect(actions.some((action) => action.change.progress != null && action.change.progress < 10)).toBe(false);
  });

  it("writes the highest-priority status to every service", () => {
    const actions = plan([
      entry("mal", { status: "dropped", updatedAt: 100 }),
      entry("shikimori", { mediaId: 9, status: "completed", updatedAt: 50 }),
      entry("anilist", { mediaId: 5, status: "watching", updatedAt: 10 }),
    ]);

    expect(actions.map((action) => action.change.status)).toEqual(["dropped", "dropped"]);
    expect(actions.map((action) => action.tracker).sort()).toEqual(["anilist", "shikimori"]);
  });

  it("never writes rewatching - it would reset episodes on Shikimori", () => {
    const actions = plan([
      entry("mal", { status: "rewatching", updatedAt: 200 }),
      entry("shikimori", { mediaId: 9, status: "watching", updatedAt: 100 }),
    ]);

    expect(actions).toHaveLength(1);
    expect(actions[0].change.status).toBe("completed");
    expect(actions.every((action) => action.change.status !== "rewatching")).toBe(true);
  });

  it("marks a title completed once the merged progress reaches its episode count", () => {
    const actions = plan([
      entry("mal", { status: "watching", progress: 12, episodes: 12, updatedAt: 100 }),
      entry("shikimori", { mediaId: 9, status: "watching", progress: 10, episodes: 12, updatedAt: 50 }),
    ]);

    expect(actions).toHaveLength(2);
    expect(actions.every((action) => action.change.status === "completed")).toBe(true);
  });

  it("copies a score into an empty one", () => {
    const actions = plan([
      entry("mal", { score: 8, updatedAt: 100 }),
      entry("shikimori", { mediaId: 9, score: null, updatedAt: 50 }),
    ]);

    expect(actions).toHaveLength(1);
    expect(actions[0]).toMatchObject({ tracker: "shikimori", change: { score: 8 }, reasons: ["score"] });
  });

  it("copies a close score from the newer entry", () => {
    const actions = plan([
      entry("mal", { score: 8, updatedAt: 200 }),
      entry("shikimori", { mediaId: 9, score: 9, updatedAt: 100 }),
    ]);

    expect(actions).toHaveLength(1);
    expect(actions[0].change.score).toBe(8);
  });

  it("leaves two genuinely different scores alone", () => {
    const actions = plan([
      entry("mal", { score: 8, updatedAt: 200 }),
      entry("shikimori", { mediaId: 9, score: 4, updatedAt: 100 }),
    ]);

    expect(actions).toHaveLength(0);
  });

  it("does nothing when the entries already agree", () => {
    const actions = plan([
      entry("mal", { status: "watching", progress: 5, episodes: 12, score: 8, updatedAt: 100 }),
      entry("shikimori", { mediaId: 9, status: "watching", progress: 5, episodes: 12, score: 8, updatedAt: 50 }),
    ]);

    expect(actions).toHaveLength(0);
  });

  it("ignores a title only one service has", () => {
    expect(plan([entry("mal", { progress: 5 })])).toHaveLength(0);
  });
});
