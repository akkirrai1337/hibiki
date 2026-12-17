// @vitest-environment jsdom
import { cleanup, renderHook } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { idleQueue } from "./idleQueue";

afterEach(() => {
  cleanup();
  document.body.replaceChildren();
  document.documentElement.classList.remove("mobile");
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

it("waits for the first tab's content and cancels its animation on navigation", async () => {
  document.documentElement.classList.add("mobile");
  const { usePageTransition } = await import("./mobile");
  vi.useFakeTimers();
  vi.stubGlobal("CSS", { escape: (s: string) => s });
  vi.stubGlobal("matchMedia", () => ({ matches: false }));
  const box = document.createElement("div");
  box.dataset.pageScroll = "/catalog";
  box.innerHTML = "<div data-page-loading></div>";
  document.body.append(box);
  const cancel = vi.fn();
  const animate = vi.fn(() => ({ cancel }));
  Object.assign(box, { animate });
  const hook = renderHook((path: string) => usePageTransition(path), { initialProps: "/" });
  hook.rerender("/catalog");
  vi.advanceTimersByTime(100);
  expect(animate).not.toHaveBeenCalled();
  box.replaceChildren();
  await Promise.resolve();
  vi.advanceTimersByTime(100);
  expect(animate).toHaveBeenCalledTimes(1);
  hook.rerender("/watch/a");
  expect(cancel).toHaveBeenCalledOnce();
  expect(box.style.transform).toBe("");
});

it("does not start another preload while busy or after unmount", async () => {
  vi.useFakeTimers();
  vi.stubGlobal("requestIdleCallback", undefined);
  let resolve!: () => void;
  const first = vi.fn(() => new Promise<void>(done => { resolve = done; }));
  const next = vi.fn();
  const stop = idleQueue([first, next]);
  await vi.advanceTimersByTimeAsync(500);
  expect(first).toHaveBeenCalledOnce();
  expect(next).not.toHaveBeenCalled();
  stop();
  resolve();
  await vi.advanceTimersByTimeAsync(500);
  expect(next).not.toHaveBeenCalled();
});

it("bounds the idle wait per chunk even when the splash prevents idle frames", async () => {
  const callbacks: (() => Promise<void>)[] = [];
  vi.stubGlobal("requestIdleCallback", (run: () => Promise<void>, options: IdleRequestOptions) => {
    expect(options.timeout).toBeLessThanOrEqual(150);
    return callbacks.push(run);
  });
  const retryable = vi.fn().mockRejectedValue(new Error("offline"));
  const next = vi.fn().mockResolvedValue(undefined);
  idleQueue([retryable, next]);
  expect(callbacks).toHaveLength(1);
  await callbacks[0]();
  expect(next).not.toHaveBeenCalled();
  await callbacks[1]();
  expect(next).toHaveBeenCalledOnce();
});
