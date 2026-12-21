import { expect, it, vi } from "vitest";
import type { PlayerLink } from "@shared/types";
import type { Platform } from "../../platform/types";
import { installPlatform } from "../platform";
import { estimateStreamSize } from "./streamSize";

vi.mock("../logger", () => ({ logger: { debug: vi.fn(), info: vi.fn(), warn: vi.fn(), error: vi.fn() } }));

/** A server with these playlists and these files' lengths; every request it got. */
function serve(texts: Record<string, string>, lengths: Record<string, number>) {
  const asked: string[] = [];
  installPlatform({ http: { request: async ({ url, method = "GET" }: { url: string; method?: string }) => {
    asked.push(`${method} ${url}`);
    if (method === "HEAD") return url in lengths ? { status: 200, url, headers: { "content-length": [String(lengths[url])] }, body: "" } : { status: 405, url, headers: {}, body: "" };
    return url in texts ? { status: 200, url, headers: {}, body: texts[url] } : { status: 404, url, headers: {}, body: "" };
  } } } as unknown as Platform);
  return asked;
}
const link = (type: string, url: string) => ({ type, url }) as PlayerLink;
const media = `#EXTM3U\n${Array.from({ length: 100 }, (_, i) => `#EXTINF:10,\n${i}.ts`).join("\n")}\n#EXT-X-ENDLIST`;

it("asks a file for its length, without its body", async () => {
  const asked = serve({}, { "https://c/v.mp4": 1234 });
  expect(await estimateStreamSize(link("DIRECT_MP4", "https://c/v.mp4"))).toBe(1234);
  expect(asked).toEqual(["HEAD https://c/v.mp4"]);
});

it("reckons a stream from a few of its segments", async () => {
  const asked = serve({ "https://c/v.m3u8": media }, { "https://c/25.ts": 1000, "https://c/50.ts": 3000, "https://c/75.ts": 2000 });
  expect(await estimateStreamSize(link("DIRECT_HLS", "https://c/v.m3u8"))).toBe(200_000);
  expect(asked.filter((line) => line.startsWith("GET"))).toEqual(["GET https://c/v.m3u8"]);
});

it("takes the average bitrate a playlist declares", async () => {
  serve({ "https://c/m.m3u8": "#EXTM3U\n#EXT-X-STREAM-INF:BANDWIDTH=9000,AVERAGE-BANDWIDTH=800\nv.m3u8", "https://c/v.m3u8": media }, {});
  expect(await estimateStreamSize(link("DIRECT_HLS", "https://c/m.m3u8"))).toBe(100_000);
});

it("says nothing when the stream does not tell", async () => {
  serve({ "https://c/v.m3u8": media }, {});
  expect(await estimateStreamSize(link("DIRECT_HLS", "https://c/v.m3u8"))).toBeNull();
  expect(await estimateStreamSize(link("DIRECT_MP4", "https://c/v.mp4"))).toBeNull();
  expect(await estimateStreamSize(link("DIRECT_HLS", "https://c/gone.m3u8"))).toBeNull();
});
