import { expect, it, vi } from "vitest";
import { countImage, measuredHttp, trafficBreakdown } from "./traffic";

it("separates transferred and UTF-8 sizes, misses, retries and errors without retaining credentials", async () => {
  const url = "https://api.myanimelist.net/private?code=secret";
  const request = vi.fn().mockResolvedValueOnce({ status: 200, body: "ёж", headers: { "content-length": ["3"] } })
    .mockResolvedValueOnce({ status: 304, body: "", headers: {} })
    .mockResolvedValueOnce({ status: 200, body: "a", headers: {} })
    .mockRejectedValueOnce(new Error("secret"));
  const http = measuredHttp({ request });
  await http.request({ url, headers: { Authorization: "secret" }, body: "secret" });
  await http.request({ url });
  await http.request({ url });
  await expect(http.request({ url, retry: true })).rejects.toThrow();
  expect(trafficBreakdown()).toContainEqual({ purpose: "mal", domain: "api.myanimelist.net", requests: 4, transferred: 3, decoded: 5, unknownSize: 2, hits: 1, retries: 1, errors: 1 });
  expect(JSON.stringify(trafficBreakdown())).not.toMatch(/private|secret/);
});

it("distinguishes proxied images and excludes cache hits", () => {
  countImage("https://wsrv.nl/?hibiki=logo", 200, true, "42");
  countImage("https://wsrv.nl/?hibiki=banner", 200, false, "99");
  expect(trafficBreakdown()).toContainEqual(expect.objectContaining({ purpose: "logo", hits: 1, transferred: 0 }));
  expect(trafficBreakdown()).toContainEqual(expect.objectContaining({ purpose: "banner", transferred: 99 }));
});
