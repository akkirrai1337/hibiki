// @vitest-environment jsdom
import { act, cleanup, render } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { TitleStrip } from "./TitleStrip";

vi.mock("@/lib/mobile", () => ({ isMobile: true }));
vi.mock("react-i18next", () => ({ useTranslation: () => ({ t: (key: string) => key }) }));
vi.mock("@tanstack/react-router", () => ({
  Link: ({ params, children, "aria-label": label }: { params: { animeId: string }; children: React.ReactNode; "aria-label": string }) =>
    <a href={params.animeId} aria-label={label}>{children}</a>,
}));

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

it("reserves every link but mounts artwork only for approaching cards", () => {
  const targets = new Set<Element>();
  let reveal: (target: Element) => void;
  vi.stubGlobal("ResizeObserver", class { observe() {} disconnect() {} });
  vi.stubGlobal("IntersectionObserver", class {
    constructor(callback: (entries: Partial<IntersectionObserverEntry>[]) => void) {
      reveal = target => callback([{ target, isIntersecting: true, boundingClientRect: new DOMRect(0, 0, 120, 180) }]);
    }
    observe(target: Element) { targets.add(target); }
    unobserve(target: Element) { targets.delete(target); }
  });
  const items = Array.from({ length: 20 }, (_, i) => ({ id: String(i), title: "Title " + i, posterUrl: "/" + i + ".webp" }));
  const view = render(<TitleStrip sourceId="test" items={items} heading="Related" />);
  expect(view.container.querySelectorAll("a")).toHaveLength(20);
  expect(view.container.querySelectorAll("img")).toHaveLength(0);
  const last = view.getByRole("link", { name: "Title 19" });
  expect(last.getAttribute("href")).toBe("19");
  act(() => reveal(last.firstElementChild!));
  expect(view.container.querySelectorAll("img")).toHaveLength(1);
  expect(last.querySelector("img")?.getAttribute("src")).toBe("/19.webp");
  view.unmount();
  expect(targets.size).toBe(0);
});
