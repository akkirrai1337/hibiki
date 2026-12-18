// @vitest-environment jsdom
// Pins the dash.js path: proxy interceptors, the give-up rule for dash errors, the codec pre-check of
// the manifest, and the teardown.
import { cleanup } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { PlayerLink } from "@shared/types";
import { startDashSource } from "./dashSource";
import type { SourceContext, StreamHandle } from "./types";

const fake = vi.hoisted(() => {
  class FakeDash {
    static instances: FakeDash[] = [];
    handlers = new Map<string, (e: unknown) => void>();
    requestInterceptor: ((r: { url: string }) => Promise<{ url: string }>) | null = null;
    responseInterceptor: ((r: { url?: string; headers?: Record<string, string>; request: { url: string } }) => Promise<{ url?: string }>) | null = null;
    initialize = vi.fn();
    destroy = vi.fn();
    constructor() { FakeDash.instances.push(this); }
    addRequestInterceptor(fn: FakeDash["requestInterceptor"]) { this.requestInterceptor = fn; }
    addResponseInterceptor(fn: FakeDash["responseInterceptor"]) { this.responseInterceptor = fn; }
    on(event: string, fn: (e: unknown) => void) { this.handlers.set(event, fn); }
    emit(event: string, data: unknown = {}) { this.handlers.get(event)?.(data); }
  }
  const MediaPlayer = () => ({ create: () => new FakeDash() });
  MediaPlayer.events = { STREAM_INITIALIZED: "streamInitialized", ERROR: "error" };
  MediaPlayer.errors = { MANIFEST_ERROR_ID_NOSTREAMS_CODE: 25, MANIFEST_LOADER_PARSING_FAILURE_ERROR_CODE: 10 };
  return { FakeDash, MediaPlayer };
});
const { FakeDash } = fake;
vi.mock("dashjs", () => ({ MediaPlayer: fake.MediaPlayer }));
const hibikiMock = vi.hoisted(() => ({ player: { streamUrl: undefined as undefined | ((s: string, u: string) => string) } }));
vi.mock("@/lib/hibiki", () => ({ hibiki: hibikiMock }));
vi.mock("@/lib/log", () => ({ log: { debug: vi.fn(), info: vi.fn(), warn: vi.fn(), error: vi.fn() } }));
const codecs = vi.hoisted(() => ({ fill: vi.fn() }));
vi.mock("@/lib/dashCodecs", () => ({ fillMissingCodecs: codecs.fill }));
import { log } from "@/lib/log";

const link = { url: "https://cdn.example/a.mpd", type: "DIRECT_DASH" } as unknown as PlayerLink;

function setup(overrides: Partial<SourceContext> = {}) {
  let cancelled = false;
  let handle: StreamHandle | null = null;
  const video = {} as HTMLVideoElement;
  const ctx: SourceContext = {
    video, link, streamUrl: link.url, sessionId: "sess", trace: vi.fn(), traceId: "p1", traceStartedAt: 0, setupStartedAt: 0,
    isCancelled: () => cancelled,
    register: (h) => { handle = h; },
    reportPlaybackFailure: vi.fn(() => false),
    setPlaybackError: vi.fn(),
    elementOwnsSourceRef: { current: true },
    ...overrides,
  };
  return { ctx, video, cancel: () => { cancelled = true; }, handle: () => handle! };
}
async function start(overrides: Partial<SourceContext> = {}) {
  const s = setup(overrides);
  await startDashSource(s.ctx);
  return { ...s, dash: FakeDash.instances[FakeDash.instances.length - 1] };
}

