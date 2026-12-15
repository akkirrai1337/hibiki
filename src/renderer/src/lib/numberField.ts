/**
 * What a number typed so far means for a bounded field. A year is typed digit by digit, and "2" is not
 * a year yet: holding every keystroke to the bounds turned it into 1940 on the spot and made the field
 * impossible to fill in.
 *
 * `undefined`: not a value yet, leave what is set. `null`: emptied, no bound.
 */
export function typedNumber(text: string, min: number, max: number): number | null | undefined {
  if (text === "") return null;
  const value = Number(text);
  return Number.isFinite(value) && value >= min && value <= max ? value : undefined;
}

/** What is made of it once the field is left: a finished number is held to the bounds, an unfinished one dropped. */
export function settledNumber(text: string, min: number, max: number): number | null | undefined {
  const typed = typedNumber(text, min, max);
  if (typed !== undefined) return typed;
  const value = Number(text);
  if (!Number.isFinite(value) || text.length < String(min).length) return undefined;
  return Math.min(max, Math.max(min, value));
}

/**
 * The two ends of a range after one of them was set: the other is pushed along rather than blocking
 * it, and an end at its limit is no filter at all.
 */
export function rangeWith(range: { from: number | null; to: number | null }, end: "from" | "to", value: number | null, min: number, max: number): { from: number | null; to: number | null } {
  let from = end === "from" ? value : range.from;
  let to = end === "to" ? value : range.to;
  if (from !== null && to !== null && from > to) {
    if (end === "from") to = from;
    else from = to;
  }
  return { from: from === null || from <= min ? null : from, to: to === null || to >= max ? null : to };
}
