import { describe, expect, it } from "vitest";
import { isMissing, mergeTitle, type TitleFacts } from "@shared/mergeTitle";
import type { AnimeTitle } from "@shared/types";

const card = (fields: Partial<AnimeTitle> = {}): AnimeTitle => ({ id: "1", sourceId: "apk:1", ...fields });

describe("mergeTitle", () => {
  it.each<[string, Partial<AnimeTitle>, TitleFacts, Partial<AnimeTitle>]>([
    ["year", { year: 2023 }, { year: 2024 }, { year: 2023 }],
    ["studio", { studios: [] }, { studios: ["Madhouse"] }, { studios: ["Madhouse"] }],
    ["genres", { genres: ["Драма"] }, { genres: ["Драма", "фэнтези"] }, { genres: ["Драма"] }],
    ["description", { description: "Русский текст" }, { description: "English text" }, { description: "Русский текст" }],
    ["ratings", { ratings: [{ source: "MAL", value: 8.7 }] }, { ratings: [{ source: "mal", value: 8.9 }, { source: "IMDb", value: 8.5 }] },
      { ratings: [{ source: "MAL", value: 8.7 }, { source: "IMDb", value: 8.5 }] }],
    ["a total over what is out", { availableEpisodeCount: 8 }, { episodeCount: 12 }, { availableEpisodeCount: 8, episodeCount: 12 }],
    ["a total under what is out", { availableEpisodeCount: 8 }, { episodeCount: 6 }, { availableEpisodeCount: 8 }],
    ["status", { status: null }, { status: "released" }, { status: "released" }],
  ])("%s", (_name, base, supplement, expected) => {
    expect(mergeTitle(card(base), [supplement])).toEqual(card(expected));
  });

  it("believes the earlier supplement, and the next only where that one is silent", () => {
    expect(mergeTitle(card(), [{ year: 2020 }, null, { year: 2021, type: "tv" }])).toEqual(card({ year: 2020, type: "tv" }));
  });

  it("goes past a total that contradicts the episodes to one that does not", () => {
    expect(mergeTitle(card({ availableEpisodeCount: 8 }), [{ episodeCount: 6 }, { episodeCount: 12 }]).episodeCount).toBe(12);
  });

  it("changes nothing a supplement may not fill", () => {
    const base = card({ similarAnime: [], pageUrl: null, posterUrl: null, malId: null });
    const wild = { id: "2", sourceId: "x", malId: 5, pageUrl: "https://x", posterUrl: "https://x", similarAnime: [{ id: "9", title: "x" }], franchiseAnime: [], extrasPending: true };
    expect(mergeTitle(base, [wild as TitleFacts])).toEqual(base);
  });

  it("is the same applied twice and leaves its inputs alone", () => {
    const base = card({ genres: ["", "?"], ratings: [{ source: "MAL", value: 8 }], availableEpisodeCount: 0 });
    const supplements: TitleFacts[] = [
      { genres: ["Драма"], ratings: [{ source: "IMDb", value: 7 }], episodeCount: 12, season: { name: "fall", year: 2020 }, synonyms: ["A"], directors: ["B"] },
      { genres: ["Комедия"], ratings: [{ source: "Kitsu", value: 6 }], status: "released" },
    ];
    const before = structuredClone({ base, supplements });
    const once = mergeTitle(base, supplements);
    expect(mergeTitle(once, supplements)).toEqual(once);
    expect({ base, supplements }).toEqual(before);
    once.genres!.push("x");
    once.ratings![1].value = 1;
    expect({ base, supplements }).toEqual(before);
  });

  it("takes a score of nothing for no score", () => {
    expect(mergeTitle(card({ ratings: [{ source: "MAL", value: 0 }] }), [{ ratings: [{ source: "MAL", value: 8 }, { source: "X", value: 84 }] }]).ratings)
      .toEqual([{ source: "MAL", value: 8 }]);
  });
});

describe("isMissing", () => {
  it.each<[Parameters<typeof isMissing>[0], unknown[], unknown[]]>([
    ["russianName", [null, undefined, " ", "—", "?", "Эпизод 5", "Episode"], ["86", "Эпизод первый", "Нет игры — нет жизни"]],
    ["description", ["", "Описание отсутствует", "No description available.", "неизвестно"], ["Неизвестно, кто он."]],
    ["year", [null, 0, NaN, 24], [2024]],
    ["type", ["", "?", "Unknown", "N/A"], ["tv"]],
    ["status", ["", "неизвестно"], ["ongoing"]],
    ["episodeCount", [null, 0, -1], [1]],
    ["availableEpisodeCount", [null, undefined, -1, NaN], [0, 3]],
    ["studios", [null, [], ["", "?"], ["не указано"]], [["Bones"], ["", "Bones"]]],
    ["genres", [[], ["—"]], [["Драма"]]],
    ["synonyms", [[], [" "]], [["A"]]],
    ["directors", [undefined, ["TBA"]], [["A"]]],
    ["ageRating", ["", "0", "-"], ["PG-13", "0+"]],
    ["durationMinutes", [0, null], [24]],
    ["nextEpisodeAt", [0, null], [1]],
    ["source", ["", "unknown"], ["manga"]],
    ["season", [null, {}, { name: "fall" }], [{ name: "fall", year: 2020 }]],
  ])("%s", (field, missing, present) => {
    for (const value of missing) expect(isMissing(field, value), JSON.stringify(value)).toBe(true);
    for (const value of present) expect(isMissing(field, value), JSON.stringify(value)).toBe(false);
  });
});
