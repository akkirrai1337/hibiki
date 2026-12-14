import { describe, expect, it } from "vitest";
import { clock } from "./clock";

describe("clock", () => {
  it("writes minutes and seconds, and hours once there are some", () => {
    expect(clock(83_000)).toBe("1:23");
    expect(clock(5_000)).toBe("0:05");
    expect(clock(3_723_000)).toBe("1:02:03");
  });

  it("rounds to the second and never goes below zero", () => {
    expect(clock(59_600)).toBe("1:00");
    expect(clock(-5_000)).toBe("0:00");
  });
});
