import { describe, expect, it } from "vitest";
import { mergeExternalEntries } from "./externalList";
import type { TrackerListEntry } from "./types";

function entry(overrides: Partial<TrackerListEntry> & Pick<TrackerListEntry, "tracker">): TrackerListEntry {
  return {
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

describe("mergeExternalEntries", () => {
  it("keeps one row per title, with the furthest progress of the services", () => {
    const rows = mergeExternalEntries([
      entry({ tracker: "mal", progress: 5, episodes: 12 }),
      entry({ tracker: "shikimori", mediaId: 99, progress: 3, episodes: 12 }),
    ]);

    expect(rows).toHaveLength(1);
    expect(rows[0].progress).toBe(5);
    expect(rows[0].episodes).toBe(12);
    expect(rows[0].sources).toHaveLength(2);
  });

  it("merges the same title across all three services", () => {
    const rows = mergeExternalEntries([
      entry({ tracker: "anilist", mediaId: 100, progress: 4 }),
      entry({ tracker: "mal", mediaId: 21, progress: 6 }),
      entry({ tracker: "shikimori", mediaId: 300, progress: 5 }),
    ]);

    expect(rows).toHaveLength(1);
    expect(rows[0].progress).toBe(6);
    expect(rows[0].sources).toHaveLength(3);
  });

  it("fills what one service lacks from the other", () => {
    const rows = mergeExternalEntries([
      entry({ tracker: "mal", title: "Sousou no Frieren", score: null, coverUrl: null }),
      entry({ tracker: "shikimori", mediaId: 99, title: "Frieren", score: 8, coverUrl: "https://img/1.jpg" }),
    ]);

    expect(rows[0].title).toBe("Sousou no Frieren");
    expect(rows[0].altTitle).toBe("Frieren");
    expect(rows[0].score).toBe(8);
    expect(rows[0].coverUrl).toBe("https://img/1.jpg");
  });

  it("calls a title completed once the merged progress reaches its episode count", () => {
    const rows = mergeExternalEntries([
      entry({ tracker: "mal", status: "watching", progress: 12, episodes: 12 }),
      entry({ tracker: "shikimori", mediaId: 99, status: "watching", progress: 10, episodes: 12 }),
    ]);

    expect(rows[0].status).toBe("completed");
  });

  it("keeps the status of the service that changed it last when they disagree", () => {
    const rows = mergeExternalEntries([
      entry({ tracker: "mal", status: "watching", updatedAt: 100 }),
      entry({ tracker: "shikimori", mediaId: 99, status: "dropped", updatedAt: 200 }),
    ]);

    expect(rows[0].status).toBe("dropped");
  });

  it("falls back to the larger progress when neither service says when it changed", () => {
    const rows = mergeExternalEntries([
      entry({ tracker: "mal", status: "watching", progress: 5 }),
      entry({ tracker: "shikimori", mediaId: 99, status: "dropped", progress: 1 }),
    ]);

    expect(rows[0].status).toBe("watching");
  });

  it("takes the newest score, not the larger one", () => {
    const rows = mergeExternalEntries([
      entry({ tracker: "mal", score: 7, updatedAt: 200 }),
      entry({ tracker: "shikimori", mediaId: 99, score: 9, updatedAt: 100 }),
    ]);

    expect(rows[0].score).toBe(7);
  });

  it("does not merge entries that share no MAL id", () => {
    const rows = mergeExternalEntries([
      entry({ tracker: "mal", malId: null, mediaId: 1 }),
      entry({ tracker: "shikimori", malId: null, mediaId: 2 }),
    ]);

    expect(rows).toHaveLength(2);
    expect(rows.map((row) => row.key)).toEqual(["mal:1", "shikimori:2"]);
  });

  it("passes a title only one service has straight through", () => {
    const rows = mergeExternalEntries([
      entry({ tracker: "shikimori", mediaId: 42, malId: 7, title: "Ван-Пис", status: "watching", progress: 1000 }),
    ]);

    expect(rows).toHaveLength(1);
    expect(rows[0].title).toBe("Ван-Пис");
    expect(rows[0].status).toBe("watching");
    expect(rows[0].progress).toBe(1000);
  });
});
