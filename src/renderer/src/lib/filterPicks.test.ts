// @vitest-environment jsdom
import { expect, it } from "vitest";
import i18n from "@/lib/i18n";
import { filterPicks } from "./filterPicks";
import type { FilterValue, SearchFilterDef } from "@shared/types";

const option = (title: string) => ({ id: title.toLowerCase(), title });
const picks = (def: SearchFilterDef, value: FilterValue | undefined) => filterPicks(def, value, i18n.getFixedT("en"));
const labels = (def: SearchFilterDef, value: FilterValue | undefined) => picks(def, value).map((pick) => pick.label);

it("lists every option picked, and what is left once one is taken off", () => {
  const multi: SearchFilterDef = { id: "studio", title: "Studio", type: "multi", options: ["Bones", "Mappa", "Wit"].map(option) };
  expect(labels(multi, undefined)).toEqual([]);
  expect(labels(multi, [])).toEqual([]);
  expect(picks(multi, ["bones", "wit"]).map(({ label, without }) => [label, without])).toEqual([["Bones", ["wit"]], ["Wit", ["bones"]]]);

  const genres: SearchFilterDef = { ...multi, id: "genres", type: "tristate" };
  expect(picks(genres, { include: ["bones"], exclude: ["wit"] })[1]).toMatchObject({ label: "Wit", excluded: true, without: { include: ["bones"], exclude: [] } });

  expect(picks({ ...multi, type: "select" }, "mappa")).toMatchObject([{ label: "Mappa", without: "" }]);
});

it("says a slider's span as one pick, its open end at the filter's own limit", () => {
  const range: SearchFilterDef = { id: "rating", title: "Rating", type: "range", min: 0, max: 10 };
  expect(labels(range, { from: 7 })).toEqual(["7–10"]);
  expect(labels(range, { from: 8, to: 8 })).toEqual(["8"]);

  const years: SearchFilterDef = { id: "year", title: "Year", type: "multi", options: ["2003", "2002", "2001"].map(option) };
  expect(labels(years, ["2003", "2002"])).toEqual(["2002–2003"]);

  const age: SearchFilterDef = { id: "ageRating", title: "Age rating", type: "multi", options: ["PG-13", "G", "R+"].map(option) };
  expect(labels(age, ["g", "pg-13"])).toEqual(["Up to PG-13"]);
});
