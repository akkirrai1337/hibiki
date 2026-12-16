import { beforeEach, describe, expect, it, vi } from "vitest";
import type { JsonRequest } from "../http";
import { syncChange } from "../rules";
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

describe("tracker covers", () => {
  it("uses MAL medium in the grid and large in the open card", async () => {
    const node = { ...anime, main_picture: { medium: "small.jpg", large: "large.jpg" } };
    respond({ data: [{ node, list_status: { status: "watching" } }] }, node);
    expect((await mal.library("token", 7))[0].media.coverUrl).toBe("small.jpg");
    expect((await mal.media("token", 1, "card")).coverUrl).toBe("large.jpg");
  });

  it("uses absolute Shikimori previews and reserves original images for the card", async () => {
    const title = { ...anime, image: { preview: "/preview.jpg", original: "/original.jpg" } };
    respond([rate], [title], facts, [title], facts);
    expect((await shiki.library("token", 7))[0].media.coverUrl).toBe("https://shikimori.one/preview.jpg");
    expect((await shiki.media("token", 1, "card")).coverUrl).toBe("https://shikimori.one/original.jpg");
  });

  it("never pulls the full-size cover into the grid when a thumbnail is missing", async () => {
    const node = { ...anime, main_picture: { large: "large.jpg" }, image: { original: "/original.jpg" } };
    respond({ data: [{ node, list_status: { status: "watching" } }] }, [rate], [node], facts);
    expect((await mal.library("token", 7))[0].media.coverUrl).toBeNull();
    expect((await shiki.library("token", 7))[0].media.coverUrl).toBeNull();
  });
});

describe("Shikimori sync", () => {
  it.each([null, undefined])("checks REST for a %s userRate before changing progress", async (userRate) => {
    respond({ data: { animes: [{ id: "1", episodes: 26, userRate }] } }, [rate]);
    const { media, entry } = await shiki.syncEntry!("token", 7, 1);
    expect(request).toHaveBeenCalledTimes(2);
    expect(requests()[1]).toContain("/api/v2/user_rates?user_id=7&target_id=1&target_type=Anime");
    expect(entry?.progress).toBe(7);
    expect(syncChange(null, 4, entry, media.episodes)).toBeNull();
  });

  it("accepts a new entry only after REST confirms absence, preserving unknown totals", async () => {
    respond({ data: { animes: [{ id: "1", episodes: 0, userRate: null }] } }, []);
    expect(await shiki.syncEntry!("token", 7, 1)).toEqual({ media: { episodes: null }, entry: null });
  });

  it("does not treat a failed rate lookup as an empty list", async () => {
    respond({ data: { animes: [{ id: "1", episodes: 26 }] } });
    request.mockResolvedValueOnce({ status: 503, data: null });
    await expect(shiki.syncEntry!("token", 7, 1)).rejects.toThrow("503");
  });
});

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
