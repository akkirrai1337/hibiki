import { expect, it } from "vitest";
import { YUMMY_ID, YUMMY_SORTS } from "@shared/builtInSources";
import { homeOrder } from "./catalogSort";

const pending = { data: undefined, isFetched: false };

it("starts Yummy home rows before genres arrive without changing their query keys later", () => {
  const data = { sortOptions: YUMMY_SORTS.map(id => ({ id, title: id })), filters: [] };
  for (const override of [undefined, "retired", ...YUMMY_SORTS]) {
    const early = homeOrder(YUMMY_ID, override, pending);
    expect(early).toEqual({ ready: true, sort: override && override !== "retired" ? override : "relevance" });
    expect(homeOrder(YUMMY_ID, override, { data, isFetched: true })).toEqual(early);
  }
});

it("waits for extension settings, honors saved orders and falls back after failure", () => {
  expect(homeOrder("ext", "popular", pending).ready).toBe(false);
  const data = { sortOptions: [{ id: "popular", title: "Popular" }], filters: [] };
  expect(homeOrder("ext", "popular", { data, isFetched: false })).toEqual({ ready: true, sort: "popular" });
  expect(homeOrder("ext", "popular", { data: undefined, isFetched: true })).toEqual({ ready: true, sort: undefined });
});
