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

function setup() {
  vi.stubGlobal("ResizeObserver", class { observe() {} disconnect() {} });
  vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockReturnValue(new DOMRect(0, 0, 280, 70));
}
const logo = (id: string) => <TitleLogoImage url={"https://example.com/" + id} className="" imageClassName="" />;

it("falls back to the original when the resize proxy fails, and hides the logo once that fails too", () => {
  saver.enabled = false;
  setup();
  const view = render(logo("1"));
  const image = () => view.container.querySelector("img");
  expect(image()!.src).toMatch(/^https:\/\/wsrv.nl\//);
  fireEvent.error(image()!);
  expect(image()!.src).toBe("https://example.com/1");
  fireEvent.error(image()!);
  expect(image()).toBeNull();
  // Another title starts from the proxy again.
  view.rerender(logo("2"));
  expect(image()!.src).toMatch(/^https:\/\/wsrv.nl\//);
});

it("keeps a shown logo and starts no new download, not even the original, in saver mode", () => {
  saver.enabled = false;
  setup();
  const view = render(logo("1"));
  const image = view.container.querySelector("img")!;
  fireEvent.load(image);
  saver.enabled = true;
  view.rerender(logo("1"));
  expect(view.container.querySelector("img")).toBe(image);
  fireEvent.error(image);
  expect(view.container.querySelector("img")?.src ?? "").not.toBe("https://example.com/1");
  view.rerender(logo("2"));
  expect(view.container.querySelector("img")).toBeNull();
  saver.enabled = false;
});
