// @vitest-environment jsdom
import { cleanup, render } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { LibrarySegments } from "./MobilePageHeader";

const route = vi.hoisted(() => ({ path: "/library" }));
vi.mock("@tanstack/react-router", () => ({
  useRouterState: () => route.path,
  Link: ({ children }: { children: React.ReactNode }) => <span>{children}</span>,
}));
vi.mock("react-i18next", () => ({ useTranslation: () => ({ t: (key: string) => key }) }));
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

it("skips the highlight outside the viewport and moves from the last selection when visible", () => {
  const cancel = vi.fn();
  const animate = vi.fn(() => ({ cancel }));
  vi.stubGlobal("matchMedia", () => ({ matches: false }));
  const rect = vi.spyOn(HTMLElement.prototype, "getBoundingClientRect");
  const view = render(<LibrarySegments active="/library" />);
  const pill = view.container.querySelector("[aria-hidden=true]")!;
  Object.assign(pill, { animate });
  rect.mockReturnValue(new DOMRect(0, -7500, 90, 32));
  route.path = "/trackers";
  view.rerender(<LibrarySegments active="/trackers" />);
  expect(animate).not.toHaveBeenCalled();
  rect.mockReturnValue(new DOMRect(0, 40, 90, 32));
  route.path = "/downloads";
  view.rerender(<LibrarySegments active="/downloads" />);
  expect(animate).toHaveBeenCalledWith([{ marginLeft: "90px" }, { marginLeft: "0px" }], expect.anything());
  route.path = "/history";
  view.rerender(<LibrarySegments active="/history" />);
  expect(cancel).toHaveBeenCalledOnce();
  expect(animate).toHaveBeenLastCalledWith([{ transform: "translateX(100%)" }, { transform: "translateX(0%)" }], expect.anything());
  view.unmount();
  expect(cancel).toHaveBeenCalledTimes(2);
});
