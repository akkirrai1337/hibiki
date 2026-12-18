// @vitest-environment jsdom
import { expect, it } from "vitest";
import { findLocales } from "./i18n";

const found = (query: string, inLanguage = "ru") => findLocales(query, inLanguage).map(({ code }) => code);

it("finds a language by its own name, its name in the current language, in English, or its code", () => {
  expect(found("укра")).toEqual(["uk"]);
  expect(found("Испан")).toEqual(["es"]);
  expect(found("portuguese")).toEqual(["pt"]);
  expect(found("EN")).toContain("en");
});

it("does not ask for accents, and lists everything for an empty query", () => {
  expect(found("espanol")).toEqual(["es"]);
  expect(found("  ")).toEqual(["ru", "en", "uk", "es", "pt", "id", "fr"]);
  expect(found("qqq")).toEqual([]);
});
