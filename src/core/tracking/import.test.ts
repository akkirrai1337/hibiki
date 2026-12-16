import { describe, expect, it, vi } from "vitest";
import { withOtherNames, type ImportCandidate, candidateKey } from "./import";

vi.mock("../logger", () => ({ logger: { debug: vi.fn(), info: vi.fn(), warn: vi.fn(), error: vi.fn() } }));

const bebop: ImportCandidate = { names: ["Cowboy Bebop", "カウボーイビバップ"], year: null, format: null, category: "planned", malId: 1 };

describe("withOtherNames", () => {
  it("keeps the list's name first and puts the Russian one next, for the search", () => {
    const merged = withOtherNames(bebop, { shikimori: ["Ковбой Бибоп", "Cowboy Bebop"] });
    expect(merged.names).toEqual(["Cowboy Bebop", "Ковбой Бибоп", "カウボーイビバップ"]);
  });

  it("adds AniList's names once, and its year and format where the list had none", () => {
    const merged = withOtherNames(bebop, { anilist: { names: ["Cowboy Bebop", "カウボーイビバップ", "Ковбой Бибоп"], year: 1998, format: "TV" } });
    expect(merged.names).toEqual(["Cowboy Bebop", "カウボーイビバップ", "Ковбой Бибоп"]);
    expect(merged).toMatchObject({ year: 1998, format: "TV" });
  });

  it("does not override what the list said", () => {
    const merged = withOtherNames({ ...bebop, year: 2001, format: "MOVIE" }, { anilist: { names: [], year: 1998, format: "TV" } });
    expect(merged).toMatchObject({ year: 2001, format: "MOVIE" });
  });

  it("changes nothing when neither service knew the title", () => {
    expect(withOtherNames(bebop, {})).toEqual(bebop);
  });
});

describe("candidateKey", () => {
  const base = { names: ["Hunter x Hunter"], year: null, format: null, category: "completed" as const };
  it("tells apart two titles of one name by their MyAnimeList ids", () => {
    expect(candidateKey({ ...base, malId: 136 })).not.toBe(candidateKey({ ...base, malId: 11061 }));
  });
  it("tells them apart by year and format without ids", () => {
    expect(candidateKey({ ...base, year: 1999, format: "TV" })).not.toBe(candidateKey({ ...base, year: 2011, format: "TV" }));
  });
  it("is the same for one title listed twice", () => {
    expect(candidateKey({ ...base, malId: 136 })).toBe(candidateKey({ ...base, names: ["HUNTER × HUNTER"], malId: 136 }));
  });
});
