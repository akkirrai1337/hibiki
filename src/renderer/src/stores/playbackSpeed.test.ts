import { describe, expect, it } from "vitest";
import { normalizePlaybackSpeed } from "./playerPrefsStore";

describe("normalizePlaybackSpeed", () => {
  it("snaps to the 0.05 grid without float noise", () => {
    expect(normalizePlaybackSpeed(1 + 0.05)).toBe(1.05);
    expect(normalizePlaybackSpeed(1.05 + 0.05)).toBe(1.1);
    expect(normalizePlaybackSpeed(1.234)).toBe(1.25);
  });

  it("keeps speeds inside 0.25-4", () => {
    expect(normalizePlaybackSpeed(0.2)).toBe(0.25);
    expect(normalizePlaybackSpeed(4.05)).toBe(4);
  });

  it("falls back to normal speed for anything unreadable", () => {
    expect(normalizePlaybackSpeed(Number.NaN)).toBe(1);
  });
});
