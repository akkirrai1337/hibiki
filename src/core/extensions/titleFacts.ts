// Facts a source left as text: many Aniyomi extensions have no fields for a title's year, type or
// episode count, so they write them into the description ("Год: 2017 Тип: ТВ Количество серий:
// 293 ... Описание: <the story>", or a trailing "**Rating:** PG-13" / "Type: TV | Episodes: 366"
// block) and into the name itself ("Ван Пис / One Piece [1-1180 из 10000+]"). This reads them back
// into AnimeTitle's own fields by one general rule, and takes only what it read out of the description.
//
// The rule is deliberately narrow: facts are recognised only by a fixed set of labels (Russian,
// Ukrainian, English), only as a block at the start or the end of the text, and only when at least
// two of them are there - a colon inside the story itself is never mistaken for one. A value that
// could mean two things (a score without its scale, a time without its zone) is not guessed: its line
// stays in the text, as do the lines of a block nobody here knows.
import { mergeTitle, type TitleFacts } from "@shared/mergeTitle";
import type { AiringSeason, AnimeOrigin, AnimeTitle, AnimeType } from "@shared/types";

type Field =
  | "year" | "type" | "episodes" | "status" | "genres" | "rating" | "score" | "malScore" | "names" | "studio"
  | "directors" | "duration" | "source" | "season" | "nextEpisode" | "ignored" | "story";

/** Labels, lower-cased, without the colon. "story" marks where the description proper begins. */
const LABELS: Array<[Field, string[]]> = [
  ["year", ["год", "год выхода", "год выпуска", "дата выхода", "рік", "рік виходу", "year", "release", "released", "aired", "premiered", "выпуск"]],
  ["type", ["тип", "type", "формат", "format"]],
  ["episodes", ["количество серий", "кол-во серий", "серий", "серии", "эпизоды", "эпизодов", "кількість серій", "серій", "episodes", "episode count", "total episode count", "total episodes"]],
  ["status", ["статус", "status"]],
  ["genres", ["жанр", "жанры", "жанри", "genre", "genres"]],
  ["rating", ["рейтинг", "возрастной рейтинг", "возрастные ограничения", "вікове обмеження", "rating", "age rating"]],
  ["score", ["оценка", "score", "mean score"]],
  ["malScore", ["рейтинг mal", "mal score", "myanimelist score"]],
  ["names", ["альтернативное название", "альтернативные названия", "другие названия", "оригинальное название", "назва", "other name", "other names", "alternative name", "alternative names", "alternative name(s)", "also known as", "synonyms", "japanese", "english"]],
  ["studio", ["студия", "студии", "студія", "studio", "studios"]],
  ["directors", ["режиссёр", "режиссер", "режиссёры", "режиссеры", "режисер", "режисери", "director", "directors"]],
  ["duration", ["длительность", "продолжительность", "длительность серии", "продолжительность серии", "тривалість", "duration", "episode duration"]],
  ["source", ["первоисточник", "першоджерело", "source", "source material"]],
  ["season", ["сезон", "season"]],
  ["nextEpisode", ["следующий эпизод", "следующая серия", "наступний епізод", "наступна серія", "next episode", "next airing episode"]],
  ["ignored", [
    "автор оригинала", "автор", "author", "озвучка", "озвучивание", "озвучення", "перевод", "subtitles",
    "страна", "country", "producers", "licensors", "трансляция", "выходит",
  ]],
  ["story", ["описание", "опис", "сюжет", "description", "synopsis", "summary", "plot"]],
];

