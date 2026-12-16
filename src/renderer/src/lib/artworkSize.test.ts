import { expect, it } from "vitest";
import { artworkUrl } from "./artworkSize";

it("reuses width steps, caps dense screens and leaves the final quality undecided", () => {
  const banner = (pixels: number) => artworkUrl("https://a/image", "banner", pixels, false);
  expect(banner(1010)).toBe(banner(1260));
  expect(banner(1260)).toContain("w=1280");
  expect(banner(3000)).toContain("w=1920");
  expect(banner(3000)).not.toContain("q=");
  expect(artworkUrl("logo", "logo", 850, true, "compact")).toContain("w=320");
  expect(artworkUrl("banner", "banner", 1250, true, "detailed")).toContain("q=80");
});
