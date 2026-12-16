import { expect, it } from "vitest";
import { imageCachePolicy } from "./imageCache";

it("supplies a lifetime only for public images without their own policy", () => {
  const url = "https://cdn.myanimelist.net/images/a.jpg";
  const image = { "Content-Type": ["image/jpeg"] };
  expect(imageCachePolicy(url, image)).toContain("604800");
  expect(imageCachePolicy("https://private.example/a", image)).toBeUndefined();
  expect(imageCachePolicy(url, {})).toBeUndefined();
  for (const name of ["cache-control", "Pragma", "Expires", "Vary", "Set-Cookie"]) {
    expect(imageCachePolicy(url, { ...image, [name]: ["no-store"] })).toBeUndefined();
  }
});