const FIELD_BY_LABEL = new Map<string, Field>(LABELS.flatMap(([field, labels]) => labels.map((label): [string, Field] => [label, field])));
// Longest first, so "количество серий" wins over "серий" and "год выхода" over "год".
const LABEL_PATTERN = [...FIELD_BY_LABEL.keys()].sort((a, b) => b.length - a.length).map(escapeRegExp).join("|");
// A label is a whole word: at the start, or after whitespace / a separator; optionally in Markdown bold.
// Its value starts on the same line or the next, never past an empty one or another label.
const LABEL_RE = new RegExp(`(^|[\\s|•·;,(])\\*{0,2}(${LABEL_PATTERN})\\*{0,2}[^\\S\\n]*:[^\\S\\n]*\\*{0,2}[^\\S\\n]*(?:\\n(?=[^\\S\\n]*\\S)(?![^:\\n]{1,40}:)[^\\S\\n]*)?`, "giu");
/** A line that starts with one of the labels, whatever marks the list it is in. */
const LABELLED_LINE = new RegExp(`^\\s*[-•·|]?\\s*\\*{0,2}(${LABEL_PATTERN})\\*{0,2}[^\\S\\n]*:`, "iu");
/** A line of the same kind with a label unknown here ("Fansub: ..."): part of the block, kept as it is. */
const KEYED_LINE = /^\s*[-•·|]?\s*\*{0,2}\p{Lu}[^:.!?\n]{0,29}:\*{0,2}(?:\s.{0,160})?$/u;
/** What else a block may hold between its facts: the items of a list, a link on its own. */
const LOOSE_LINE = /^\s*(?:[-•·]\s.*|\[[^\]]*\]\([^)]*\))\s*$/u;

