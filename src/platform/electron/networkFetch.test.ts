// Settings > Network's proxy is a dispatcher set on platform/electron/http.ts: downloads go through it
// too, not only the requests extensions make.
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { MockAgent } from "undici";
import { afterEach, expect, it } from "vitest";
import { electronDownloadTransfer } from "./downloadTransfer";
import { networkFetch, setHttpDispatcher } from "./http";

afterEach(() => setHttpDispatcher(null));

function mockAgent() {
  const agent = new MockAgent();
  agent.disableNetConnect();
  agent.get("https://cdn.test").intercept({ path: "/episode.mp4", method: "GET" }).reply(200, "video", { headers: { "content-length": "5" } });
  return agent;
}

it("sends a download through the dispatcher Settings > Network set", async () => {
  const agent = mockAgent();
  setHttpDispatcher(agent);
  const dir = mkdtempSync(join(tmpdir(), "hibiki-net-"));
  try {
    const filePath = join(dir, "out.mp4");
    const result = await electronDownloadTransfer.fetchToFile({ url: "https://cdn.test/episode.mp4", filePath, append: false });
    expect(result.bytesWritten).toBe(5);
    expect(readFileSync(filePath, "utf-8")).toBe("video");
    agent.assertNoPendingInterceptors();
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

it("sends any other outside request of the main process through it as well", async () => {
  const agent = mockAgent();
  setHttpDispatcher(agent);
  const response = await networkFetch("https://cdn.test/episode.mp4");
  expect(await response.text()).toBe("video");
});
