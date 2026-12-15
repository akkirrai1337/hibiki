import { describe, expect, it } from "vitest";
import { genreFilterDef, genreRow, genresByUse, toggleGenre } from "./catalogGenres";
import type { SearchFilterDef } from "@shared/types";

const def = (type: SearchFilterDef["type"]): SearchFilterDef => ({
  id: "genres",
  title: "Genres",
  type,
  options: [{ id: "", title: "Any" }, { id: "a", title: "Action" }, { id: "c", title: "Comedy" }, { id: "d", title: "Drama" }],
});

describe("the catalog's genre row", () => {
  it("is there only for a source with a genre filter", () => {
    expect(genreFilterDef([{ id: "type", title: "Type", type: "multi", options: [] }, def("multi")])?.id).toBe("genres");
    expect(genreFilterDef([{ id: "genre", title: "Genre", type: "text" }])).toBeNull();
  });
  it("puts the genres most titles have first, and leaves out a select's own off switch", () => {
    const ordered = genresByUse(def("select"), [{ genres: ["drama", "Comedy"] }, { genres: ["Drama"] }, { genres: undefined }] as never);
    expect(ordered.map((o) => o.id)).toEqual(["d", "c", "a"]);
  });
  it("keeps a genre picked in the filters window in sight", () => {
    const ordered = genresByUse(def("tristate"), []);
    expect(genreRow(ordered, { include: [], exclude: ["d"] }, 1).map((o) => o.id)).toEqual(["d", "a"]);
  });
  it("picks on a press and clears on the next, in the shape of the filter's type", () => {
    expect(toggleGenre(def("select"), "a", "c")).toBe("c");
    expect(toggleGenre(def("select"), "c", "c")).toBe("");
    expect(toggleGenre(def("multi"), ["a"], "c")).toEqual(["a", "c"]);
    expect(toggleGenre(def("multi"), ["a", "c"], "c")).toEqual(["a"]);
    expect(toggleGenre(def("tristate"), { include: ["a"], exclude: ["d"] }, "d")).toEqual({ include: ["a"], exclude: [] });
  });
});
