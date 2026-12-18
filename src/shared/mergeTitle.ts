// One title card out of several answers, filling only what is missing. The order says who is believed:
// the card's own fields first, then the supplements as given (the facts of the same answer's text, then
// a tracker's, then a catalog's). A value the source gave is never replaced, whatever anyone else says.
//
// Only the fields listed here can be filled. What the app acts on - ids, links, related titles,
// playback, pictures - is never taken from a supplement.
import type { AnimeTitle, TitleRating } from "./types";

/** What may be filled in a card from the text of the source's own answer. */
export type TitleFacts = Partial<Pick<AnimeTitle,
  | "russianName" | "synonyms" | "year" | "type" | "episodeCount" | "availableEpisodeCount" | "studios" | "status"
  | "description" | "nextEpisodeAt" | "genres" | "ratings" | "ageRating" | "directors" | "durationMinutes" | "source" | "season"
>>;

/**
 * What may be filled from outside the source (a tracker, a catalog). Not the episodes that are out -
 * only the source knows what it has - and not the name the page is headed with.
 */
export type TitleSupplement = Omit<TitleFacts, "russianName" | "availableEpisodeCount">;

/** Text that stands for "no value": "?", "—", "0", "неизвестно", "N/A". */
const PLACEHOLDER = /^(?:0+|[?.\s–—-]+|n\/?a|none|null|undefined|unknown|tb[ad]|not available|неизвестн(?:о|ый|ая|ые)|не указан(?:о|а|ы)?|нет(?: данных)?|отсутствует|невідом(?:о|ий|а)|не вказано|немає(?: даних)?)\.?$/iu;
const NO_DESCRIPTION = /^(?:no (?:description|synopsis|summary|overview)(?: (?:available|found|provided|yet))?|(?:описани[ея]|опису?)\s+(?:отсутствует|нет|пока нет|відсутній|немає)|(?:нет|без|немає) (?:описания|опису))\.?$/iu;
/** A name every title could have: "Эпизод 5", "Episode". */
const GENERIC_NAME = /^(?:эпизод|серия|епізод|серія|episode|ep\.?)\s*\d*$/iu;

const noText = (value: unknown): boolean => typeof value !== "string" || value.trim() === "" || PLACEHOLDER.test(value.trim());
const noName = (value: unknown): boolean => noText(value) || GENERIC_NAME.test((value as string).trim());
const noStory = (value: unknown): boolean => noText(value) || NO_DESCRIPTION.test((value as string).trim());
const noList = (value: unknown): boolean => !Array.isArray(value) || value.every(noText);
const notPositive = (value: unknown): boolean => typeof value !== "number" || !Number.isFinite(value) || value <= 0;

type Field = keyof TitleFacts;
const MISSING: Record<Exclude<Field, "ratings">, (value: unknown) => boolean> = {
  russianName: noName,
  synonyms: noList,
  year: (value) => notPositive(value) || (value as number) < 1900 || (value as number) > 2100,
  type: noText,
  // Before the total: it is what a total is checked against.
  availableEpisodeCount: (value) => typeof value !== "number" || !Number.isFinite(value) || value < 0,
  episodeCount: notPositive,
  studios: noList,
  status: noText,
  description: noStory,
  nextEpisodeAt: notPositive,
  genres: noList,
  ageRating: noText,
  directors: noList,
  durationMinutes: notPositive,
  source: noText,
  season: (value) => !value || typeof value !== "object" || noText((value as { name?: unknown }).name) || notPositive((value as { year?: unknown }).year),
};

/** Whether the field holds nothing worth keeping. No episodes out yet (0) is something. */
export function isMissing(field: Exclude<Field, "ratings">, value: unknown): boolean {
  return MISSING[field](value);
}

const isScore = (rating: TitleRating | null | undefined): rating is TitleRating =>
  !!rating && !noText(rating.source) && !notPositive(rating.value) && rating.value <= 10;
const site = (rating: TitleRating): string => rating.source.trim().toLowerCase();

/** Each rating site on its own: the card's score stays, a site it has no score of is added. */
function mergeRatings(base: TitleRating[] | null | undefined, offered: TitleRating[] | null | undefined): TitleRating[] | null {
  const known = (Array.isArray(base) ? base : []).filter(isScore);
  const sites = new Set(known.map(site));
  const added: TitleRating[] = [];
  for (const rating of Array.isArray(offered) ? offered : []) {
    if (!isScore(rating) || sites.has(site(rating))) continue;
    sites.add(site(rating));
    added.push({ ...rating });
  }
  return added.length > 0 ? [...known, ...added] : null;
}

/** A value that contradicts what the card already says does not go in: more episodes out than there are in all. */
function contradicts(card: AnimeTitle, field: Field, value: unknown): boolean {
  if (field === "episodeCount") return !isMissing("availableEpisodeCount", card.availableEpisodeCount) && (value as number) < card.availableEpisodeCount!;
  if (field === "availableEpisodeCount") return !isMissing("episodeCount", card.episodeCount) && (value as number) > card.episodeCount!;
  return false;
}

const copied = (value: unknown): unknown => (Array.isArray(value) ? value.filter((item) => !noText(item)) : value);

/** The card with its gaps filled from the supplements, the first that has a value winning. The inputs are left as they are. */
export function mergeTitle(base: AnimeTitle, supplements: ReadonlyArray<TitleFacts | null | undefined>): AnimeTitle {
  const card: AnimeTitle = { ...base };
  for (const supplement of supplements) {
    if (!supplement) continue;
    for (const field of Object.keys(MISSING) as Array<keyof typeof MISSING>) {
      const value = supplement[field];
      if (isMissing(field, value) || !isMissing(field, card[field]) || contradicts(card, field, value)) continue;
      Object.assign(card, { [field]: copied(value) });
    }
    const ratings = mergeRatings(card.ratings, supplement.ratings);
    if (ratings) card.ratings = ratings;
  }
  return card;
}
