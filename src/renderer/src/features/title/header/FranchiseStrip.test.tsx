// @vitest-environment jsdom
import { cleanup, fireEvent, render } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { FranchiseStrip } from "./FranchiseStrip";

vi.mock("react-i18next", () => ({ useTranslation: () => ({ t: (key: string) => key }) }));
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
