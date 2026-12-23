import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, expect, it } from "vitest";
import { expandFragments } from "./fragments";

const box = (type: string, ...parts: Buffer[]) => {
  const head = Buffer.alloc(8);
  head.writeUInt32BE(8 + parts.reduce((sum, part) => sum + part.length, 0));
  head.write(type, 4, "latin1");
  return Buffer.concat([head, ...parts]);
};
const ints = (...values: number[]) => {
  const out = Buffer.alloc(values.length * 4);
  values.forEach((value, index) => out.writeUInt32BE(value, index * 4));
  return out;
};
const init = Buffer.concat([box("ftyp", ints(0)), box("moov", box("trak", box("tkhd", ints(0, 0, 0, 1)), box("mdia", box("mdhd", ints(0, 0, 0, 1000)))))]);
const fragment = (ms: number, bytes: number) =>
  Buffer.concat([box("styp", ints(0)), box("moof", box("mfhd", ints(0, 1)), box("traf", box("tfhd", ints(0, 1)), box("tfdt", ints(0, ms)))), box("mdat", Buffer.alloc(bytes))]);
const list = '#EXTM3U\n#EXT-X-VERSION:6\n#EXT-X-MAP:URI="init"\n#EXTINF:12,\nmedia\n#EXT-X-ENDLIST\n';

let folder: string;
beforeEach(async () => { folder = await fs.mkdtemp(path.join(os.tmpdir(), "hibiki-fragments-")); });
afterEach(() => fs.rm(folder, { recursive: true, force: true }));

async function expand(media: Buffer, text = list): Promise<string | null> {
  await fs.writeFile(path.join(folder, "init"), init);
  await fs.writeFile(path.join(folder, "media"), media);
  return expandFragments(text, async (url) => path.join(folder, url));
}

it("lists the fragments as pieces of the file, short ones together", async () => {
  const parts = [fragment(0, 100), fragment(2000, 50), fragment(5000, 70), fragment(10_000, 30)];
  const lines = (await expand(Buffer.concat(parts)))!.split("\n");
  const [a, b, c, d] = parts.map((part) => part.length);
  expect(lines.filter((line) => line.startsWith("#EXTINF:"))).toEqual(["#EXTINF:5.00000,", "#EXTINF:5.00000,", "#EXTINF:2.00000,"]);
  expect(lines.filter((line) => line.startsWith("#EXT-X-BYTERANGE:"))).toEqual([`#EXT-X-BYTERANGE:${a + b}@0`, `#EXT-X-BYTERANGE:${c}@${a + b}`, `#EXT-X-BYTERANGE:${d}@${a + b + c}`]);
});

it("leaves alone what it does not understand", async () => {
  expect(await expand(Buffer.alloc(500, 7))).toBeNull();
  expect(await expand(Buffer.concat([fragment(5000, 10), fragment(0, 10)]))).toBeNull();
  expect(await expand(Buffer.concat([fragment(0, 10), fragment(5000, 10)]), list.replace(/#EXT-X-MAP.*\n/, ""))).toBeNull();
});
