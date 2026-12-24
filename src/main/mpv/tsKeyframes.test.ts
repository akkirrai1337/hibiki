// @vitest-environment node
import { expect, it } from "vitest";
import { FirstKeyframe } from "./tsKeyframes";

/** One picture in two packets, its first slice in the second one. */
function picture(seconds: number, slice: number[], delimiter = [0x09, 0xf0]): Buffer {
  const pts = Math.round(seconds * 90_000);
  const time = [0x21 | (Math.floor(pts / 2 ** 30) << 1), (pts >> 22) & 0xff, ((pts >> 14) & 0xfe) | 1, (pts >> 7) & 0xff, ((pts << 1) & 0xfe) | 1];
  const first = Buffer.alloc(188, 0xff);
  first.set([0x47, 0x41, 0x00, 0x10, 0, 0, 1, 0xe0, 0, 0, 0x80, 0x80, 5, ...time, 0, 0, 0, 1, ...delimiter]);
  const second = Buffer.alloc(188, 0xff);
  second.set([0x47, 0x01, 0x00, 0x11, 0, 0, 1, ...slice]);
  return Buffer.concat([first, second]);
}
/** In pieces that keep to no packet's length. */
function read(data: Buffer): number | null | undefined {
  const scanner = new FirstKeyframe();
  for (let at = 0; at < data.length; at += 100) {
    const found = scanner.push(data.subarray(at, at + 100));
    if (found !== undefined) return found;
  }
  return undefined;
}

it("finds the first H.264 keyframe, also past 2^30 ticks", () => {
  expect(read(Buffer.concat([picture(900, [0x41]), picture(901.5, [0x65])]))).toBeCloseTo(1.5);
  expect(read(Buffer.concat([picture(20_000, [0x41]), picture(20_002, [0x65])]))).toBeCloseTo(2);
});

it("finds an HEVC one", () => {
  expect(read(Buffer.concat([picture(1, [0x02, 1], [0x46, 1]), picture(3, [0x26, 1], [0x46, 1])]))).toBeCloseTo(2);
});

it("has nothing to say of a segment without one, and gives up on what is no MPEG-TS", () => {
  expect(read(picture(1, [0x41]))).toBeUndefined();
  expect(read(Buffer.alloc(400, 1))).toBeNull();
});
