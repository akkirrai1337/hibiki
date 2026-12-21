import { expect, it } from "vitest";
import { needsNetwork } from "./playerPriority";

it("asks when little is left, and lets go only once there is plenty", () => {
  expect(needsNetwork(false, 8, 40)).toBe(false);
  expect(needsNetwork(false, 4, 40)).toBe(true);
  expect(needsNetwork(true, 8, 40)).toBe(true);
  expect(needsNetwork(true, 16, 40)).toBe(false);
  // A short read-ahead never holds fifteen seconds.
  expect(needsNetwork(true, 8, 10)).toBe(false);
});
