import { beforeEach, describe, expect, it, vi } from "vitest";
import type { JsonRequest } from "../http";
import { myAnimeListProvider as mal } from "./myanimelist";
import { shikimoriProvider as shiki } from "./shikimori";

const request = vi.hoisted(() => vi.fn<(input: JsonRequest) => Promise<{ status: number; data: unknown }>>());
vi.mock("../http", () => ({ createJsonClient: () => request }));

function respond(...answers: unknown[]) {
  for (const data of answers) request.mockResolvedValueOnce({ status: 200, data });
}

const anime = { id: 1, name: "Cowboy Bebop", title: "Cowboy Bebop", episodes: 26 };
const rate = { id: 12, target_id: 1, status: "watching", episodes: 7, score: 8 };
const facts = { data: { animes: [{ id: "1", malId: "1" }] } };
const requests = () => request.mock.calls.map(([input]) => decodeURIComponent(input.url) + (input.body ?? ""));

beforeEach(() => { request.mockReset(); });

describe("descriptions are only fetched for the open card", () => {
  it("MAL omits synopsis from lists, search, links and progress checks", async () => {
    const page = { data: [{ node: anime, list_status: { status: "watching" } }] };
    respond(page, page, anime, anime, { ...anime, synopsis: "Story" });
    await mal.library("token", 7);
    await mal.search("token", "Bebop", 8);
    await mal.media("token", 1);
    await mal.entry("token", 7, 1);
    expect(requests().join(" ")).not.toContain("synopsis");
    expect((await mal.media("token", 1, "card")).description).toBe("Story");
    expect(requests().at(-1)).toContain("synopsis");
  });

  it("Shikimori keeps MAL IDs without requesting descriptions or REST detail pages", async () => {
    respond([rate], [anime], facts, [anime], [anime], facts, [anime], facts, [rate]);
    expect((await shiki.library("token", 7))[0].media.malId).toBe(1);
    await shiki.search("token", "Bebop", 8);
    await shiki.media("token", 1);
    await shiki.entry("token", 7, 1);
    expect(requests().join(" ")).not.toMatch(/description|animes\/1/);
    respond([anime], { data: { animes: [{ id: "1", malId: "1", description: "Story" }] } });
    expect((await shiki.media("token", 1, "card")).description).toBe("Story");
    expect(requests().at(-1)).toContain("description");
  });
});
