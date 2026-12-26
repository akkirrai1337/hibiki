import { afterEach, describe, expect, it, vi } from "vitest";
import { findLocalSegments, findTsCut, segmentsFromCuts } from "./localSegments";

const PACKET = 188;

function packet(pid: number, start: boolean, payload: number[] = []): number[] {
  const bytes = [0x47, (start ? 0x40 : 0) | (pid >> 8), pid & 0xff, 0x10, ...payload];
  return [...bytes, ...Array.from({ length: PACKET - bytes.length }, () => 0xff)];
}

/** A video packet opening a picture at `seconds`; a key one starts with H.264 parameter sets. */
function picture(seconds: number, key: boolean): number[] {
  const ticks = Math.round(seconds * 90_000);
  const pts = [
    0x21 | (Math.floor(ticks / 2 ** 30) << 1), (ticks >> 22) & 0xff, 0x01 | ((ticks >> 14) & 0xfe), (ticks >> 7) & 0xff, 0x01 | ((ticks << 1) & 0xfe),
  ];
  return packet(0x100, true, [0, 0, 1, 0xe0, 0, 0, 0x80, 0x80, 5, ...pts, 0, 0, 0, 1, key ? 0x67 : 0x41]);
}
const tables = () => [...packet(0, true), ...packet(0x1000, true)];
const audio = () => packet(0x101, true, [0, 0, 1, 0xc0, 0, 0, 0x80, 0]);

/** One HLS segment: tables, a key picture, then `filler` more packets. */
const segment = (seconds: number, filler: number) => [...tables(), ...picture(seconds, true), ...audio(), ...Array.from({ length: filler }, () => packet(0x100, false)).flat()];

describe("findTsCut", () => {
  it("finds the tables a key picture follows, with its time", () => {
    const lead = [...packet(0x100, false), ...picture(9.9, false)];
    expect(findTsCut(Uint8Array.from([...lead, ...segment(10, 4)]), 5000)).toEqual({ offset: 5000 + lead.length, seconds: 10 });
  });

  it("passes over tables repeated in the middle of a segment", () => {
    const middle = [...tables(), ...picture(3, false)];
    expect(findTsCut(Uint8Array.from([...middle, ...segment(4, 4)]), 0)).toEqual({ offset: middle.length, seconds: 4 });
    expect(findTsCut(Uint8Array.from([...middle, ...middle]), 0)).toBeNull();
  });

  it("finds the packets when the window starts between two", () => {
    const tail = packet(0x100, false).slice(70);
    expect(findTsCut(Uint8Array.from([...tail, ...segment(7, 4)]), 0)).toEqual({ offset: tail.length, seconds: 7 });
  });

  it("reads times past 32 bits", () => {
    expect(findTsCut(Uint8Array.from(segment(60_000, 4)), 0)?.seconds).toBeCloseTo(60_000, 3);
  });
});

describe("segmentsFromCuts", () => {
  it("covers the whole file, the last piece taking what is left", () => {
    expect(segmentsFromCuts([{ offset: 0, seconds: 1.4 }, { offset: 100, seconds: 21.4 }], 150, 30)).toEqual([
      { offset: 0, length: 100, durationSeconds: 20 },
      { offset: 100, length: 50, durationSeconds: 10 },
    ]);
  });

  it("follows the clock over its wrap", () => {
    const wrap = 2 ** 33 / 90_000;
    expect(segmentsFromCuts([{ offset: 0, seconds: wrap - 5 }, { offset: 100, seconds: 15 }], 150, 30)?.[0].durationSeconds).toBeCloseTo(20, 3);
  });

  it("refuses times that go back, jump or run past the episode, and a file with nothing to split", () => {
    expect(segmentsFromCuts([{ offset: 0, seconds: 50 }, { offset: 100, seconds: 10 }], 150, 60)).toBeNull();
    expect(segmentsFromCuts([{ offset: 0, seconds: 0 }, { offset: 100, seconds: 900 }], 150, 1000)).toBeNull();
    expect(segmentsFromCuts([{ offset: 0, seconds: 0 }, { offset: 100, seconds: 40 }], 150, 30)).toBeNull();
    expect(segmentsFromCuts([{ offset: 0, seconds: 0 }], 150, 30)).toBeNull();
  });
});

describe("findLocalSegments", () => {
  afterEach(() => { vi.unstubAllGlobals(); });

  const serve = (file: Uint8Array) => vi.stubGlobal("fetch", vi.fn(async (_url: string, init: { headers: { Range: string } }) => {
    const [, from, to] = /bytes=(\d+)-(\d+)/.exec(init.headers.Range)!.map(Number);
    const end = Math.min(to, file.length - 1);
    return new Response(file.slice(from, end + 1), { status: 206, headers: { "Content-Range": `bytes ${from}-${end}/${file.length}` } });
  }));

  it("splits a file of appended segments about every 20 seconds, with no byte lost", async () => {
    // A service table in front, as ffmpeg writes it; ten 6-second segments.
    serve(Uint8Array.from([...packet(0x11, true), ...Array.from({ length: 10 }, (_, i) => segment(i * 6, 40)).flat()]));
    const segments = (await findLocalSegments("file:ep.ts", 60_000))!;
    const size = PACKET + 10 * 44 * PACKET;
    expect(segments.map((piece) => piece.durationSeconds)).toEqual([24, 18, 18]);
    expect(segments[0].offset).toBe(0);
    segments.slice(1).forEach((piece, i) => expect(piece.offset).toBe(segments[i].offset + segments[i].length));
    expect(segments.at(-1)!.offset + segments.at(-1)!.length).toBe(size);
  });

  it("gives up on a host that ignores the range, without reading the file", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => new Response("whole file", { status: 200 })));
    await expect(findLocalSegments("file:ep.ts", 60_000)).rejects.toThrow("no byte ranges");
    expect(fetch).toHaveBeenCalledTimes(1);
  });

  it("gives null for a file that isn't MPEG-TS", async () => {
    serve(new Uint8Array(4000));
    expect(await findLocalSegments("file:ep.ts", 60_000)).toBeNull();
  });
});
