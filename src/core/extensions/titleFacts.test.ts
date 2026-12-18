import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import type { AnimeTitle } from "@shared/types";
import { cleanStory, parseDescriptionFacts, parseTitleName, sourceAnswer, withPlainStory, withTitleFacts } from "./titleFacts";

const title = (fields: Partial<AnimeTitle>): AnimeTitle => ({ id: "1", sourceId: "apk:1", ...fields });

describe("parseTitleName", () => {
  it("takes the episode counts and the Russian name off an Animevost name", () => {
    expect(parseTitleName("Боруто: Новое поколение Наруто / Boruto: Naruto Next Generations [1-293 из 293]")).toEqual({
      russian: "Боруто: Новое поколение Наруто",
      original: "Boruto: Naruto Next Generations",
      available: 293,
      total: 293,
    });
  });

  it("leaves an open-ended total unknown and drops trailing notes", () => {
    expect(parseTitleName("Ван Пис / One Piece [1-1180 из 10000+] [1181 серия - в 2027 году]")).toEqual({
      russian: "Ван Пис",
      original: "One Piece",
      available: 1180,
      total: undefined,
    });
  });

  it("keeps a plain name as it is", () => {
    expect(parseTitleName("Frieren: Beyond Journey's End")).toEqual({ original: "Frieren: Beyond Journey's End" });
  });
});

describe("parseDescriptionFacts", () => {
  const animevost = "Год: 2017\nТип: ТВ\nКоличество серий: 293 (25 мин.)\nРежиссёр: Абэ Норийки\nОписание: И снова нас возвращают в этот прекрасный и огромный мир.";

  it("reads a leading block up to the story label", () => {
    expect(parseDescriptionFacts(animevost)).toMatchObject({
      story: "И снова нас возвращают в этот прекрасный и огромный мир.",
      facts: [
        { field: "year", value: "2017" },
        { field: "type", value: "ТВ" },
        { field: "episodes", value: "293 (25 мин.)" },
        { field: "directors", value: "Абэ Норийки" },
      ],
    });
  });

  it("reads the same block written on one line", () => {
    expect(parseDescriptionFacts(animevost.replace(/\n/g, " "))?.story).toBe("И снова нас возвращают в этот прекрасный и огромный мир.");
  });

  it("reads a trailing \"Key: value | Key: value\" line", () => {
    const parsed = parseDescriptionFacts("A boy and his sword.\n\nType: TV | Aired: Oct 5, 2004 | Rating: PG-13 | Episodes: 366");
    expect(parsed?.story).toBe("A boy and his sword.");
    expect(parsed?.facts.map((f) => [f.field, f.value])).toEqual([["type", "TV"], ["year", "Oct 5, 2004"], ["rating", "PG-13"], ["episodes", "366"]]);
  });

  it("reads a trailing Markdown block", () => {
    const parsed = parseDescriptionFacts("Second season.\n\n**Rating:** PG 13\n**Studios:** Bones");
    expect(parsed?.story).toBe("Second season.");
    expect(parsed?.facts).toMatchObject([{ field: "rating", value: "PG 13" }, { field: "studio", value: "Bones" }]);
  });

  it("leaves a story with a colon in it alone", () => {
    expect(parseDescriptionFacts("He said: no. Then the year: unknown, the type of man he was.")).toBeNull();
    expect(parseDescriptionFacts("Just a story without facts.")).toBeNull();
  });
});

describe("cleanStory", () => {
  it("cuts a franchise list and the site's guest notice off the story", () => {
    const story = "Сын Наруто готов показать миру, насколько достоин батьки. Это аниме состоит из: Наруто - ТВ (220 эп.), первый сериал, адаптация манги, 2002 Наруто OVA-1 - OVA (1 эп.), дополнение к сериалу, 2003 Наруто (фильм первый) - п/ф, дополнение к сериалу, 2004 Информация Посетители, находящиеся в группе Гости, не могут оставлять комментарии к данной публикации.";
    expect(cleanStory(story)).toBe("Сын Наруто готов показать миру, насколько достоин батьки.");
  });

  it("takes off Shikimori's markup and its credit, keeping the words and other brackets", () => {
    expect(cleanStory("Вторая часть [i]3-го сезона[/i].\n@Shikimori")).toBe("Вторая часть 3-го сезона.");
    expect(cleanStory("[character=12]Маомао[/character] и [прим. ред.] дворец")).toBe("Маомао и [прим. ред.] дворец");
  });

  it("gives a scripted source's title a plain story and leaves the rest of it alone", () => {
    expect(withPlainStory(title({ year: 2020, description: "Часть [i]2[/i]. @Shikimori" }))).toEqual(title({ year: 2020, description: "Часть 2." }));
    expect(withPlainStory(title({ year: 2020 }))).toEqual(title({ year: 2020 }));
  });

  it("keeps a story that only mentions a heading-like word", () => {
    const story = "Хронология: события идут после первого сезона, и герои - взрослые люди.";
    expect(cleanStory(story)).toBe(story);
  });
});

