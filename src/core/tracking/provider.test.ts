import { describe, expect, it } from "vitest";
import { LIST_CACHE_TTL_MS, isFresh, patchedEntries, type CachedList } from "./listCache";
import { clampScore, parseCodeRedirect } from "./provider";

describe("parseCodeRedirect", () => {
  const MAL = "hibiki://mal-auth";

  it("reads the code and state, with or without a slash", () => {
    const expected = { kind: "code", code: "abc", state: "xyz" };
    expect(parseCodeRedirect("hibiki://mal-auth?code=abc&state=xyz", MAL)).toEqual(expected);
    expect(parseCodeRedirect("hibiki://mal-auth/?code=abc&state=xyz", MAL)).toEqual(expected);
  });

  it("reports a sign-in the person declined", () => {
    expect(parseCodeRedirect("hibiki://mal-auth?error=access_denied&error_description=Denied", MAL)).toEqual({ kind: "error", error: "Denied", state: null });
    expect(parseCodeRedirect("hibiki://mal-auth?error=access_denied&state=abc", MAL)).toEqual({ kind: "error", error: "access_denied", state: "abc" });
  });

  it("leaves other links alone, look-alike hosts included", () => {
    expect(parseCodeRedirect("hibiki://shikimori-auth?code=abc", MAL)).toBeNull();
    expect(parseCodeRedirect("hibiki://mal-authx?code=abc", MAL)).toBeNull();
    expect(parseCodeRedirect("hibiki://watch/a/b/c/d", MAL)).toBeNull();
  });
});

describe("clampScore", () => {
  it("keeps a whole number from 0 to 10", () => {
    expect([-3, 0, 7.4, 7.6, 10, 42].map(clampScore)).toEqual([0, 0, 7, 8, 10, 10]);
  });
});

describe("isFresh", () => {
  const now = 1_000_000_000;
  const cached = (fetchedAt: number, userId = 7): CachedList => ({ fetchedAt, userId, entries: [] });

  it("takes a list younger than the TTL, of the same account", () => {
    expect(isFresh(cached(now - LIST_CACHE_TTL_MS + 1), 7, now)).toBe(true);
  });

  it("refuses an old list, another account's, or one from the future", () => {
    expect(isFresh(cached(now - LIST_CACHE_TTL_MS), 7, now)).toBe(false);
    expect(isFresh(cached(now), 8, now)).toBe(false);
    expect(isFresh(cached(now + 60_000), 7, now)).toBe(false);
    expect(isFresh(null, 7, now)).toBe(false);
  });
});

describe("patchedEntries", () => {
  const entry = { tracker: "mal", mediaId: 1, malId: 1, title: "Cowboy Bebop", altTitle: null, coverUrl: null, format: "TV", year: 1998, status: "planned", progress: 0, episodes: 26, score: null, favourite: false, updatedAt: 1, url: "" } as const;

  it("writes in what was saved and leaves the rest", () => {
    const [patched] = patchedEntries([entry], 1, { progress: 3, score: 7 }, 500)!;
    expect(patched).toMatchObject({ status: "planned", progress: 3, score: 7, updatedAt: 500 });
  });

  it("clears the score on 0, and knows nothing of an entry not on the list", () => {
    expect(patchedEntries([{ ...entry, score: 7 }], 1, { score: 0 })![0].score).toBeNull();
    expect(patchedEntries([entry], 2, { progress: 1 })).toBeNull();
  });
});