function escapeRegExp(text: string): string {
  return text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

interface Fact {
  field: Field;
  value: string;
  /** Its line as written, for a fact that could not be read and stays in the text. */
  text: string;
}

interface Segment {
  field: Field;
  labelStart: number;
  valueStart: number;
  valueEnd: number;
}

/** Every label in the text with what follows it, up to the next one. */
function segmentsOf(text: string): Segment[] {
  const matches = [...text.matchAll(LABEL_RE)];
  return matches.map((match, i) => ({
    field: FIELD_BY_LABEL.get(match[2].toLowerCase())!,
    labelStart: match.index + match[1].length,
    valueStart: match.index + match[0].length,
    valueEnd: i + 1 < matches.length ? matches[i + 1].index + matches[i + 1][1].length : text.length,
  }));
}

const tidy = (text: string): string => text.replace(/\*\*/g, "").replace(/[\s|•·;,(]+$/u, "").trim();
const unknownLine = (line: string): Fact => ({ field: "ignored", value: tidy(line), text: line.replace(/\*\*/g, "").trim() });

/** A segment's fact - the first line of its value - and the lines after it. */
function readSegment(text: string, segment: Segment): { fact: Fact; lines: string[] } {
  const [first, ...lines] = text.slice(segment.valueStart, segment.valueEnd).split("\n");
  return { fact: { field: segment.field, value: tidy(first), text: tidy(text.slice(segment.labelStart, segment.valueStart) + first) }, lines };
}

/** A block the text starts with: facts, then the story - after its own label, or after the last fact's line. */
function leadingBlock(text: string): { story: string | null; facts: Fact[] } | null {
  const segments = segmentsOf(text);
  if (segments.length === 0 || text.slice(0, segments[0].labelStart).replace(/[-•·|*]/g, "").trim() !== "") return null;
  const facts: Fact[] = [];
  let known = 0;
  let story = "";
  let labelled = false;
  for (const segment of segments) {
    if (segment.field === "story") {
      story = text.slice(segment.valueStart);
      labelled = true;
      break;
    }
    const { fact, lines } = readSegment(text, segment);
    facts.push(fact);
    known++;
    while (lines.length > 0 && KEYED_LINE.test(lines[0])) facts.push(unknownLine(lines.shift()!));
    const after = lines.join("\n");
    if (after.replace(/[-•·|*\s]/g, "") !== "") {
      story = after + text.slice(segment.valueEnd);
      break;
    }
  }
  if (known < (labelled ? 1 : 2)) return null;
  return { story: story.trim() || null, facts };
}

const isStoryLine = (line: string): boolean => FIELD_BY_LABEL.get(LABELLED_LINE.exec(line)?.[1].toLowerCase() ?? "") === "story";

/** A block the text ends with: the story, then lines of facts - never facts woven into a sentence. */
function trailingBlock(text: string): { story: string | null; facts: Fact[] } | null {
  const lines = text.split("\n");
  let start = -1;
  for (let i = lines.length - 1; i >= 0; i--) {
    if (LABELLED_LINE.test(lines[i]) && !isStoryLine(lines[i])) start = i;
    else if (lines[i].trim() !== "" && !KEYED_LINE.test(lines[i]) && !LOOSE_LINE.test(lines[i])) break;
  }
  if (start < 0) return null;
  const block = lines.slice(start).join("\n");
  const segments = segmentsOf(block).filter((segment) => segment.field !== "story");
  if (segments.length < 2) return null;
  // Unknown lines right above the first fact are the block's too.
  const first = start;
  while (start > 0 && KEYED_LINE.test(lines[start - 1]) && !isStoryLine(lines[start - 1])) start--;
  const facts: Fact[] = lines.slice(start, first).map(unknownLine);
  segments.forEach((segment, i) => {
    // Up to the next fact: a story label in here is not one, its line is kept.
    const valueEnd = segments[i + 1]?.labelStart ?? block.length;
    const { fact, lines: after } = readSegment(block, { ...segment, valueEnd });
    facts.push(fact, ...after.filter((line) => line.replace(/[-•·|*\s]/g, "") !== "").map(unknownLine));
  });
  // "Описание: <the story>", then the facts: with them gone the label has nothing to set apart.
  const before = lines.slice(0, start).join("\n").trim();
  const story = isStoryLine(before) ? before.replace(LABELLED_LINE, "").replace(/^\*\*/, "").trim() : before;
  return { story: story || null, facts };
}

/** A block nothing can be read from is as likely prose: the text stays as it was written. */
function understood<T extends { facts: Fact[] }>(block: T | null): T | null {
  if (!block) return null;
  const { read, left } = readFacts(block.facts);
  return read.length > 0 || left.length === 0 ? block : null;
}

/** The description split into its facts and the story, or null when it has no such block. */
export function parseDescriptionFacts(description: string): { story: string | null; facts: Fact[] } | null {
  const text = description.replace(/\r\n?/g, "\n");
  const leading = understood(leadingBlock(text));
  const trailing = leading ? (leading.story ? understood(trailingBlock(leading.story)) : null) : understood(trailingBlock(text));
  if (!leading && !trailing) return null;
  return { story: trailing ? trailing.story : leading!.story, facts: [...(leading?.facts ?? []), ...(trailing?.facts ?? [])] };
}

// Whole words: \b knows only Latin letters, so the end of a word is spelled out.
const WORD_END = String.raw`(?=$|[\s,.;:()/-])`;
const TYPE_ALIASES: Array<[RegExp, AnimeType]> = [
  [new RegExp(`^(тв[- ]сериал|tv[- ]series|тв|tv|сериал|серіал)${WORD_END}`, "i"), "tv"],
  [new RegExp(`^(полнометражный фильм|полнометражный|фильм|movie|film|фільм)${WORD_END}`, "i"), "movie"],
  [new RegExp(`^ova${WORD_END}`, "i"), "ova"],
  [new RegExp(`^ona${WORD_END}`, "i"), "ona"],
  [new RegExp(`^(спешл|special|спецвыпуск|sp)${WORD_END}`, "i"), "special"],
];

/** The type, when the value is that and at most a note in brackets: anything more is not only a type. */
function readType(value: string): AnimeType | null {
  for (const [pattern, type] of TYPE_ALIASES) {
    const found = pattern.exec(value);
    if (found && /^\s*(?:\([^)]*\))?\s*$/.test(value.slice(found[0].length))) return type;
  }
  return null;
}

function readStatus(value: string): string | null {
  if (value.length > 40) return null;
  const v = value.toLowerCase();
  if (/анонс|announced|upcoming|not yet|не вышел|не вийшов/.test(v)) return "announced";
  if (/вышел|заверш|released|finished|completed|вийшов/.test(v)) return "released";
  if (/онгоинг|онґоінг|онгоінг|выходит|ongoing|airing|виходить/.test(v)) return "ongoing";
  return null;
}

const SEASONS: Array<[RegExp, AiringSeason["name"]]> = [
  [/^(?:winter|зима|зимний|зимовий)$/iu, "winter"],
  [/^(?:spring|весна|весенний|весняний)$/iu, "spring"],
  [/^(?:summer|лето|летний|літо|літній)$/iu, "summer"],
  [/^(?:fall|autumn|осень|осенний|осінь|осінній)$/iu, "fall"],
];
const seasonName = (word: string): AiringSeason["name"] | null => SEASONS.find(([pattern]) => pattern.test(word.trim()))?.[1] ?? null;

const YEAR = /(?<!\d)(?:19|20)\d{2}(?!\d)/;
/** "Spring 2024", "весна 2024 года"; a season's number ("2") or a bare year is not one. */
function readSeason(value: string): AiringSeason | null {
  const found = /^(\p{L}+)[\s,]+((?:19|20)\d{2})(?:\s*(?:г\.?|год|года|р\.?|року|рік))?$/iu.exec(value);
  const name = found && seasonName(found[1]);
  return name ? { name, year: Number(found[2]) } : null;
}

const MONTHS: RegExp[] = [
  /^(?:jan|янв|січ)/i, /^(?:feb|фев|лют)/i, /^(?:mar|мар|бер)/iu, /^(?:apr|апр|кві)/i, /^(?:may|ма[йя]|тра)/i, /^(?:june?|июн|чер)/i,
  /^(?:july?|июл|лип)/i, /^(?:aug|авг|сер)/i, /^(?:sep|сен|вер)/i, /^(?:oct|окт|жов)/i, /^(?:nov|ноя|лис)/i, /^(?:dec|дек|гру)/i,
];
const monthOf = (word: string): number => MONTHS.findIndex((pattern) => pattern.test(word));

/** The first year of a value that is nothing but a date or a span of dates. */
function readYear(value: string): number | null {
  const year = YEAR.exec(value)?.[0];
  if (!year) return null;
  const words = value.match(/\p{L}+/gu) ?? [];
  const dateWord = (word: string) => monthOf(word) >= 0 || seasonName(word) !== null || /^(?:г|год|года|р|рік|року|to|till|present|now|с|по|до|з|от|від|н|в|настоящее|время|st|nd|rd|th)$/iu.test(word);
  return value.length <= 60 && words.every(dateWord) ? Number(year) : null;
}

/** Minutes of "25 мин.", "1 ч. 45 мин.", "1 hr 30 min", "20 min per ep"; a bare number has no unit to go by. */
function readMinutes(value: string): number | null {
  const found = /^[~≈]?\s*(?:(\d{1,2})\s*(?:часа|часов|час|год(?:ини|ина|ин)?|ч|hours?|hrs?|h)\.?,?\s*)?(?:(\d{1,3})\s*(?:минуты|минута|минут|мин|хвилини|хвилина|хвилин|хв|м|minutes?|mins?|m)\.?)?\s*(?:(?:per|an|each|за|на|~)?\s*(?:episodes?|eps?|серию|серия|серію|серія|эпизод|епізод|эп)\.?)?$/iu.exec(value);
  if (!found || (!found[1] && !found[2])) return null;
  const minutes = Number(found[1] ?? 0) * 60 + Number(found[2] ?? 0);
  return minutes > 0 && minutes <= 600 ? minutes : null;
}

const ORIGINS: Array<[RegExp, AnimeOrigin]> = [
  [/^(?:web[- ]?(?:manga|comic)|веб[- ]?(?:манга|манґа|комикс))$/iu, "web_manga"],
  [/^(?:манга|манґа|manga|4-koma(?: manga)?)$/iu, "manga"],
  [/^(?:ранобэ|ранобе|лайт-?новелла|light novel)$/iu, "light_novel"],
  [/^(?:веб-?новелла|web novel)$/iu, "web_novel"],
  [/^(?:визуальная новелла|визуальный роман|візуальна новела|visual novel)$/iu, "visual_novel"],
  [/^(?:роман|книга|novel|book)$/iu, "novel"],
  [/^(?:игра|видеоигра|гра|відеогра|(?:video |card )?game)$/iu, "game"],
  [/^(?:оригинал|оригинальный сценарий|оригинальное произведение|оригінал|original(?: work)?)$/iu, "original"],
  [/^(?:другое|інше|other)$/iu, "other"],
];

/** Offsets from UTC in minutes, for zones a source names; any other leaves the time unknown. */
const ZONES: Record<string, number> = { utc: 0, gmt: 0, z: 0, мск: 180, msk: 180, jst: 540 };

/** The moment a value names in full - day, month, year, time and zone - in ms. Nothing missing is guessed. */
function readMoment(value: string): number | null {
  const iso = /^(\d{4})-(\d{2})-(\d{2})[T\s](\d{2}):(\d{2})(?::(\d{2})(?:\.\d+)?)?\s*(.+)$/.exec(value);
  const dotted = /^(\d{1,2})\.(\d{1,2})\.(\d{4}),?\s+(?:(?:в|о|at)\s+)?(\d{1,2}):(\d{2})\s*(.+)$/iu.exec(value);
  const dayFirst = /^(\d{1,2})\s+(\p{L}+)\.?,?\s+(\d{4})(?:\s*(?:г\.?|года|р\.?|року))?,?\s+(?:(?:в|о|at)\s+)?(\d{1,2}):(\d{2})\s*(.+)$/iu.exec(value);
  const monthFirst = /^(\p{L}+)\.?\s+(\d{1,2}),?\s+(\d{4}),?\s+(?:at\s+)?(\d{1,2}):(\d{2})\s*(.+)$/iu.exec(value);
  const parts = iso ? [iso[1], Number(iso[2]) - 1, iso[3], iso[4], iso[5], iso[7]]
    : dotted ? [dotted[3], Number(dotted[2]) - 1, dotted[1], dotted[4], dotted[5], dotted[6]]
    : dayFirst ? [dayFirst[3], monthOf(dayFirst[2]), dayFirst[1], dayFirst[4], dayFirst[5], dayFirst[6]]
    : monthFirst ? [monthFirst[3], monthOf(monthFirst[1]), monthFirst[2], monthFirst[4], monthFirst[5], monthFirst[6]]
    : null;
  if (!parts) return null;
  const zone = /^\(?\s*(utc|gmt|z|мск|msk|jst)?\s*(?:([+-])(\d{1,2})(?::?(\d{2}))?)?\s*\)?$/iu.exec(String(parts[5]).trim());
  const name = zone?.[1]?.toLowerCase();
  // "МСК+2" is a zone of its own kind; only UTC and GMT take an offset here.
  if (!zone || (!name && !zone[2]) || (zone[2] && name && name !== "utc" && name !== "gmt")) return null;
  const offset = zone[2] ? (zone[2] === "-" ? -1 : 1) * (Number(zone[3]) * 60 + Number(zone[4] ?? 0)) : ZONES[name!];
  const [year, month, day, hour, minute] = parts.slice(0, 5).map(Number);
  if (month < 0 || month > 11 || day < 1 || day > 31 || hour > 23 || minute > 59) return null;
  const at = Date.UTC(year, month, day, hour, minute);
  return new Date(at).getUTCDate() === day ? at - offset * 60_000 : null;
}

const listOf = (value: string, separator: RegExp, longest = 60): string[] | null => {
  const items = value.split(separator).map((item) => item.trim()).filter(Boolean);
  return items.length > 0 && items.every((item) => item.length <= longest) ? [...new Set(items)] : null;
};

/** What a value says in its field's terms, or null when it is not understood in full. */
function readFact(field: Field, value: string): TitleFacts | null {
  switch (field) {
    case "year": {
      const year = readYear(value);
      const season = readSeason(value);
      return year === null ? null : { year, ...(season ? { season } : {}) };
    }
    case "season": {
      const season = readSeason(value);
      return season && { season };
    }
    case "type": {
      const type = readType(value);
      return type ? { type } : null;
    }
    case "episodes": {
      // "8 из 12", "293", "10000+ (25 мин.)": what a "+" leaves open is not a total.
      const found = /^(?:1\s*[-–]\s*)?(\d+)(?:\s*(?:из|of|з|\/)\s*(\d+|\?))?\s*(\+?)\s*(?:эпизодов|эпизода|эпизод|эп|серий|серии|серия|серій|серії|серія|сер|episodes?|eps?)?\.?\s*(?:\(([^)]*)\))?$/iu.exec(value);
      if (!found) return null;
      const durationMinutes = found[4] ? readMinutes(found[4].trim()) : null;
      const duration = durationMinutes ? { durationMinutes } : {};
      if (found[2] !== undefined) {
        const total = found[3] ? 0 : Number(found[2]) || 0;
        return { availableEpisodeCount: Number(found[1]), ...(total > 0 ? { episodeCount: total } : {}), ...duration };
      }
      if (found[3] || Number(found[1]) === 0) return durationMinutes ? duration : null;
      return { episodeCount: Number(found[1]), ...duration };
    }
    case "status": {
      const status = readStatus(value);
      return status ? { status } : null;
    }
    case "genres": {
      const genres = listOf(value, /\s*[,;/]\s*/);
      return genres && { genres };
    }
    case "studio": {
      const studios = listOf(value, /[,;]|\s+\/\s+/);
      return studios && { studios };
    }
    case "directors": {
      const directors = listOf(value, /[,;]|\s+\/\s+/);
      return directors && { directors };
    }
    case "duration": {
      const durationMinutes = readMinutes(value);
      return durationMinutes ? { durationMinutes } : null;
    }
    case "source": {
      const source = ORIGINS.find(([pattern]) => pattern.test(value))?.[1];
      return source ? { source } : null;
    }
    case "nextEpisode": {
      const nextEpisodeAt = readMoment(value);
      return nextEpisodeAt ? { nextEpisodeAt } : null;
    }
    case "malScore":
    case "score":
    case "rating": {
      const score = /^(\d+(?:[.,]\d+)?)(\s*\/\s*10)?$/.exec(value);
      if (score) {
        const number = Number(score[1].replace(",", "."));
        // Of ten when it says so, when the site is known to count so, or when it is past five.
        const ofTen = !!score[2] || field === "malScore" || (field === "score" && number > 5);
        return ofTen && number > 0 && number <= 10 ? { ratings: [{ source: field === "malScore" ? "MAL" : "Source", value: number }] } : null;
      }
      return field === "rating" && value.length <= 60 && !/^\d+(?:[.,]\d+)?\s*\//.test(value) ? { ageRating: value } : null;
    }
    case "names": {
      const synonyms = listOf(value, /\s*[,;]\s*/, 200);
      return synonyms && { synonyms };
    }
    default:
      return null;
  }
}

