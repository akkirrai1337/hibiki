import fs from "node:fs/promises";
import http, { type IncomingMessage, type ServerResponse } from "node:http";
import type { AddressInfo } from "node:net";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { StreamServer } from "./streamServer";

const segment = Buffer.from(Uint8Array.from({ length: 300_000 }, (_, i) => (i * 31) & 0xff));
let folder: string;
let upstream: http.Server;
let requests: string[];
let refused: string[];
let answer: (request: IncomingMessage, response: ServerResponse) => void;
let server: StreamServer;
let stream: string;

const origin = (at: string) => `http://127.0.0.1:${(upstream.address() as AddressInfo).port}${at}`;
const list = (response: ServerResponse) => void response.end("#EXTM3U\n#EXTINF:6,\n1.ts\n#EXT-X-ENDLIST\n");
const whole = (response: ServerResponse) => { response.writeHead(200, { "Content-Length": segment.length }); response.end(segment); };
const refuse = (response: ServerResponse, status: number) => { response.writeHead(status); response.end("no"); };
const isList = (request: IncomingMessage) => request.url!.endsWith(".m3u8");

async function get(address: string, range?: string): Promise<{ status: number; body: Buffer }> {
  const response = await fetch(address, { headers: range ? { Range: range } : {} });
  return { status: response.status, body: Buffer.from(await response.arrayBuffer()) };
}
const listed = async () => (await get(await server.address(stream, origin("/old/list.m3u8"), true))).body.toString().split("\n").filter((line) => line.startsWith("http"));

beforeEach(async () => {
  folder = await fs.mkdtemp(path.join(os.tmpdir(), "hibiki-mpv-"));
  requests = [];
  refused = [];
  upstream = http.createServer((request, response) => {
    requests.push(`${request.url}${request.headers.range ? ` ${request.headers.range}` : ""} ${request.headers.referer}`);
    answer(request, response);
  });
  await new Promise<void>((resolve) => upstream.listen(0, "127.0.0.1", resolve));
  server = new StreamServer({
    cacheDirectory: path.join(folder, "cache"),
    fetch: (url, init) => fetch(url, init),
    headersOf: () => ({ Referer: "https://site.test/" }),
    localFile: async (url) => (url.startsWith("hibiki-download://local/") ? decodeURIComponent(url.slice(24)) : url.startsWith("hibiki-download:") ? Promise.reject(new Error("not there")) : null),
    events: { onReceived: () => {}, onStart: () => {}, onRenditions: () => {}, onRefused: (_stream, url, status) => refused.push(`${status} ${url.split("/").pop()}`) },
    retryDelaysMs: [10, 10, 10],
  });
  await server.listen();
  stream = server.open("session", 0);
});

afterEach(async () => {
  server.shutdown();
  upstream.closeAllConnections();
  await new Promise((resolve) => upstream.close(resolve));
  await fs.rm(folder, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 });
});

it("brings a segment with the stream's headers, and from disk the second time", async () => {
  answer = (request, response) => (isList(request) ? list(response) : whole(response));
  const [address] = await listed();
  expect((await get(address, "bytes=0-")).body.equals(segment)).toBe(true);
  await vi.waitFor(async () => expect(await server.cacheSize()).toBe(segment.length));
  expect((await get(address, "bytes=0-")).body.equals(segment)).toBe(true);
  expect(requests).toEqual(["/old/list.m3u8 https://site.test/", "/old/1.ts https://site.test/"]);
});

it.each([true, false])("goes on with a download cut in the middle (server knows ranges: %s)", async (ranges) => {
  let cut = false;
  answer = (request, response) => {
    if (isList(request)) return list(response);
    if (!cut) {
      cut = true;
      response.writeHead(200, { "Content-Length": segment.length });
      response.write(segment.subarray(0, 100_000), () => setTimeout(() => response.destroy(), 30));
      return;
    }
    if (!ranges) return whole(response);
    const from = Number(/bytes=(\d+)/.exec(request.headers.range!)![1]);
    response.writeHead(206, { "Content-Length": segment.length - from, "Content-Range": `bytes ${from}-${segment.length - 1}/${segment.length}` });
    response.end(segment.subarray(from));
  };
  expect((await get((await listed())[0])).body.equals(segment)).toBe(true);
  expect(requests.at(-1)).toContain("bytes=");
});

