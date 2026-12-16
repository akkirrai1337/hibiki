// @vitest-environment jsdom
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { warmUpBackdropBlur } from "./blurWarmup";

beforeEach(() => {
  vi.stubGlobal("requestAnimationFrame", (callback: FrameRequestCallback) => setTimeout(() => callback(performance.now()), 0));
  vi.spyOn(performance, "now").mockReturnValue(10_000);
});
afterEach(() => { vi.unstubAllGlobals(); vi.restoreAllMocks(); });

it("draws a one-pixel strip of each blur strength without a background, then removes them", async () => {
  const warming = warmUpBackdropBlur();
  await Promise.resolve();
  const strips = [...document.body.children] as HTMLElement[];
  expect(strips.map((strip) => strip.className)).toEqual(["backdrop-blur-md", "backdrop-blur-xl"]);
  for (const strip of strips) {
    expect(strip.style.height).toBe("1px");
    expect(strip.style.pointerEvents).toBe("none");
    expect(strip.style.background).toBe("");
    expect(strip.getAttribute("aria-hidden")).toBe("true");
  }
  await warming;
  expect(document.body.children).toHaveLength(0);
});
