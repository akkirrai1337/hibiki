import { describe, expect, it } from "vitest";
import { parseJsonList, parseListFile, parseMalXml } from "./fileImport";

const XML = `<?xml version="1.0" encoding="UTF-8"?>
<myanimelist>
  <myinfo><user_export_type>1</user_export_type></myinfo>
  <anime>
    <series_animedb_id>5114</series_animedb_id>
    <series_title>Fullmetal Alchemist: Brotherhood</series_title>
    <my_watched_episodes>64</my_watched_episodes>
    <my_score>10</my_score>
    <my_status>Completed</my_status>
  </anime>
  <anime>
    <series_animedb_id>16498</series_animedb_id>
    <series_title>Shingeki no Kyojin &amp; Co</series_title>
    <my_watched_episodes>12</my_watched_episodes>
    <my_score>0</my_score>
    <my_status>Watching</my_status>
  </anime>
  <manga>
    <series_mangadb_id>2</series_mangadb_id>
    <series_title>Berserk</series_title>
    <my_read_chapters>300</my_read_chapters>
    <my_status>Reading</my_status>
  </manga>
</myanimelist>`;

describe("parseMalXml", () => {
  it("reads anime entries with their MAL id, progress, status and score", () => {
    const entries = parseMalXml(XML);
    expect(entries).toMatchObject([
      { malId: 5114, title: "Fullmetal Alchemist: Brotherhood", progress: 64, status: "completed", score: 10 },
      { malId: 16498, title: "Shingeki no Kyojin & Co", progress: 12, status: "watching", score: null },
    ]);
  });

  it("skips manga entries, which this app does not track", () => {
    expect(parseMalXml(XML).some((entry) => entry.title === "Berserk")).toBe(false);
  });
});

describe("parseMalXml with CDATA, as MAL actually exports", () => {
  it("unwraps CDATA titles and leaves their text undecoded", () => {
    const xml = `<myanimelist><anime>
      <series_animedb_id>1</series_animedb_id>
      <series_title><![CDATA[Cowboy Bebop & Friends]]></series_title>
      <my_watched_episodes>26</my_watched_episodes>
      <my_score>9</my_score>
      <my_status>Completed</my_status>
      <my_comments><![CDATA[]]></my_comments>
    </anime></myanimelist>`;
    expect(parseMalXml(xml)).toMatchObject([{ malId: 1, title: "Cowboy Bebop & Friends", progress: 26, status: "completed", score: 9 }]);
  });

  it("reads MAL's On-Hold and Plan to Watch", () => {
    const xml = `<myanimelist>
      <anime><series_animedb_id>2</series_animedb_id><series_title><![CDATA[A]]></series_title><my_status>On-Hold</my_status></anime>
      <anime><series_animedb_id>3</series_animedb_id><series_title><![CDATA[B]]></series_title><my_status>Plan to Watch</my_status></anime>
    </myanimelist>`;
    expect(parseMalXml(xml).map((entry) => entry.status)).toMatchObject(["on_hold", "planned"]);
  });
});

describe("parseListFile", () => {
  it("reads MAL's API-shaped JSON ({ node, list_status })", () => {
    const entries = parseListFile("list.json", JSON.stringify([
      { node: { id: 21, title: "One Piece" }, list_status: { status: "watching", num_watched_episodes: 1000, score: 9 } },
    ]));
    expect(entries).toMatchObject([{ malId: 21, title: "One Piece", progress: 1000, status: "watching", score: 9 }]);
  });

  it("reads Shikimori-style user rates without mistaking their id for a MAL id", () => {
    const entries = parseListFile("rates.json", JSON.stringify([
      { target_id: 12, target_type: "Anime", episodes: 5, status: "watching", score: 8, anime: { id: 12, name: "Frieren", russian: "Фрирен" } },
    ]));
    expect(entries).toMatchObject([{ malId: null, title: "Frieren", progress: 5, status: "watching", score: 8 }]);
  });

  it("accepts a flat MAL-style array and maps numeric statuses", () => {
    const entries = parseListFile("list.json", JSON.stringify([
      { id: 30, title: "Neon Genesis Evangelion", num_watched_episodes: 26, status: 2, score: 8 },
    ]));
    expect(entries[0]).toMatchObject({ malId: 30, progress: 26, status: "completed", score: 8 });
  });

  it("refuses JSON that holds no list", () => {
    expect(() => parseListFile("settings.json", JSON.stringify({ theme: "dark" }))).toThrow(/neither/i);
  });

  it("refuses text that is neither format", () => {
    expect(() => parseListFile("notes.txt", "just some notes")).toThrow(/neither/i);
  });
});

describe("year and format from a file", () => {
  it("reads them from JSON rows, so a title without a MAL id can still be told apart", () => {
    const rows = parseJsonList(JSON.stringify([
      { title: "Hunter x Hunter", year: 2011, type: "TV", status: "completed", progress: 148 },
      { anime: { name: "Hunter x Hunter", aired_on: "1999-10-16", kind: "tv" }, target_id: 136, target_type: "Anime", status: "completed", episodes: 62 },
      { node: { id: 1, title: "Cowboy Bebop", start_season: { year: 1998 }, media_type: "tv" }, list_status: { status: "watching", num_watched_episodes: 3 } },
    ]));
    expect(rows.map((row) => [row.year, row.format])).toEqual([[2011, "TV"], [1999, "TV"], [1998, "TV"]]);
  });
  it("leaves them empty rather than guessing", () => {
    expect(parseJsonList(JSON.stringify([{ title: "Something", year: "soon", type: "unknown" }]))[0]).toMatchObject({ year: null, format: null });
  });
});
