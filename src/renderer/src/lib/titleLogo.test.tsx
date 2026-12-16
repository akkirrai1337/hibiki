// @vitest-environment jsdom
import { cleanup, fireEvent, render } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { TitleLogoImage } from "@/features/title/header/TitleLogoImage";

const saver = vi.hoisted(() => ({ enabled: false }));
vi.mock("./connectionQuality", () => ({
  isDataSaverActive: () => saver.enabled, isCellular: () => false, subscribeConnection: () => () => {},
}));

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

it("does not request an original on proxy failure or start a new image in saver mode", () => {
  vi.stubGlobal("ResizeObserver", class { observe() {} disconnect() {} });
  vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockReturnValue(new DOMRect(0, 0, 280, 70));
  const logo = (id: string) => <TitleLogoImage url={"https://example.com/" + id} className="" imageClassName="" />;
  const view = render(logo("1"));
  const image = view.container.querySelector("img")!;
  fireEvent.error(image);
  expect(image.src).toMatch(/^https:\/\/wsrv.nl\//);
  fireEvent.load(image);
  saver.enabled = true;
  view.rerender(logo("1"));
  expect(view.container.querySelector("img")).toBe(image);
  view.rerender(logo("2"));
  expect(view.container.querySelector("img")).toBeNull();
});