/** A label with nothing after it, or a mark for nothing: there is no fact in it to keep. */
const isBlank = (value: string): boolean => /^(?:[?\s–—-]*|n\/?a|unknown|неизвестно|невідомо)$/iu.test(value);

/** Reads every fact; `left` is the lines that stay text. */
function readFacts(facts: Fact[]): { read: TitleFacts[]; left: string[] } {
  const read: TitleFacts[] = [];
  const left: string[] = [];
  // "Season: Summer" with "Year: 2023" beside it is one fact written as two.
  const bareYear = facts.find((fact) => fact.field === "year" && /^(?:19|20)\d{2}$/.test(fact.value))?.value;
  for (const { field, value, text } of facts) {
    if (field !== "ignored" && isBlank(value)) continue;
    const fact = readFact(field, value) ?? (field === "season" && bareYear && seasonName(value) ? readFact(field, `${value} ${bareYear}`) : null);
    if (fact) read.push(fact);
    else if (text) left.push(text);
  }
  return { read, left };
}

// "[1-293 из 293]", "[1-1180 из 10000+]", "[1-12 of 12]", "[12 из 24]": what is out of what is planned.
const EPISODE_BRACKET = /\[\s*(?:(\d+)\s*[-–]\s*)?(\d+)\s*(?:из|of|з)\s*(\d+)(\+?)\s*\]/i;

