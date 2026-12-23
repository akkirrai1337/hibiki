import { describe, expect, it } from "vitest";
import { fitWindowState, parseSavedWindow } from "./windowState";

const DISPLAY = { x: 0, y: 0, width: 1920, height: 1040 };

describe("parseSavedWindow", () => {
  it("keeps a complete saved window", () => {
    expect(parseSavedWindow('{"enabled":false,"bounds":{"x":100,"y":50,"width":1400,"height":900,"maximized":true}}'))
      .toEqual({ enabled: false, bounds: { x: 100, y: 50, width: 1400, height: 900, maximized: true } });
  });

  it("reads a file from before the switch existed as bounds with remembering on", () => {
    expect(parseSavedWindow('{"x":10,"y":20,"width":1200,"height":800}'))
      .toEqual({ enabled: true, bounds: { x: 10, y: 20, width: 1200, height: 800 } });
  });

  it("drops garbage, a half-written file and nonsense numbers", () => {
    expect(parseSavedWindow("not json")).toEqual({ enabled: true, bounds: null });
    expect(parseSavedWindow('{"x":10}')).toEqual({ enabled: true, bounds: null });
    expect(parseSavedWindow('{"width":"wide","height":900}')).toEqual({ enabled: true, bounds: null });
    expect(parseSavedWindow('{"enabled":true,"bounds":{"width":1200,"height":800,"x":null,"y":null}}'))
      .toEqual({ enabled: true, bounds: { width: 1200, height: 800 } });
  });
});

describe("fitWindowState", () => {
  it("defaults to 1280x800 when nothing was saved", () => {
    expect(fitWindowState(null, [DISPLAY])).toEqual({ width: 1280, height: 800 });
  });

  it("keeps a position that is still on a display", () => {
    expect(fitWindowState({ x: 200, y: 100, width: 1200, height: 800 }, [DISPLAY]))
      .toEqual({ x: 200, y: 100, width: 1200, height: 800 });
  });

  it("drops a position from a monitor that is gone", () => {
    expect(fitWindowState({ x: 3000, y: 100, width: 1200, height: 800 }, [DISPLAY]))
      .toEqual({ width: 1200, height: 800 });
  });

  it("clamps the size to the screen and to the minimum", () => {
    expect(fitWindowState({ width: 5000, height: 5000 }, [DISPLAY])).toEqual({ width: 1920, height: 1040 });
    expect(fitWindowState({ width: 100, height: 100 }, [DISPLAY])).toEqual({ width: 960, height: 600 });
  });

  it("keeps the maximized flag", () => {
    expect(fitWindowState({ width: 1200, height: 800, maximized: true }, [DISPLAY]).maximized).toBe(true);
  });
});
