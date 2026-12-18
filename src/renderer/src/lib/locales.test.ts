// @vitest-environment jsdom
// Every translation against the English one: no string lost, no placeholder dropped or misspelt.
// The types don't catch it: a missing key just shows another language's text.
import { describe, expect, it } from "vitest";
import { LOCALES } from "./i18n";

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

  it("has the same strings as English", () => {
    expect(baseKeys(own)).toEqual(baseKeys(reference));
  });

  it("has every plural form its language uses", () => {
    // Only the forms whole numbers take: every count in the app is one (Russian's "other" is for fractions).
    const rules = new Intl.PluralRules(code);
    const forms = [...new Set([...Array(200).keys(), 1_000_000].map((n) => rules.select(n)))];
    const plurals = [...reference.keys()].filter((key) => key.endsWith("_other")).map((key) => key.replace(PLURAL, ""));
    const missing = plurals.flatMap((key) => forms.map((form) => `${key}_${form}`)).filter((key) => !own.has(key));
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