/** A name with its bracketed episode counts and trailing notes taken off, and split "Русское / Original". */
export function parseTitleName(name: string): { russian?: string; original: string; available?: number; total?: number } {
  let base = name;
  let available: number | undefined;
  let total: number | undefined;
  const counts = base.match(EPISODE_BRACKET);
  if (counts) {
    available = Number(counts[2]);
    if (!counts[4]) total = Number(counts[3]);
    base = base.slice(0, counts.index).trim();
  } else {
    // Other trailing bracket notes ("[1181 серия - в 2027 году]") are not part of the name either.
    base = base.replace(/(\s*\[[^\]]*\])+\s*$/, "").trim();
  }
  const parts = base.split(/\s+\/\s+/);
  if (parts.length === 2) {
    const cyrillic = /[а-яёіїєґ]/i;
    const [first, second] = parts;
    if (cyrillic.test(first) && !cyrillic.test(second)) return { russian: first, original: second, available, total };
    if (cyrillic.test(second) && !cyrillic.test(first)) return { russian: second, original: first, available, total };
  }
  return { original: base, available, total };
}

// Site furniture some extensions scrape along with the story.
const BOILERPLATE = [
  /\s*(Информация\s+)?Посетители,\s*находящиеся в группе Гости,\s*не могут оставлять комментарии к данной публикации\.?/giu,
  /\s*(Внимание!?\s*)?Для того,? чтобы оставить комментарий,? (необходимо|нужно) (зарегистрироваться|авторизоваться)[^.]*\.?/giu,
];

