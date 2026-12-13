import { describe, expect, it } from "vitest";
import { tintOf } from "./posterTint";

const pixels = (...rgba: number[][]) => rgba.flat();

describe("tintOf", () => {
  it("leans on the vivid pixels over the grey ones", () => {
    const [r, g, b] = tintOf(pixels([128, 128, 128, 255], [128, 128, 128, 255], [128, 128, 128, 255], [220, 30, 30, 255]))!;
    expect(r).toBeGreaterThan(g + 60);
    expect(r).toBeGreaterThan(b + 60);
  });

  it("skips transparent pixels and gives null for a picture with none left", () => {
    expect(tintOf(pixels([255, 0, 0, 0]))).toBeNull();
    expect(tintOf(pixels([10, 200, 10, 255], [255, 0, 0, 0]))).toEqual([10, 200, 10]);
  });
});
