// @vitest-environment jsdom
import { act, cleanup, fireEvent, render } from "@testing-library/react";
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

it("waits for decoded pixels and ignores an older title finishing later", async () => {
  setup();
  saver.enabled = false;
  const view = render(logo("old"));
  const first = view.container.querySelector("img")!;
  let finish!: () => void;
  first.decode = () => new Promise<void>(resolve => { finish = resolve; });
  fireEvent.load(first);
  expect(first.classList.contains("opacity-0")).toBe(true);
  view.rerender(logo("new"));
  const current = view.container.querySelector("img")!;
  current.decode = () => Promise.resolve();
  await act(async () => { fireEvent.load(current); });
  expect(current.classList.contains("opacity-100")).toBe(true);
  await act(async () => { finish(); });
  expect(current.classList.contains("opacity-100")).toBe(true);
});

it("shows valid artwork when WebView rejects decode without retrying the download", async () => {
  setup();
  saver.enabled = false;
  const view = render(logo("cover"));
  const image = view.container.querySelector("img")!;
  Object.defineProperty(image, "naturalWidth", { value: 480 });
  image.decode = () => Promise.reject(new Error("decode unavailable"));
  await act(async () => { fireEvent.load(image); });
  expect(image.classList.contains("opacity-100")).toBe(true);
  expect(view.container.querySelector("img")).toBe(image);
});
