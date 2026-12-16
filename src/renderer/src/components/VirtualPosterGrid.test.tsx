// @vitest-environment jsdom
import { cleanup, render, fireEvent } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { VirtualPosterGrid } from "./VirtualPosterGrid";

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

it.each(["catalog", "library", "trackers"] as const)("bounds even the first %s render and reaches the last row", layout => {
  vi.stubGlobal("matchMedia", () => ({ matches: false, addEventListener() {}, removeEventListener() {} }));
  vi.stubGlobal("ResizeObserver", class { observe() {} disconnect() {} unobserve() {} });
  vi.spyOn(HTMLElement.prototype, "offsetHeight", "get").mockReturnValue(400);
  vi.spyOn(HTMLElement.prototype, "clientHeight", "get").mockReturnValue(400);
  vi.spyOn(HTMLElement.prototype, "offsetWidth", "get").mockReturnValue(1000);
  const items = Array.from({ length: 500 }, (_, i) => i);
  const seen = new Set<number>();
  const view = render(<div data-page-scroll="/test">
    <VirtualPosterGrid items={items} layout={layout}>
      {id => { seen.add(id); return <button key={id}>{id}</button>; }}
    </VirtualPosterGrid>
  </div>);
  expect(view.getByText("0")).toBeTruthy();
  expect(seen.size).toBeLessThan(60);
  const box = view.container.firstElementChild!;
  box.scrollTop = 99 * 424;
  fireEvent.scroll(box);
  expect(view.getByText("499")).toBeTruthy();
});
