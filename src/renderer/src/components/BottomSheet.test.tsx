// @vitest-environment jsdom
import { act, cleanup, render } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { BottomSheet } from "./BottomSheet";

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

it("keeps prewarmed controls inert and reuses their nodes on reopening", () => {
  let idle!: () => void;
  vi.stubGlobal("requestIdleCallback", (fn: () => void) => { idle = fn; return 1; });
  vi.stubGlobal("cancelIdleCallback", vi.fn());
  const sheet = (open: boolean) => <BottomSheet prewarm open={open} onClose={vi.fn()}><button>Pick</button></BottomSheet>;
  const view = render(sheet(false));
  act(() => idle());
  const item = view.getByText("Pick");
  expect(item.closest("[inert]")).toBeTruthy();
  view.rerender(sheet(true));
  expect(item.closest("[inert]")).toBeNull();
  view.rerender(sheet(false));
  expect(item.closest("[inert]")).toBeTruthy();
  view.rerender(sheet(true));
  expect(view.getByRole("button")).toBe(item);
});

it("prepares only the shell until a data-bound sheet opens", () => {
  let idle!: () => void;
  vi.stubGlobal("requestIdleCallback", (fn: () => void) => { idle = fn; return 1; });
  vi.stubGlobal("cancelIdleCallback", vi.fn());
  const Editor = vi.fn(() => <span>Editor</span>);
  const sheet = (open: boolean) => <BottomSheet prewarm="shell" open={open} onClose={vi.fn()}><Editor /></BottomSheet>;
  const view = render(sheet(false));
  act(() => idle());
  expect(document.querySelector("[role=dialog]")).toBeTruthy();
  expect(Editor).not.toHaveBeenCalled();
  view.rerender(sheet(true));
  expect(view.getByText("Editor")).toBeTruthy();
});