// The heading of a franchise / watch-order list the site appends to the story.
const LIST_HEADING = /((?:Это|Данное)\s+аниме\s+состоит\s+из|Порядок\s+просмотра|Хронология(?:\s+просмотра)?|Франшиза|Связанные\s+(?:аниме|тайтлы|релизы)|Watch\s+order|Franchise|Related\s+(?:anime|titles))\s*:/iu;
// One entry of such a list: "Наруто - ТВ (220 эп.)", "... - п/ф", "... - OVA (1 эп.)".
const LIST_ENTRY = /\s[-–—]\s*(?:ТВ|TV|OVA|ONA|п\/ф|к\/ф|фильм|спешл|special|movie|сериал)(?=$|[\s,.;:()])/giu;

// Shikimori's markup, which sources pass along as it is: "[i]...[/i]", "[character=123]Name[/character]".
// Only its own tags - a bracketed note of the writer's stays.
const MARKUP = /\[\/?(?:i|b|u|s|url|size|color|quote|spoiler|spoiler_block|center|right|list|br|hr|anime|manga|ranobe|character|person)(?:=[^\]]*)?\]/giu;
// The credit it ends with.
const CREDIT = /\s*(?:@|©|\(c\))\s*(?:Shikimori|Шикимори)\.?\s*$/iu;