beforeEach(() => {
  FakeDash.instances = [];
  hibikiMock.player.streamUrl = undefined;
  codecs.fill.mockReset().mockResolvedValue(null);
  vi.stubGlobal("fetch", vi.fn(async (url: string) => new Response(url.endsWith(".mp4") ? new Uint8Array(4) : "<MPD/>")));
  vi.mocked(log.error).mockClear();
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe("starting", () => {
  it("initialises dash.js on the element with the stream and autoplay", async () => {
    const { dash, video, ctx } = await start();
    expect(dash.initialize).toHaveBeenCalledWith(video, link.url, true);
    expect(ctx.elementOwnsSourceRef.current).toBe(false);
  });

  it("a stream abandoned while the engine was loading is never started", async () => {
    const { ctx, cancel } = setup();
    cancel();
    await startDashSource(ctx);
    expect(FakeDash.instances).toHaveLength(0);
    expect(ctx.elementOwnsSourceRef.current).toBe(true);
  });

  it("a stream abandoned during the manifest pre-check is not initialised", async () => {
    let finish!: (value: string) => void;
    vi.stubGlobal("fetch", vi.fn(() => new Promise((resolve) => { finish = () => resolve(new Response("<MPD/>")); })));
    const { ctx, cancel } = setup();
    const started = startDashSource(ctx);
    await vi.waitFor(() => expect(fetch).toHaveBeenCalledOnce());
    cancel();
    finish("");
    await started;
    expect(FakeDash.instances).toHaveLength(0);
  });
});

describe("the manifest pre-check", () => {
  it("aborts a 200 HTML response across chunk boundaries before waiting for EOF or retrying via dash.js", async () => {
    const body = new ReadableStream({
      start(controller) {
        controller.enqueue(new TextEncoder().encode("  <ht"));
        controller.enqueue(new TextEncoder().encode("ml><html>".repeat(100)));
      },
    });
    vi.mocked(fetch).mockResolvedValueOnce(new Response(body, { headers: { "Content-Length": "148" } }));
    const { ctx } = await start();
    expect(vi.mocked(fetch).mock.calls[0][1]?.signal?.aborted).toBe(true);
    expect(codecs.fill).not.toHaveBeenCalled();
    expect(FakeDash.instances).toHaveLength(0);
    expect(ctx.reportPlaybackFailure).toHaveBeenCalledOnce();
    expect(ctx.setPlaybackError).toHaveBeenCalledWith("playback failed");
  });

  it("limits decoded bytes even with a tiny declared length and leaves recovery to the next source", async () => {
    const chunk = new Uint8Array(1024 * 1024);
    const body = new ReadableStream({
      start(controller) {
        for (let i = 0; i < 17; i++) controller.enqueue(chunk);
        controller.close();
      },
    });
    vi.mocked(fetch).mockResolvedValueOnce(new Response(body, { headers: { "Content-Length": "148" } }));
    const { ctx } = await start({ reportPlaybackFailure: vi.fn(() => true) });
    expect(ctx.reportPlaybackFailure).toHaveBeenCalledOnce();
    expect(ctx.setPlaybackError).not.toHaveBeenCalled();
    expect(FakeDash.instances).toHaveLength(0);
  });

  it("does not reopen a rejected init segment when the codec reader tolerates the failure", async () => {
    vi.mocked(fetch).mockResolvedValueOnce(new Response("<MPD/>")).mockResolvedValueOnce(new Response("<!DOCTYPE html>"));
    codecs.fill.mockImplementation(async (_text, _url, read) => {
      await read("https://cdn.example/init.mp4").catch(() => null);
      return null;
    });
    const { ctx } = await start();
    expect(ctx.reportPlaybackFailure).toHaveBeenCalledOnce();
    expect(FakeDash.instances).toHaveLength(0);
  });

  it("fetches the manifest and the init segments the codec reader asks for", async () => {
    codecs.fill.mockImplementation(async (text: string, url: string, read: (u: string) => Promise<Uint8Array>) => {
      expect(text).toBe("<MPD/>");
      expect(url).toBe(link.url);
      expect((await read("https://cdn.example/init.mp4")).byteLength).toBe(4);
      return null;
    });
    await start();
    expect(vi.mocked(fetch)).toHaveBeenCalledWith(link.url, { signal: expect.anything() });
    expect(vi.mocked(fetch)).toHaveBeenCalledWith("https://cdn.example/init.mp4", { signal: expect.anything() });
  });

  it("a manifest that names no codecs is replaced by the completed one", async () => {
    codecs.fill.mockResolvedValue("<MPD codecs=\"x\">Привет</MPD>");
    const { dash, ctx } = await start();
    const source = dash.initialize.mock.calls[0][1] as string;
    expect(source.startsWith("data:application/dash+xml;base64,")).toBe(true);
    const text = decodeURIComponent(escape(atob(source.split(",")[1])));
    expect(text).toBe("<MPD codecs=\"x\">Привет</MPD>");
    expect(ctx.trace).toHaveBeenCalledWith("DASH manifest names no codecs; filled them from the init segments");
  });

  it("a pre-check that fails is skipped and the original manifest is used", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => ({ ok: false, status: 403 })));
    const { dash, ctx } = await start();
    expect(dash.initialize.mock.calls[0][1]).toBe(link.url);
    expect(ctx.trace).toHaveBeenCalledWith("DASH manifest pre-check skipped: HTTP 403");
  });

  it("a thrown non-Error is reported as text", async () => {
    codecs.fill.mockRejectedValue("weird");
    const { ctx } = await start();
    expect(ctx.trace).toHaveBeenCalledWith("DASH manifest pre-check skipped: weird");
  });

  it("requests go through the stream proxy where there is one", async () => {
    hibikiMock.player.streamUrl = (session, url) => `proxy://${session}/${url}`;
    await start();
    expect(vi.mocked(fetch)).toHaveBeenCalledWith(`proxy://sess/${link.url}`, { signal: expect.anything() });
  });
});

