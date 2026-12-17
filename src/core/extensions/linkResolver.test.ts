import { describe, expect, it, vi } from "vitest";

// The race logic under test needs no network and no log output; a platform that runs APK sources
// is all it asks of the platform.
vi.mock("../logger", () => ({ logger: { debug: vi.fn(), info: vi.fn(), warn: vi.fn(), error: vi.fn() } }));
vi.mock("../platform", () => ({ getPlatform: () => ({ apkSources: {} }) }));

import { LinkResolver } from "./linkResolver";
import type { PlayerLink } from "@shared/types";

const embed = (player: string): PlayerLink => ({
  url: `https://${player}.test/e/1`,
  type: "EMBED",
  playerName: player,
  resolver: { sourceId: "src", player, hosterName: player, episodeId: null },
});
const stream = (id: string): PlayerLink => ({ url: `https://cdn/${id}.m3u8`, type: "DIRECT_HLS" });
const wait = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

const resolverWith = (attempt: (link: PlayerLink) => Promise<PlayerLink[]>) => new LinkResolver({ attemptResolve: (link) => attempt(link) });

describe("resolveEmbedLinks", () => {
  it("does not wait for a failing player before trying the next one", async () => {
    const resolver = resolverWith(async (link) => {
      if (link.playerName === "slow") {
        await wait(400);
        throw new Error("captured streams not reachable");
      }
      return [stream("fast")];
    });

    const started = Date.now();
    const result = await resolver.resolveEmbedLinks([embed("slow"), embed("fast")]);

    expect(result[0].url).toBe("https://cdn/fast.m3u8");
    expect(Date.now() - started).toBeLessThan(1_600);
    // The link that was resolved is replaced by its streams; the other one is kept as a fallback.
    expect(result.map((l) => l.type)).toEqual(["DIRECT_HLS", "EMBED"]);
  });

  it("lets the first-listed player win when it answers promptly", async () => {
    const calls: string[] = [];
    const resolver = resolverWith(async (link) => {
      calls.push(link.playerName!);
      await wait(link.playerName === "a" ? 50 : 10);
      return [stream(link.playerName!)];
    });

    const result = await resolver.resolveEmbedLinks([embed("a"), embed("b")]);

    expect(result[0].url).toBe("https://cdn/a.m3u8");
    expect(calls).toEqual(["a"]); // b was never started: a answered
  });

  it("never starts a second player beside a slow one that is still working", async () => {
    let running = 0;
    let peak = 0;
    const resolver = resolverWith(async () => {
      running += 1;
      peak = Math.max(peak, running);
      await wait(60);
      running -= 1;
      throw new Error("no stream");
    });

    await resolver.resolveEmbedLinks([embed("x"), embed("y")]);

    expect(peak).toBe(1);
  });

  it("falls back to the untouched link list when every player fails", async () => {
    const resolver = resolverWith(async () => {
      throw new Error("nope");
    });
    const links = [embed("a"), embed("b")];

    expect(await resolver.resolveEmbedLinks(links)).toEqual(links);
  });

  it("puts a player that just failed behind the others on the next episode", async () => {
    const calls: string[] = [];
    const resolver = resolverWith(async (link) => {
      calls.push(link.playerName!);
      if (link.playerName === "a") throw new Error("down");
      return [stream(link.playerName!)];
    });

    await resolver.resolveEmbedLinks([embed("a"), embed("b")]);
    calls.length = 0;
    await resolver.resolveEmbedLinks([embed("a"), embed("b")]);

    expect(calls).toEqual(["b"]);
  });

  it("drops an embed nothing can open", () => {
    const resolver = resolverWith(async () => []);
    const loose: PlayerLink = { url: "https://unknown.test/e/1", type: "EMBED", playerName: "Mystery" };
    expect(resolver.withoutUnplayableEmbeds([embed("a"), loose]).map((l) => l.playerName)).toEqual(["a"]);
  });
});
