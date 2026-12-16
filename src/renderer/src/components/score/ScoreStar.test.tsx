// @vitest-environment jsdom
import { cleanup, render } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { ScoreStar } from "./ScoreStar";

vi.mock("@/lib/mobile", () => ({ isMobile: true }));
afterEach(cleanup);

it("uses the same mobile element with different masks and colors for each state", () => {
  const view = render(<ScoreStar filled={false} tone="text-green-400" />);
  const icon = view.container.querySelector("span")!;
  expect(icon.style.mask).toContain("star-outline");
  expect(icon.classList.contains("text-muted/40")).toBe(true);
  view.rerender(<ScoreStar filled tone="text-green-400" />);
  expect(icon.style.mask).toContain("star-filled");
  expect(icon.classList.contains("text-green-400")).toBe(true);
  expect(view.container.querySelector("svg")).toBeNull();
});