it("asks again a server that fails for a moment", async () => {
  let tries = 0;
  answer = (request, response) => (isList(request) ? list(response) : ++tries < 3 ? refuse(response, 500) : whole(response));
  expect((await get((await listed())[0])).body.equals(segment)).toBe(true);
  expect(refused).toEqual([]);
});

it("waits with an expired link for a fresh one and goes on under it", async () => {
  answer = (request, response) => (isList(request) ? list(response) : request.url!.startsWith("/new/") ? whole(response) : refuse(response, 403));
  const waiting = get((await listed())[0]);
  await vi.waitFor(() => expect(refused).toEqual(["403 1.ts"]));
  server.renew(stream, origin("/old/list.m3u8"), origin("/new/list.m3u8"));
  expect((await waiting).body.equals(segment)).toBe(true);
});

it("lets a waiting request go when the stream is closed", async () => {
  answer = (_request, response) => refuse(response, 403);
  const waiting = get(await server.address(stream, origin("/old/list.m3u8"), true));
  await vi.waitFor(() => expect(refused).toHaveLength(1));
  server.close(stream);
  expect((await waiting).status).toBe(502);
});

it("reads a downloaded file in ranges, and nothing without the secret", async () => {
  const file = path.join(folder, "episode.ts");
  await fs.writeFile(file, segment);
  const page = `hibiki-download://local/${encodeURIComponent(file)}`;
  const address = await server.address(stream, page, false);
  const part = await get(address, "bytes=1000-1999");
  expect(part.status).toBe(206);
  expect(part.body.equals(segment.subarray(1000, 2000))).toBe(true);
  // One file behind a playlist is handed over as the file.
  const inline = `data:application/vnd.apple.mpegurl;base64,${Buffer.from(`#EXTM3U\n#EXTINF:6,\n${page}\n#EXT-X-ENDLIST\n`).toString("base64")}`;
  expect((await get(await server.address(stream, inline, true))).body.equals(segment)).toBe(true);
  expect((await get(await server.address(stream, "hibiki-download://elsewhere/x", false))).status).toBe(404);
  expect((await get(address.replace(/(:\d+\/)[^/]+/, "$1guess"))).status).toBe(404);
});

