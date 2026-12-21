import { afterEach, expect, it, vi } from "vitest";
import { log, renderLog } from "../core/logger";
import { resolveFinalStreamUrl } from "./playerStream";

afterEach(() => vi.unstubAllGlobals());

it("keeps a signed video link out of the log, and gives the player all of it", async () => {
  const target = "https://cdn.example.test/PATH_MARKER/v.mp4?signature=QUERY_MARKER";
  vi.stubGlobal("fetch", vi.fn()
    .mockResolvedValueOnce(new Response(null, { status: 302, headers: { Location: target } }))
    .mockResolvedValueOnce(new Response(null, { status: 200 }))
    .mockRejectedValueOnce(new Error(`cannot reach ${target}`)));
  expect(await resolveFinalStreamUrl("https://example.test/start")).toBe(target);
  expect(await resolveFinalStreamUrl(target)).toBe(target);
  expect(renderLog()).toContain("cdn.example.test");
  expect(renderLog()).not.toContain("QUERY_MARKER");
});

it("takes secrets out of any line, and leaves the rest of a query", () => {
  log("info", "net", "GET https://api.test/list?page=2&keyword=one&d_sign=AAA&access_token=BBB&expires=1&sort=new -> 200");
  expect(renderLog()).toContain("https://api.test/list?page=2&keyword=one&d_sign=***&access_token=***&expires=***&sort=new -> 200");
});
