import { describe, expect, it, vi } from "vitest";
import type { Episode } from "@shared/types";
import { orderEpisodes } from "./episodeOrder";

// The real module reads the preload bridge, which a test has none of.
vi.mock("@/lib/mobile", () => ({ isMobile: false }));

const episode = (id: string, number: number) => ({ id, number }) as Episode;

describe("orderEpisodes", () => {
  const list = [episode("c", 3), episode("a", 1), episode("b1", 2), episode("b2", 2)];

  it("orders by number either way, keeping the source's order for equal numbers", () => {
    expect(orderEpisodes(list, false).map((e) => e.id)).toEqual(["a", "b1", "b2", "c"]);
    expect(orderEpisodes(list, true).map((e) => e.id)).toEqual(["c", "b1", "b2", "a"]);
  });

  it("does not change the list it was given", () => {
    orderEpisodes(list, false);
    expect(list.map((e) => e.id)).toEqual(["c", "a", "b1", "b2"]);
  });
});
