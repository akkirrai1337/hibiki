// @vitest-environment jsdom
import { cleanup, render, fireEvent } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { VirtualPosterGrid } from "./VirtualPosterGrid";
import { POSTER_SIZE_DEFAULT, posterColumnsForSize } from "@/stores/uiStore";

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
  const renderCard = vi.fn((id: number) => { seen.add(id); return <button key={id}>{id}</button>; });
  const view = render(<div data-page-scroll="/test">
    <VirtualPosterGrid items={items} layout={layout}>
      {renderCard}
    </VirtualPosterGrid>
  </div>);
  expect(view.getByText("0")).toBeTruthy();
  expect(seen.size).toBeLessThan(60);
  const box = view.container.firstElementChild!;
  renderCard.mockClear();
  box.scrollTop = 424;
  fireEvent.scroll(box);
  expect(view.getByText("0")).toBeTruthy();
  expect(renderCard.mock.calls.map(([id]) => id)).not.toContain(0);
  expect(renderCard.mock.calls.length).toBeGreaterThan(0);
  // Only the one newly exposed row is built - the column count is the shared poster size.
  expect(renderCard.mock.calls.length).toBeLessThanOrEqual(posterColumnsForSize(POSTER_SIZE_DEFAULT));
  box.scrollTop = 99 * 424;
  fireEvent.scroll(box);
  expect(view.getByText("499")).toBeTruthy();
});
