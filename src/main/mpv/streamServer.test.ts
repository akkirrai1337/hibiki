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
const list = (response: ServerResponse) => response.end("#EXTM3U\n#EXTINF:6,\n1.ts\n#EXT-X-ENDLIST\n");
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
    events: { onReceived: () => {}, onRefused: (_stream, url, status) => refused.push(`${status} ${url.split("/").pop()}`) },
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
    if (isList(request)) return response.end(`#EXTM3U\n${Array.from({ length: 20 }, (_, i) => `#EXTINF:6.0,\n${i}.ts\n`).join("")}#EXT-X-ENDLIST\n`);
    held.push(response);
    // Each is only answered once all three were asked for.
    if (held.length === 3) held.forEach(whole);
  };
  const addresses = await listed();
  // From 51 s to 61 s: segments 8, 9 and 10.
  server.prepare(stream, 60);
  for (const index of [8, 9, 10]) expect((await get(addresses[index])).body.equals(segment)).toBe(true);
  expect(requests.map((line) => line.split(" ")[0]).filter((url) => url.endsWith(".ts")).sort()).toEqual(["/old/10.ts", "/old/8.ts", "/old/9.ts"]);
});

it("needs no request for what was prepared ahead", async () => {
  answer = (request, response) => (isList(request) ? list(response) : whole(response));
  expect(await server.preload("session", [origin("/old/1.ts")])).toBe(segment.length);
  expect((await get((await listed())[0])).body.equals(segment)).toBe(true);
  expect(requests.filter((line) => line.startsWith("/old/1.ts"))).toHaveLength(1);
});
