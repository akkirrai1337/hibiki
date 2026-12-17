// @vitest-environment jsdom
import type { TFunction } from "i18next";
import { cleanup, fireEvent, render } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { EpisodeListPanel } from "@/features/player/EpisodeListPanel";
import { useEpisodeWindow } from "./useEpisodeWindow";

vi.mock("./mobile", () => ({ isMobile: true }));

const episodes = Array.from({ length: 500 }, (_, i) => ({
  id: String(i + 1), number: i + 1, title: "Episode " + (i + 1),
}));

beforeEach(() => {
  vi.stubGlobal("ResizeObserver", class { observe() {} disconnect() {} unobserve() {} });
  vi.spyOn(HTMLElement.prototype, "offsetHeight", "get").mockReturnValue(400);
  vi.spyOn(HTMLElement.prototype, "clientHeight", "get").mockReturnValue(400);
  vi.spyOn(HTMLElement.prototype, "offsetWidth", "get").mockReturnValue(400);
  vi.spyOn(HTMLElement.prototype, "scrollHeight", "get").mockReturnValue(25000);
  vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockReturnValue(new DOMRect(0, 0, 80, 50));
});

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

function Grid({ count, tiles }: { count: number; tiles?: boolean }) {
  const range = useEpisodeWindow(count, tiles ? "tiles" : "list");
  return <div data-scroll-restoration-id="app-main">
    <div ref={range.ref} style={{ ...range.style, gridTemplateColumns: tiles ? "80px 80px 80px 80px" : "400px", rowGap: 6 }}>
      {episodes.slice(range.start, range.end).map(ep => <button key={ep.id}>{ep.title}</button>)}
    </div>
  </div>;
}

it("expands, accounts for row gaps, switches columns and folds again", () => {
  const view = render(<Grid count={8} tiles />);
  expect(view.getAllByRole("button")).toHaveLength(8);
  const box = view.container.firstElementChild!;
  view.rerender(<Grid count={500} tiles />);
  expect(box.querySelectorAll("button").length).toBeLessThan(60);
  expect((box.firstElementChild as HTMLElement).style.paddingBottom).toBeTruthy();
  box.scrollTop = 125 * 56 - 406;
  fireEvent.scroll(box);
  expect(view.getByText("Episode 500")).toBeTruthy();
  // The grid moves up with its scroller when we remeasure after the layout switch.
  box.firstElementChild!.getBoundingClientRect = () => new DOMRect(0, -box.scrollTop, 400, 7000);
  view.rerender(<Grid count={500} />);
  expect(view.queryByText("Episode 500")).toBeNull();
  box.scrollTop = 500 * 56 - 406;
  fireEvent.scroll(box);
  expect(view.getByText("Episode 500")).toBeTruthy();
  view.rerender(<Grid count={8} />);
  expect(view.getByText("Episode 1")).toBeTruthy();
  expect((box.firstElementChild as HTMLElement).style.paddingBottom).toBe("");
});

it("centers the current episode in the outer phone panel and selects the last episode by id", () => {
  const select = vi.fn();
  const view = render(<div data-player-panel="" ref={box => {
    if (box) box.scrollTo = ((options: ScrollToOptions) => { box.scrollTop = options.top ?? 0; }) as typeof box.scrollTo;
  }}>
    <EpisodeListPanel episodes={episodes} currentEpisodeId="240" onSelect={select} title="Episodes" progress={new Map()}
      t={((key: string, options?: { number?: number }) => key === "detail.episodeFallback" ? `Episode ${options?.number}` : key) as unknown as TFunction} />
  </div>);
  const box = view.container.firstElementChild!;
  expect(box.scrollTop).toBe(239 * 50 + 25 - 200);
  fireEvent.scroll(box);
  expect(view.getByText("Episode 240")).toBeTruthy();
  expect(box.querySelectorAll("button").length).toBeLessThan(20);
  box.scrollTop = 24600;
  fireEvent.scroll(box);
  fireEvent.click(view.getByText("Episode 500"));
  expect(select).toHaveBeenCalledWith("500");
});