describe("withTitleFacts", () => {
  it("keeps studio, MAL score and age rating separate when stripping a facts block", () => {
    expect(withTitleFacts(title({
      description: "Story.\nStudios: Bones, MAPPA | MAL Score: 8,45/10 | Rating: PG-13",
    }))).toMatchObject({
      description: "Story.", studios: ["Bones", "MAPPA"], ageRating: "PG-13",
      ratings: [{ source: "MAL", value: 8.45 }],
    });
  });

  it("preserves structured fields and rejects scores on a different scale", () => {
    const ratings = [{ source: "MAL", value: 7 }];
    expect(withTitleFacts(title({
      studios: ["Bones"], ratings, description: "Studio: A | MAL Score: 8 | Score: 4/5",
    }))).toMatchObject({ studios: ["Bones"], ratings });
  });

  it.each(["8 из 12", "8 / 12", "1-8 of 12"])("splits episode progress %s", value => {
    expect(withTitleFacts(title({ description: "Серии: " + value + "\nТип: ТВ" })))
      .toMatchObject({ availableEpisodeCount: 8, episodeCount: 12 });
  });

  it("leaves open totals unknown", () => {
    expect(withTitleFacts(title({ description: "Серии: 8 из 12+\nТип: ТВ" })).episodeCount).toBeUndefined();
  });

  it.each([["Finished Airing", "released"], ["Not yet aired", "announced"], ["Currently Airing", "ongoing"]])(
    "reads the whole status %s", (status, expected) => {
      expect(withTitleFacts(title({ description: "Status: " + status + "\nType: TV" })).status).toBe(expected);
    },
  );

  it("fills the fields from the name and the description, keeping only the story", () => {
    const result = withTitleFacts(title({
      originalName: "Боруто: Новое поколение Наруто / Boruto: Naruto Next Generations [1-293 из 293]",
      description: "Год: 2017\nТип: ТВ\nКоличество серий: 293 (25 мин.)\nРежиссёр: Абэ Норийки\nОписание: И снова нас возвращают.",
      genres: ["приключения"],
      status: "completed",
    }));
    expect(result).toMatchObject({
      russianName: "Боруто: Новое поколение Наруто",
      originalName: "Boruto: Naruto Next Generations",
      availableEpisodeCount: 293,
      episodeCount: 293,
      year: 2017,
      type: "tv",
      description: "И снова нас возвращают.",
      genres: ["приключения"],
      status: "released",
    });
  });

  it("reads a type followed by more words, and not a word that merely starts like one", () => {
    expect(withTitleFacts(title({ originalName: "X", description: "Тип: ТВ (12 эп.)\nГод: 2020\nОписание: s" })).type).toBe("tv");
    expect(withTitleFacts(title({ originalName: "X", description: "Тип: Spinoff\nГод: 2020\nОписание: s" })).type).toBeUndefined();
  });

  it("does not overwrite what the source filled itself", () => {
    const result = withTitleFacts(title({ originalName: "X", year: 2020, type: "movie", description: "Год: 2017\nТип: ТВ\nОписание: story" }));
    expect(result).toMatchObject({ year: 2020, type: "movie", description: "story" });
  });

  it("returns an unremarkable title unchanged", () => {
    const plain = title({ originalName: "Frieren", description: "A mage outlives her party.", status: "ongoing" });
    expect(withTitleFacts(plain)).toEqual(plain);
  });
});

