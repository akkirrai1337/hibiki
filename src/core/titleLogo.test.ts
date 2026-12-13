import { describe, expect, it } from "vitest";
import { metaYear, parseArt, parseLogo, pickCinemetaMatch, pickKitsuMatch } from "./titleLogo";

describe("metaYear", () => {
  it("reads the first year of a catalog entry", () => {
    expect(metaYear({ releaseInfo: "2023–" })).toBe(2023);
    expect(metaYear({ releaseInfo: "2023-2024" })).toBe(2023);
    expect(metaYear({ year: 2019 })).toBe(2019);
    expect(metaYear({})).toBeNull();
  });
});

describe("parseLogo", () => {
  it("takes the logo of a metadata answer, as https", () => {
    expect(parseLogo(JSON.stringify({ meta: { logo: "http://assets.fanart.tv/fanart/x.png" } }))).toBe("https://assets.fanart.tv/fanart/x.png");
  });

  it("is null without a usable logo", () => {
    expect(parseLogo(JSON.stringify({ meta: {} }))).toBeNull();
    expect(parseLogo(JSON.stringify({ meta: { logo: "javascript:1" } }))).toBeNull();
    expect(parseLogo("not json")).toBeNull();
  });
});

describe("parseArt", () => {
  it("takes the logo and the background, as https", () => {
    expect(parseArt(JSON.stringify({ meta: { logo: "https://a/logo.png", background: "http://a/bg.jpg" } }))).toEqual({ logo: "https://a/logo.png", background: "https://a/bg.jpg" });
  });

  it("gives null for a missing or unusable picture", () => {
    expect(parseArt(JSON.stringify({ meta: { background: "data:x" } }))).toEqual({ logo: null, background: null });
    expect(parseArt("not json")).toEqual({ logo: null, background: null });
  });
});

describe("pickKitsuMatch", () => {
  const apothecary = { id: "kitsu:47083", name: "Kusuriya no Hitorigoto", aliases: ["The Apothecary Diaries", "Drugstore Soliloquy"], releaseInfo: "2023", animeType: "TV" };
  const other = { id: "kitsu:1", name: "Some Other Show", aliases: [], releaseInfo: "2023", animeType: "TV" };

  it("finds the entry by any of its names, with year and type agreeing", () => {
    const anime = { englishName: "The Apothecary Diaries", year: 2023, type: "tv" };
    expect(pickKitsuMatch(anime, [other, apothecary])?.id).toBe("kitsu:47083");
  });

  it("does not take an entry whose name is not this title's", () => {
    expect(pickKitsuMatch({ englishName: "Unrelated", year: 2023, type: "tv" }, [apothecary, other])).toBeNull();
  });

  it("is null when the title has no names to match by", () => {
    expect(pickKitsuMatch({ year: 2023 }, [apothecary])).toBeNull();
  });
});

describe("pickCinemetaMatch", () => {
  const film = { id: "tt9619824", imdb_id: "tt9619824", name: "Final Destination: Bloodlines", releaseInfo: "2025" };
  const old = { id: "tt0195714", imdb_id: "tt0195714", name: "Final Destination", releaseInfo: "2000" };

  it("takes a film by name and year", () => {
    expect(pickCinemetaMatch({ englishName: "Final Destination Bloodlines", year: 2025 }, [old, film], "movie")?.imdb_id).toBe("tt9619824");
  });

  it("holds a film to its year, give or take one", () => {
    expect(pickCinemetaMatch({ englishName: "Final Destination Bloodlines", year: 2010 }, [film], "movie")).toBeNull();
  });

  it("leaves a title known only by a Russian name to the year and Cinemeta's own order", () => {
    expect(pickCinemetaMatch({ year: 2025 }, [old, film], "movie")?.imdb_id).toBe("tt9619824");
  });

  it("will not guess a title with neither a name nor a year", () => {
    expect(pickCinemetaMatch({}, [film], "movie")).toBeNull();
  });

  it("takes a later season of a series by the show's name, not a show that started after it", () => {
    const show = { id: "tt26743760", imdb_id: "tt26743760", name: "The Apothecary Diaries", releaseInfo: "2023" };
    const later = { id: "tt39555283", imdb_id: "tt39555283", name: "The Apothecary Diaries", releaseInfo: "2028" };
    expect(pickCinemetaMatch({ englishName: "The Apothecary Diaries Season 2", year: 2025 }, [later, show], "series")?.imdb_id).toBe("tt26743760");
  });

  it("skips entries with no IMDb id", () => {
    expect(pickCinemetaMatch({ year: 2025 }, [{ name: "x", releaseInfo: "2025" }], "movie")).toBeNull();
  });
});
