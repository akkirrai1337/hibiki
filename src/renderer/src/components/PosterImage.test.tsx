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
      reveal = target => callback([{ target, isIntersecting: true, boundingClientRect: new DOMRect(0, 0, 120, 180) }]);
    }
    observe(target: Element) { targets.add(target); }
    unobserve(target: Element) { targets.delete(target); }
  });
  const poster = <PosterImage lazy src="/cover.webp" srcSet="/small.webp 250w, /cover.webp 570w" alt="" />;
  const first = render(poster);
  expect(targets.size).toBe(1);
  expect(first.container.querySelector("img")!.hasAttribute("src")).toBe(false);
  first.unmount();
  expect(targets.size).toBe(0);
  const next = render(poster);
  act(() => reveal(next.container.querySelector("img")!));
  expect(next.container.querySelector("img")!.getAttribute("src")).toBe("/cover.webp");
  expect(next.container.querySelector("img")!.getAttribute("sizes")).toBe("120px");
  expect(targets.size).toBe(0);
});

it("allows callers to override asynchronous poster decoding", () => {
  const view = render(<PosterImage src="/cover.webp" alt="" />);
  expect(view.container.querySelector("img")!.getAttribute("decoding")).toBe("async");
  view.rerender(<PosterImage src="/cover.webp" alt="" decoding="sync" />);
  expect(view.container.querySelector("img")!.getAttribute("decoding")).toBe("sync");
});

it("starts an above-the-fold responsive poster immediately with the caller's sizes", () => {
  const view = render(<PosterImage src="/cover.webp" srcSet="/cover.webp 570w" sizes="100vw" fetchPriority="high" alt="" />);
  const poster = view.container.querySelector("img")!;
  expect(poster.getAttribute("sizes")).toBe("100vw");
  expect(poster.getAttribute("srcset")).toBe("/cover.webp 570w");
  expect(poster.getAttribute("loading")).toBeNull();
  expect(poster.getAttribute("fetchpriority")).toBe("high");
});