describe("the fields read from text", () => {
  const read = (description: string) => withTitleFacts(title({ description }));

  it.each<[string, Partial<AnimeTitle>]>([
    ["Режиссёр: Абэ Нориюки, Хирота Ясуюки", { directors: ["Абэ Нориюки", "Хирота Ясуюки"] }],
    ["Продолжительность: 24 мин.", { durationMinutes: 24 }],
    ["Длительность: 1 ч. 45 мин.", { durationMinutes: 105 }],
    ["Тривалість: ~24 хв", { durationMinutes: 24 }],
    ["Duration: 18 min. per ep.", { durationMinutes: 18 }],
    ["Duration: 1 hr 30 min", { durationMinutes: 90 }],
    ["Первоисточник: Ранобэ", { source: "light_novel" }],
    ["Source: Manga", { source: "manga" }],
    ["Сезон: весна 2024", { season: { name: "spring", year: 2024 } }],
    ["Сезон: Осінь 2021", { season: { name: "fall", year: 2021 } }],
    ["Следующий эпизод: 05.10.2024 18:30 МСК", { nextEpisodeAt: Date.UTC(2024, 9, 5, 15, 30) }],
    ["Next episode: 2024-10-05T18:30:00+09:00", { nextEpisodeAt: Date.UTC(2024, 9, 5, 9, 30) }],
    ["Next episode: Oct 5, 2024 18:30 UTC", { nextEpisodeAt: Date.UTC(2024, 9, 5, 18, 30) }],
    ["Следующий эпизод: 5 октября 2024, 18:30 (UTC+3)", { nextEpisodeAt: Date.UTC(2024, 9, 5, 15, 30) }],
    ["Кількість серій: 12 (24 хв)", { episodeCount: 12, durationMinutes: 24 }],
  ])("reads %s", (line, expected) => {
    expect(read(`Сюжет тут.\n\nТип: ТВ\n${line}`)).toEqual(title({ description: "Сюжет тут.", type: "tv", ...expected }));
  });

  it.each([
    "Продолжительность: 24",
    "Первоисточник: Crunchyroll",
    "Сезон: 2",
    "Season: 2022",
    "Следующий эпизод: 05.10.2024 18:30",
    "Следующий эпизод: 05.10.2024",
    "Next episode: Saturday 18:30 UTC",
    "Next episode: 31.02.2024 18:30 UTC",
    "Score: 4.5",
    "Рейтинг: 8.5",
    "Score: 4/5",
    "Episodes: 25+",
    "Тип: Донхуа",
    "Озвучка: Команда",
    "Fansub: Team",
  ])("leaves %s in the text, guessing nothing", (line) => {
    expect(read(`Сюжет тут.\n\nГод: 2020\nФормат: ТВ\n${line}`)).toEqual(title({ description: `Сюжет тут.\n\n${line}`, year: 2020, type: "tv" }));
  });

  it("drops a line that says nothing", () => {
    expect(read("Story.\n\nYear: 2020\nScore: ?\nStudio: \nType: TV")).toEqual(title({ description: "Story.", year: 2020, type: "tv" }));
  });

  it("keeps the story a block without its own label runs into", () => {
    expect(read("Год: 2020\nТип: ТВ\nСтрана: Япония\n\nПервый абзац.\n\nГод: так его звали. Тип: странный."))
      .toEqual(title({ description: "Первый абзац.\n\nГод: так его звали. Тип: странный.\n\nСтрана: Япония", year: 2020, type: "tv" }));
  });

  it("reads a block at each end, and one under a labelled story", () => {
    expect(read("Год: 2020\nТип: ТВ\n\nСюжет тут.\n\nСтудия: Bones\nСтатус: Вышел"))
      .toEqual(title({ description: "Сюжет тут.", year: 2020, type: "tv", studios: ["Bones"], status: "released" }));
    expect(read("Описание: Сюжет тут.\n\nГод: 2020\nТип: ТВ")).toEqual(title({ description: "Сюжет тут.", year: 2020, type: "tv" }));
  });

  it.each([
    "Он сказал: нет. Год: тяжёлый. Тип: странный человек.",
    "He had one rule: never ask for the source: it always lies.",
    "Его девиз:\nсезон: вечная весна.",
  ])("takes no colon of the story for a fact: %s", (story) => {
    expect(read(story)).toEqual(title({ description: story }));
  });

  it("does not let the text change what the source filled", () => {
    const filled = { year: 2020, status: "completed", directors: ["A"], durationMinutes: 20, source: "game", season: { name: "fall", year: 2020 } } as const;
    expect(withTitleFacts(title({ ...filled, directors: ["A"], description: "S.\n\nYear: 2017\nStatus: Ongoing\nDirector: B\nDuration: 24 min\nSource: Manga\nSeason: Spring 2017" })))
      .toEqual(title({ ...filled, directors: ["A"], status: "released", description: "S." }));
  });

  it("takes no total smaller than the episodes that are out", () => {
    const card = withTitleFacts(title({ originalName: "X [1-8 из 8+]", description: "Тип: ТВ\nСерий: 6\nОписание: s" }));
    expect(card).toMatchObject({ availableEpisodeCount: 8 });
    expect(card.episodeCount).toBeUndefined();
  });
});

// Answers of real APK sources (src/platform/electron/apkSamples.e2e.test.ts collects them), without
// addresses and with the stories replaced; `read` is every field that differs once it is read.
describe("the sample answers", () => {
  const samples = JSON.parse(readFileSync(new URL("./__fixtures__/titles.json", import.meta.url), "utf-8")) as Array<{ lang: string; raw: AnimeTitle; read: Partial<AnimeTitle> }>;

  it.each(samples.map((sample) => [`${sample.lang} ${sample.raw.originalName}`, sample] as const))("%s", (_name, { raw, read }) => {
    const before = structuredClone(raw);
    const card = withTitleFacts(raw);
    expect(card).toEqual({ ...raw, ...read });
    expect(raw).toEqual(before);
    // Read again - an old cache holds cards that were read before they were stored - nothing moves.
    expect(withTitleFacts(card)).toEqual(card);
    expect(sourceAnswer(card)).toBe(raw);
  });
});