describe("the stream proxy", () => {
  it("is not involved on desktop", async () => {
    const { dash } = await start();
    expect(dash.requestInterceptor).toBeNull();
    expect(dash.responseInterceptor).toBeNull();
  });

  it("routes every request through it and reports the response under its upstream address", async () => {
    hibikiMock.player.streamUrl = (session, url) => `proxy://${session}/${url}`;
    const { dash } = await start();
    const request = await dash.requestInterceptor!({ url: "https://cdn.example/seg1.m4s" });
    expect(request.url).toBe("proxy://sess/https://cdn.example/seg1.m4s");
    const response = await dash.responseInterceptor!({ url: request.url, request: { url: request.url } });
    expect(response.url).toBe("https://cdn.example/seg1.m4s");
  });

  it("the proxy's own final address (after redirects) wins, in either spelling of the header", async () => {
    hibikiMock.player.streamUrl = (session, url) => `proxy://${session}/${url}`;
    const { dash } = await start();
    await dash.requestInterceptor!({ url: "https://cdn.example/a" });
    const lower = await dash.responseInterceptor!({ headers: { "x-hibiki-final-url": "https://edge1.example/a" }, request: { url: "proxy://sess/https://cdn.example/a" } });
    expect(lower.url).toBe("https://edge1.example/a");
    const upper = await dash.responseInterceptor!({ headers: { "X-Hibiki-Final-Url": "https://edge2.example/b" }, request: { url: "proxy://other" } });
    expect(upper.url).toBe("https://edge2.example/b");
  });

  it("a response nobody asked for keeps its address, and an answered request is forgotten", async () => {
    hibikiMock.player.streamUrl = (session, url) => `proxy://${session}/${url}`;
    const { dash } = await start();
    const unknown = await dash.responseInterceptor!({ url: "proxy://x", request: { url: "proxy://x" } });
    expect(unknown.url).toBe("proxy://x");
    const request = await dash.requestInterceptor!({ url: "https://cdn.example/a" });
    await dash.responseInterceptor!({ url: request.url, request: { url: request.url } });
    const again = await dash.responseInterceptor!({ url: request.url, request: { url: request.url } });
    expect(again.url).toBe(request.url);
  });

  it("an address the proxy leaves alone is not remembered", async () => {
    hibikiMock.player.streamUrl = (_s, url) => url;
    const { dash } = await start();
    const request = await dash.requestInterceptor!({ url: "https://cdn.example/a" });
    expect(request.url).toBe("https://cdn.example/a");
    const response = await dash.responseInterceptor!({ url: "https://cdn.example/a", request: { url: "https://cdn.example/a" } });
    expect(response.url).toBe("https://cdn.example/a");
  });
});

