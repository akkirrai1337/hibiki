import { describe, expect, it } from "vitest";
import { rangeWith, settledNumber, typedNumber } from "./numberField";

describe("typing a year", () => {
  it("leaves an unfinished year alone until it is one", () => {
    expect(["2", "20", "201", "2010"].map((text) => typedNumber(text, 1940, 2027))).toEqual([undefined, undefined, undefined, 2010]);
    expect(typedNumber("", 1940, 2027)).toBeNull();
  });
  it("on leaving the field holds a whole year to the bounds and drops a piece of one", () => {
    expect(settledNumber("3000", 1940, 2027)).toBe(2027);
    expect(settledNumber("1800", 1940, 2027)).toBe(1940);
    expect(settledNumber("20", 1940, 2027)).toBeUndefined();
  });
});

describe("the ends of a range", () => {
  it("push each other along", () => {
    expect(rangeWith({ from: null, to: 2005 }, "from", 2010, 1940, 2027)).toEqual({ from: 2010, to: 2010 });
    expect(rangeWith({ from: 2015, to: null }, "to", 2010, 1940, 2027)).toEqual({ from: 2010, to: 2010 });
  });
  it("are no filter at their limits", () => {
    expect(rangeWith({ from: 2000, to: 2010 }, "from", 1940, 1940, 2027)).toEqual({ from: null, to: 2010 });
    expect(rangeWith({ from: 2000, to: 2010 }, "to", 2027, 1940, 2027)).toEqual({ from: 2000, to: null });
  });
});
