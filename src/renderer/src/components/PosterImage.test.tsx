// @vitest-environment jsdom
import { act, cleanup, render } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { PosterImage } from "./PosterImage";

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

it("releases offscreen posters on unmount and never observes the loaded replacement", () => {
  const targets = new Set<Element>();
  let reveal: (target: Element) => void;
  vi.stubGlobal("IntersectionObserver", class {
    constructor(callback: (entries: Partial<IntersectionObserverEntry>[]) => void) {
      reveal = target => callback([{ target, isIntersecting: true }]);
    }
    observe(target: Element) { targets.add(target); }
    unobserve(target: Element) { targets.delete(target); }
  });
  const poster = <PosterImage lazy src="/cover.webp" alt="" />;
  const first = render(poster);
  expect(targets.size).toBe(1);
  expect(first.container.querySelector("img")!.hasAttribute("src")).toBe(false);
  first.unmount();
  expect(targets.size).toBe(0);
  const next = render(poster);
  act(() => reveal(next.container.querySelector("img")!));
  expect(next.container.querySelector("img")!.getAttribute("src")).toBe("/cover.webp");
  expect(targets.size).toBe(0);
});

it("allows callers to override asynchronous poster decoding", () => {
  const view = render(<PosterImage src="/cover.webp" alt="" />);
  expect(view.container.querySelector("img")!.getAttribute("decoding")).toBe("async");
  view.rerender(<PosterImage src="/cover.webp" alt="" decoding="sync" />);
  expect(view.container.querySelector("img")!.getAttribute("decoding")).toBe("sync");
});
