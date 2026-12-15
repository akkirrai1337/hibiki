import { describe, expect, it } from "vitest";
import { isFresh, LIST_CACHE_TTL_MS, type CachedList } from "./listCache";

function cached(fetchedAt: number): CachedList {
  return { fetchedAt, entries: [] };
}

describe("isFresh", () => {
  it("accepts a list younger than the TTL", () => {
    const now = 1_000_000;
    expect(isFresh(cached(now - LIST_CACHE_TTL_MS + 1), now)).toBe(true);
  });

  it("rejects a list at or past the TTL", () => {
    const now = 1_000_000;
    expect(isFresh(cached(now - LIST_CACHE_TTL_MS), now)).toBe(false);
    expect(isFresh(cached(now - LIST_CACHE_TTL_MS - 1), now)).toBe(false);
  });

  it("rejects a missing cache", () => {
    expect(isFresh(null)).toBe(false);
  });
});
