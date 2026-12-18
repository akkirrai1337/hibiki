// @vitest-environment jsdom
import { cleanup, fireEvent, render } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { FranchiseStrip } from "./FranchiseStrip";

vi.mock("react-i18next", () => ({ useTranslation: () => ({ t: (key: string, options?: { defaultValue?: string }) => options?.defaultValue ?? key }) }));
vi.mock("@tanstack/react-router", () => ({ Link: ({ children }: { children: React.ReactNode }) => <a>{children}</a> }));

const scrollBy = vi.fn();
let width = 1000;
beforeEach(() => {
  width = 1000;
  scrollBy.mockReset();
  vi.stubGlobal("ResizeObserver", class { observe() {} disconnect() {} });
  vi.stubGlobal("matchMedia", () => ({ matches: false }));
  Element.prototype.scrollBy = scrollBy as typeof Element.prototype.scrollBy;
  vi.spyOn(Element.prototype, "clientWidth", "get").mockReturnValue(500);
  vi.spyOn(Element.prototype, "scrollWidth", "get").mockImplementation(() => width);
});
afterEach(() => { cleanup(); vi.restoreAllMocks(); vi.unstubAllGlobals(); });

const strip = () => render(<FranchiseStrip related={[{ id: "1", title: "One" }, { id: "2", title: "Two" }]} sourceId="s" animeId="1" />);

it("scrolls towards the side that has more", () => {
  const view = strip();
  const scroller = view.container.querySelector<HTMLElement>(".overflow-x-auto")!;
  scroller.scrollLeft = 0;
  fireEvent.scroll(scroller);
  expect(view.queryByRole("button", { name: "common.scrollLeft" })).toBeNull();
  fireEvent.click(view.getByRole("button", { name: "common.scrollRight" }));
  expect(scrollBy).toHaveBeenCalledWith({ left: 400, behavior: "smooth" });
  scroller.scrollLeft = 500;
  fireEvent.scroll(scroller);
  expect(view.queryByRole("button", { name: "common.scrollRight" })).toBeNull();
  expect(view.getByRole("button", { name: "common.scrollLeft" })).toBeTruthy();
});

it("has no arrows when everything fits", () => {
  width = 500;
  expect(strip().queryAllByRole("button")).toEqual([]);
});

it("puts the years over the titles and marks the open one", () => {
  const view = render(<FranchiseStrip sourceId="s" animeId="2" related={[
    { id: "3", title: "Show 2", year: 0, type: "tv", status: "announcement" },
    { id: "2", title: "Show", year: 2020, type: "short-movie" },
    { id: "1", title: "Show: Origin", year: 2016, type: "movie" },
  ]} />);
  expect(view.getAllByRole("heading").map((heading) => heading.textContent)).toEqual(["2016", "2020", "detail.status.announced"]);
  expect(view.container.querySelector("[aria-current]")?.textContent).toBe("ShowShortfilm · detail.relatedHere");
  expect(view.getByText("Origin").closest("a")).toBeTruthy();
});

it("draws no timeline when no year is known", () => {
  expect(strip().queryAllByRole("heading")).toEqual([]);
});
