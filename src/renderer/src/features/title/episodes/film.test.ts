import { describe, expect, it } from "vitest";
import type { PlaybackGroup } from "@shared/types";
import { isSingleFilm } from "./film";

const group = (count: number, title: string | null = null, pending = false) =>
  ({ id: `g${count}`, title: "Dub", pending, episodes: Array.from({ length: count }, (_, i) => ({ id: String(i), number: i + 1, title })) }) as PlaybackGroup;

describe("isSingleFilm", () => {
  it("takes a film with one episode in every dub, also before its dubs are known", () => {
    expect(isSingleFilm({ type: "movie", status: "released" }, "1", [group(1), group(1)])).toBe(true);
    expect(isSingleFilm({ type: "movie", status: null }, "1", [])).toBe(true);
  });

  it("leaves a film in parts, other types and seasons not listed yet", () => {
    expect(isSingleFilm({ type: "movie", status: "released" }, "1", [group(1), group(3)])).toBe(false);
    expect(isSingleFilm({ type: "tv", status: "ongoing" }, "1", [group(1)])).toBe(false);
    expect(isSingleFilm({ type: "ova", status: "released" }, "1", [group(1)])).toBe(false);
    expect(isSingleFilm({ type: null, status: "released" }, "1", [group(0, null, true)])).toBe(false);
  });

  it("without a type goes by the address, the episode's name or a finished title", () => {
    expect(isSingleFilm({ type: null, status: null }, "/films/drama/12-name.html", [group(1)])).toBe(true);
    expect(isSingleFilm({ type: null, status: null }, "/x", [group(1, "Фильм")])).toBe(true);
    expect(isSingleFilm({ type: null, status: "completed" }, "/x", [group(1)])).toBe(true);
    expect(isSingleFilm({ type: null, status: "ongoing" }, "/series/x", [group(1, "1 серия")])).toBe(false);
    expect(isSingleFilm({ type: null, status: null }, "/series/x", [group(1, "1 серия")])).toBe(false);
  });
});
