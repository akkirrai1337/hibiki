import { describe, expect, it } from "vitest";
import type { Episode } from "@shared/types";
import { episodeRanges } from "./episodeRanges";

const episodes = (...numbers: number[]) => numbers.map((number) => ({ id: String(number), number }) as Episode);

describe("episodeRanges", () => {
  it("folds runs and keeps single episodes apart", () => {
    expect(episodeRanges(episodes(9, 1, 2, 3, 4, 7, 10))).toBe("1–4, 7, 9–10");
  });

  it("ignores duplicate numbers and handles nothing", () => {
    expect(episodeRanges(episodes(2, 2, 1))).toBe("1–2");
    expect(episodeRanges([])).toBe("");
  });
});
