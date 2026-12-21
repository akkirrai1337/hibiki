// @vitest-environment node
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { PlayerLink } from "@shared/types";

const cache = vi.hoisted(() => new Map<string, ArrayBuffer>());
const headers = vi.hoisted(() => ({ registerHeaders: vi.fn(async () => "s1"), unregisterHeaders: vi.fn(async () => undefined) }));
vi.mock("@/lib/hibiki", () => ({ hibiki: { player: headers } }));
vi.mock("@/lib/trafficStats", () => ({ countVideoBytes: vi.fn() }));
vi.mock("@/lib/videoCache", async (original) => ({
  ...(await original<object>()),
  videoCache: { get: async (key: string) => cache.get(key) ?? null, put: async (key: string, data: ArrayBuffer) => void cache.set(key, data) },
}));
const { openingSegments, preloadStream } = await import("./preloadStream");

const playlist = `#EXTM3U\n${Array.from({ length: 10 }, (_, i) => `#EXTINF:6.0,\n${i}.ts`).join("\n")}\n#EXT-X-ENDLIST`;
const link = { type: "DIRECT_HLS", url: "https://c/a/v.m3u8", headers: { Referer: "r" } } as unknown as PlayerLink;

beforeEach(() => { cache.clear(); vi.clearAllMocks(); });
afterEach(() => vi.unstubAllGlobals());

describe("openingSegments", () => {
  it("covers the first seconds, or those the episode was left at", () => {
    expect(openingSegments(playlist, "https://c/a/v.m3u8", 0)).toEqual(["https://c/a/0.ts", "https://c/a/1.ts"]);
    expect(openingSegments(playlist, "https://c/a/v.m3u8", 20)).toEqual(["https://c/a/3.ts", "https://c/a/4.ts", "https://c/a/5.ts"]);
  });

  it("puts the init segment first, and leaves alone what it cannot tell", () => {
    expect(openingSegments(`#EXTM3U\n#EXT-X-MAP:URI="i.mp4"\n#EXTINF:20,\n0.m4s`, "https://c/v", 0)).toEqual(["https://c/i.mp4", "https://c/0.m4s"]);
    expect(openingSegments("#EXTM3U\n#EXT-X-STREAM-INF:BANDWIDTH=1\nv.m3u8", "https://c/v", 0)).toBeNull();
    expect(openingSegments("<html>", "https://c/v", 0)).toBeNull();
  });
});

describe("preloadStream", () => {
  it("leaves the segments where the player looks for them, under the address the stream ended up at", async () => {
    vi.stubGlobal("fetch", vi.fn(async (url: string) => {
      const response = new Response(url.endsWith("m3u8") ? playlist : "data");
      Object.defineProperty(response, "url", { value: url.replace("//c/", "//edge/") });
      return response;
    }));
    expect(await preloadStream(link, 0, new AbortController().signal)).toBe(8);
    expect([...cache.keys()]).toEqual(["https://edge/a/0.ts#0-0", "https://edge/a/1.ts#0-0"]);
    expect(headers.unregisterHeaders).toHaveBeenCalledWith("s1");
  });

  it("stops at an answer that never ends", async () => {
    let sent = 0;
    const cancel = vi.fn();
    vi.stubGlobal("fetch", vi.fn(async () => new Response(new ReadableStream({ pull: (controller) => { sent += 1; controller.enqueue(new Uint8Array(1024 * 1024)); }, cancel }))));
    await expect(preloadStream(link, 0, new AbortController().signal)).rejects.toThrow("too large");
    expect(sent).toBeLessThan(10);
    expect(cancel).toHaveBeenCalled();
    expect(headers.unregisterHeaders).toHaveBeenCalled();
  });

  it("asks for nothing once the player is left, or for a stream it cannot keep by pieces", async () => {
    const fetching = vi.fn();
    vi.stubGlobal("fetch", fetching);
    expect(await preloadStream(link, 0, AbortSignal.abort())).toBe(0);
    expect(await preloadStream({ ...link, type: "DIRECT_MP4" }, 0, new AbortController().signal)).toBe(0);
    expect(fetching).not.toHaveBeenCalled();
  });
});