const plainStory = (story: string): string => story.replace(MARKUP, "").replace(CREDIT, "").trim();

/** The same title with its story as plain text. */
export function withPlainStory(title: AnimeTitle): AnimeTitle {
  return title?.description ? { ...title, description: plainStory(title.description) || null } : title;
}

/** The story without site furniture, markup and credit, and without a franchise list tacked onto its end. */
export function cleanStory(story: string | null | undefined): string | null {
  if (!story) return story ?? null;
  let text = plainStory(story);
  for (const pattern of BOILERPLATE) text = text.replace(pattern, "");
  const heading = LIST_HEADING.exec(text);
  // Only a real list - at least two "Title - TYPE" entries after the heading; the cut starts at the heading.
  if (heading && (text.slice(heading.index).match(LIST_ENTRY) ?? []).length >= 2) {
    text = text.slice(0, heading.index);
  }
  return plainStory(text) || null;
}

/** The answers behind the titles read below, for the title cache: it keeps what the source said (offlineCache.ts). */
const answers = new WeakMap<AnimeTitle, AnimeTitle>();

/** The source's own answer a title was read from; the title itself when nothing was read. */
export function sourceAnswer(title: AnimeTitle): AnimeTitle {
  return answers.get(title) ?? title;
}

/**
 * The same title with the facts its source left as text moved into its fields. Fields the source
 * did fill are kept as they are; what could not be read stays in the description, after the story.
 * Reading a title that was read before changes nothing.
 */
export function withTitleFacts(title: AnimeTitle): AnimeTitle {
  const base: AnimeTitle = { ...title };
  const facts: TitleFacts[] = [];
  if (title.originalName) {
    const name = parseTitleName(title.originalName);
    base.originalName = name.original;
    facts.push({ russianName: name.russian, availableEpisodeCount: name.available, episodeCount: name.total });
  }
  if (title.description) {
    const parsed = parseDescriptionFacts(title.description);
    const { read, left } = readFacts(parsed?.facts ?? []);
    const story = cleanStory(parsed ? parsed.story : title.description);
    base.description = [story, left.map(plainStory).filter(Boolean).join("\n")].filter(Boolean).join("\n\n") || null;
    facts.push(...read);
  }
  // Aniyomi's "finished" is the app's "released".
  if (base.status === "completed") base.status = "released";
  const card = mergeTitle(base, facts);
  answers.set(card, title);
  return card;
}