describe("errors", () => {
  const dashError = (code: number, message = "boom") => ({ error: { code, message } });

  it("are all logged", async () => {
    const { dash } = await start();
    dash.emit("error", dashError(1));
    expect(log.error).toHaveBeenCalledWith("player:dash", "dash.js error:", expect.anything());
  });

  it("the first few are left to dash.js, the next one gives up", async () => {
    const { dash, ctx } = await start();
    for (let i = 0; i < 3; i++) dash.emit("error", dashError(1));
    expect(ctx.setPlaybackError).not.toHaveBeenCalled();
    expect(dash.destroy).not.toHaveBeenCalled();
    dash.emit("error", dashError(1, "segment gone"));
    expect(ctx.reportPlaybackFailure).toHaveBeenCalledWith(link, "segment gone");
    expect(ctx.setPlaybackError).toHaveBeenCalledWith("segment gone");
    expect(dash.destroy).toHaveBeenCalledTimes(1);
  });

  it("a manifest with nothing to play gives up at once", async () => {
    const { dash, ctx } = await start();
    dash.emit("error", dashError(25, "No streams to play"));
    expect(ctx.setPlaybackError).toHaveBeenCalledWith("No streams to play");
    expect(dash.destroy).toHaveBeenCalled();
  });

  it("a manifest that cannot be read gives up at once", async () => {
    const { dash, ctx } = await start();
    dash.emit("error", dashError(10, "parsing failed"));
    expect(ctx.reportPlaybackFailure).toHaveBeenCalledWith(link, "parsing failed");
    expect(dash.destroy).toHaveBeenCalled();
  });

  it("an initialised stream starts the count again", async () => {
    const { dash, ctx } = await start();
    for (let i = 0; i < 3; i++) dash.emit("error", dashError(1));
    dash.emit("streamInitialized");
    for (let i = 0; i < 3; i++) dash.emit("error", dashError(1));
    expect(ctx.setPlaybackError).not.toHaveBeenCalled();
  });

  it("another link taking over means no error on screen", async () => {
    const { dash, ctx } = await start({ reportPlaybackFailure: vi.fn(() => true) });
    dash.emit("error", dashError(25));
    expect(ctx.setPlaybackError).not.toHaveBeenCalled();
    expect(dash.destroy).toHaveBeenCalled();
  });

  it("an error without detail is shown as a generic one", async () => {
    const { dash, ctx } = await start();
    dash.emit("error", { error: "" });
    dash.emit("error", { error: "" });
    dash.emit("error", { error: "" });
    dash.emit("error", { error: "" });
    expect(ctx.setPlaybackError).toHaveBeenCalledWith("playback failed");
  });

  it("a plain-text error is its own reason", async () => {
    const { dash, ctx } = await start();
    for (let i = 0; i < 4; i++) dash.emit("error", { error: "network down" });
    expect(ctx.setPlaybackError).toHaveBeenCalledWith("network down");
  });
});

describe("tearing down", () => {
  it("destroys the player", async () => {
    const { dash, handle } = await start();
    handle().stopTimers();
    expect(dash.destroy).not.toHaveBeenCalled();
    handle().destroy();
    expect(dash.destroy).toHaveBeenCalledTimes(1);
  });

  it("is harmless before the player existed", () => {
    const { handle, ctx } = setup();
    void startDashSource(ctx);
    expect(() => handle().destroy()).not.toThrow();
  });
});