it("loads the segments of a seek at once, and mpv's requests join them", async () => {
  const held: ServerResponse[] = [];
  answer = (request, response) => {
    if (isList(request)) return void response.end(`#EXTM3U\n${Array.from({ length: 20 }, (_, i) => `#EXTINF:6.0,\n${i}.ts\n`).join("")}#EXT-X-ENDLIST\n`);
    held.push(response);
    // The place's own and the one before it are only answered once both were asked for.
    if (held.length === 2) held.forEach(whole);
    if (held.length > 2) whole(response);
  };
  const addresses = await listed();
  // From 51 s to 61 s: segments 8, 9 and 10.
  // Nothing in these tells of keyframes: from a segment early.
  expect(await server.prepare(stream, 60)).toBe(9);
  for (const index of [8, 9, 10]) expect((await get(addresses[index])).body.equals(segment)).toBe(true);
  // The one after may be on its way as well: that depends on how fast these came.
  expect(fetched().filter((url) => url !== "/old/11.ts")).toEqual(["/old/10.ts", "/old/8.ts", "/old/9.ts"]);
});

it("needs no request for what was prepared ahead", async () => {
  answer = (request, response) => (isList(request) ? list(response) : whole(response));
  expect(await server.preload("session", [origin("/old/1.ts")])).toBe(segment.length);
  expect((await get((await listed())[0])).body.equals(segment)).toBe(true);
  expect(requests.filter((line) => line.startsWith("/old/1.ts"))).toHaveLength(1);
});

/** An MPEG-TS segment of pictures 0.5 s apart, `keys` of them keyframes. */
function pictures(count: number, keys: number[]): Buffer {
  return Buffer.concat(Array.from({ length: count }, (_, index) => {
    const pts = (100 + index * 0.5) * 90_000;
    const packet = Buffer.alloc(188, 0xff);
    packet.set([0x47, 0x41, 0x00, 0x10, 0, 0, 1, 0xe0, 0, 0, 0x80, 0x80, 5,
      0x21 | (Math.floor(pts / 2 ** 30) << 1), (pts >> 22) & 0xff, ((pts >> 14) & 0xfe) | 1, (pts >> 7) & 0xff, ((pts << 1) & 0xfe) | 1,
      0, 0, 0, 1, 0x09, 0xf0, 0, 0, 1, keys.includes(index) ? 0x65 : 0x41]);
    return packet;
  }));
}
const fetched = () => requests.map((line) => line.split(" ")[0]).filter((url) => url.endsWith(".ts")).sort();

it("sets out from the segment itself when a keyframe stands before the place, else from the one before", async () => {
  answer = (request, response) => {
    if (isList(request)) return void response.end(`#EXTM3U\n${Array.from({ length: 20 }, (_, i) => `#EXTINF:6,\n${i}.ts\n`).join("")}#EXT-X-ENDLIST\n`);
    const body = pictures(12, [4]);
    response.writeHead(200, { "Content-Length": body.length });
    response.end(body);
  };
  const addresses = await listed();
  // 60-66 s has its keyframe at 62.
  expect(await server.prepare(stream, 64)).toBeCloseTo(3.5);
  expect(await server.prepare(stream, 61)).toBeCloseTo(6.5);
  expect((await get(addresses[10])).body.equals(pictures(12, [4]))).toBe(true);
  expect(fetched().filter((url) => url === "/old/10.ts")).toHaveLength(1);
});

it("gives a prepared segment on while it still arrives, and goes on with it when it breaks off", async () => {
  let rest = () => {};
  answer = (request, response) => {
    if (isList(request)) return list(response);
    if (request.headers.range) {
      const from = Number(/=(\d+)-/.exec(request.headers.range)![1]);
      response.writeHead(206, { "Content-Length": segment.length - from, "Content-Range": `bytes ${from}-${segment.length - 1}/${segment.length}` });
      return void response.end(segment.subarray(from));
    }
    response.writeHead(200, { "Content-Length": segment.length });
    response.write(segment.subarray(0, 100_000));
    rest = () => response.destroy();
  };
  const [address] = await listed();
  await server.prepare(stream, 1);
  const response = await fetch(address);
  const reader = response.body!.getReader();
  const parts = [(await reader.read()).value!];
  rest();
  for (let part = await reader.read(); !part.done; part = await reader.read()) parts.push(part.value);
  expect(Buffer.concat(parts).equals(segment)).toBe(true);
});

it("breaks off the old place's download at a seek on a slow line, and goes on with it afterwards", async () => {
  let closed = 0;
  answer = async (request, response) => {
    if (isList(request)) return void response.end(`#EXTM3U\n${Array.from({ length: 20 }, (_, i) => `#EXTINF:6,\n${i}.ts\n`).join("")}#EXT-X-ENDLIST\n`);
    const from = Number(/=(\d+)-/.exec(request.headers.range ?? "")?.[1] ?? 0);
    response.writeHead(from ? 206 : 200, { "Content-Length": segment.length - from, ...(from ? { "Content-Range": `bytes ${from}-${segment.length - 1}/${segment.length}` } : {}) });
    if (from) return void response.end(segment.subarray(from));
    response.write(segment.subarray(0, 100_000));
    if (request.url!.endsWith("/1.ts")) return void response.on("close", () => closed++);
    await new Promise((resolve) => setTimeout(resolve, 1_100));
    response.end(segment.subarray(100_000));
  };
  const addresses = await listed();
  // The first one tells how slow the line is.
  await server.prepare(stream, 100);
  await get(addresses[16]);
  const response = await fetch(addresses[1]);
  const reader = response.body!.getReader();
  const parts = [(await reader.read()).value!];
  await server.prepare(stream, 60);
  for (let part = await reader.read(); !part.done; part = await reader.read()) parts.push(part.value);
  expect(closed).toBe(1);
  expect(Buffer.concat(parts).equals(segment)).toBe(true);
});
