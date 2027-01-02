// @vitest-environment jsdom
// Every translation against the English one: no string lost, no placeholder dropped or misspelt.
// Only English and Russian have to be complete at any time. The other languages are caught up before a
// release (`npm run i18n:missing` lists what they lack) and show English (Ukrainian: Russian) until then.
// The types don't catch it: a missing key just shows another language's text.
import { describe, expect, it } from "vitest";
import { LOCALES } from "./i18n";

const ALWAYS_COMPLETE = ["en", "ru"];
const PLURAL = /_(zero|one|two|few|many|other)$/;

function flatten(messages: object, prefix = ""): [string, string][] {
  return Object.entries(messages).flatMap(([key, value]): [string, string][] =>
    typeof value === "string" ? [[prefix + key, value]] : flatten(value as object, `${prefix}${key}.`),
  );
}

const placeholders = (text: string) => [...new Set(text.match(/{{\s*\w+\s*}}/g) ?? [])].sort();
const strings = new Map(LOCALES.map(({ code, messages }) => [code as string, new Map(flatten(messages))]));
const reference = strings.get("en")!;
const baseKeys = (map: Map<string, string>) => [...new Set([...map.keys()].map((key) => key.replace(PLURAL, "")))].sort();

describe.each(LOCALES.map(({ code }) => code))("%s", (code) => {
  const own = strings.get(code)!;

  it("has no strings English lacks", () => {
    const known = new Set(baseKeys(reference));
    expect(baseKeys(own).filter((key) => !known.has(key))).toEqual([]);
  });

  it.runIf(ALWAYS_COMPLETE.includes(code))("has every string", () => {
    expect(baseKeys(own)).toEqual(baseKeys(reference));
  });

  it("has every plural form its language uses", () => {
    // Only the forms whole numbers take: every count in the app is one (Russian's "other" is for fractions).
    const rules = new Intl.PluralRules(code);
    const forms = [...new Set([...Array(200).keys(), 1_000_000].map((n) => rules.select(n)))];
    const plurals = [...reference.keys()].filter((key) => key.endsWith("_other")).map((key) => key.replace(PLURAL, ""));
    const started = new Set(baseKeys(own));
    const missing = plurals.filter((key) => started.has(key)).flatMap((key) => forms.map((form) => `${key}_${form}`)).filter((key) => !own.has(key));
    expect(missing).toEqual([]);
  });

  it("keeps the placeholders", () => {
    const broken = [...own].filter(([key, text]) => {
      const original = reference.get(key) ?? reference.get(key.replace(PLURAL, "_other"));
      return original !== undefined && placeholders(text).join() !== placeholders(original).join();
    });
    expect(broken).toEqual([]);
  });
});

// The title page's button joins the two: "Continue · Ep. 3" and "11 min left".
it.each(LOCALES.map(({ code }) => code))("%s says \"Continue\" once on the title page's button", (code) => {
  const own = strings.get(code)!;
  const verb = own.get("detail.continueNext")!.split(" · ")[0]!;
  expect(own.get("detail.continueRemaining")).not.toContain(verb);
  expect(own.get("detail.continueLessThanMinute")).not.toContain(verb);
});
