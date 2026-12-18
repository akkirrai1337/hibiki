import { describe, expect, it } from "vitest";
import type { PlayerLink } from "@shared/types";
import {
  audioTrackOptions,
  pickDataSaverLink,
  pickDefaultLink,
  pickLinkForAudioTrack,
  pickLinkForDimension,
  pickLinkForQuality,
  pickPlaybackFallback,
  pickPreferredLink,
  pickRefreshedLink,
  pickResolvedLink,
  qualityOptions,
  qualityVariant,
} from "./playerLinks";

function link(partial: Partial<PlayerLink> & { url: string }): PlayerLink {
  return { type: "DIRECT_HLS", ...partial };
}

// A realistic episode: two providers, one of them offering a rendition the other doesn't, plus a
// second dub studio. This is the shape both of the shipped bugs needed to reproduce.
const kodik720 = link({ url: "kodik/720", playerName: "Kodik", translation: "Дублированная", quality: "720p" });
const kodik480 = link({ url: "kodik/480", playerName: "Kodik", translation: "Дублированная", quality: "480p" });
const alloha1440 = link({ url: "alloha/1440", playerName: "Alloha", translation: "Дублированная", quality: "1440p" });
const alloha360 = link({ url: "alloha/360", playerName: "Alloha", translation: "Дублированная", quality: "360p" });
const allohaOther = link({ url: "alloha/other", playerName: "Alloha", translation: "AniLibria", quality: "720p" });
const episode = [kodik720, kodik480, alloha1440, alloha360, allohaOther];

describe("pickPlaybackFallback", () => {
  it("prefers another CDN while retaining the same stream identity", () => {
    const failed = link({ url: "https://edge-a.test/720.m3u8", quality: "720p", playerName: "Kodik", translation: "Dub" });
    const sameHost = link({ url: "https://edge-a.test/480.m3u8", quality: "480p", playerName: "Kodik", translation: "Dub" });
    const otherHost = link({ url: "https://edge-b.test/480.m3u8", quality: "480p", playerName: "Kodik", translation: "Dub" });

    expect(pickPlaybackFallback([failed, sameHost, otherHost], failed, new Set([failed.url]))).toBe(otherHost);
  });

  it("does not read two edge nodes of one CDN as different routes", () => {
    // The shipped bug: Kodik listed a 720p whose URL its CDN answered with a 500, and the fallback
    // dropped to 360p on a neighbouring edge node because the hostname differed, while a working
    // 480p sat on the node that had just failed.
    const failed = link({ url: "https://p13.solodcdn.com/a/720.mp4:hls:manifest.m3u8", quality: "720p", playerName: "Kodik", translation: "Dub" });
    const sameCdn480 = link({ url: "https://p13.solodcdn.com/a/480.mp4:hls:manifest.m3u8", quality: "480p", playerName: "Kodik", translation: "Dub" });
    const sameCdn360 = link({ url: "https://p12.solodcdn.com/a/360.mp4:hls:manifest.m3u8", quality: "360p", playerName: "Kodik", translation: "Dub" });

    expect(pickPlaybackFallback([failed, sameCdn480, sameCdn360], failed, new Set([failed.url]))).toBe(sameCdn480);
  });

  it("tries a player not tried yet before another quality of one that already failed", () => {
    const kodik = link({ url: "https://cloud2.solodcdn.com/a/720.m3u8", quality: "720p", playerName: "Kodik", translation: "Dub" });
    const kodikLower = link({ url: "https://cloud2.solodcdn.com/a/480.m3u8", quality: "480p", playerName: "Kodik", translation: "Dub" });
    const aksor = link({ url: "https://old.tut-video.net/1080.mpd", type: "DIRECT_DASH", playerName: "Aksor", translation: "Dub" });
    const untried = link({ url: "https://cvh.test/embed", type: "EMBED", playerName: "CVH", translation: "Dub" });
    const list = [kodik, kodikLower, aksor, untried];

    expect(pickPlaybackFallback(list, aksor, new Set([kodik.url, aksor.url]))).toBe(untried);
    expect(pickPlaybackFallback(list, untried, new Set([kodik.url, aksor.url, untried.url]))).toBe(kodikLower);
  });

  it("never returns a URL that already failed", () => {
    const failed = link({ url: "https://edge-a.test/720.m3u8" });
    const previouslyFailed = link({ url: "https://edge-b.test/480.m3u8" });
    const remaining = link({ url: "https://edge-c.test/360.m3u8" });

    expect(pickPlaybackFallback(
      [failed, previouslyFailed, remaining],
      failed,
      new Set([failed.url, previouslyFailed.url]),
    )).toBe(remaining);
  });
});

describe("pickDefaultLink", () => {
  it("prefers a direct stream over an embed page", () => {
    const embed = link({ url: "embed", type: "EMBED" });
    const direct = link({ url: "direct", type: "DIRECT_MP4" });
    expect(pickDefaultLink([embed, direct])).toBe(direct);
  });

  it("returns undefined for an empty or missing list", () => {
    expect(pickDefaultLink([])).toBeUndefined();
    // Nothing but embeds is nothing playable - never a page to show instead.
    expect(pickDefaultLink([link({ url: "embed", type: "EMBED" })])).toBeUndefined();
    expect(pickDefaultLink(undefined)).toBeUndefined();
  });
});

describe("pickPreferredLink", () => {
  it("restores the provider and dub that were last watched", () => {
    expect(pickPreferredLink(episode, { translation: "Дублированная", playerName: "Alloha" })).toBe(alloha1440);
  });

  it("prefers a link matching both halves over one matching only the dub", () => {
    expect(pickPreferredLink(episode, { translation: "Дублированная", playerName: "Kodik" })).toBe(kodik720);
  });

  it("discards a saved choice for a retired player so source priority can take over", () => {
    expect(pickPreferredLink(episode, { translation: "Дублированная", playerName: "Sibnet" })).toBeUndefined();
    expect(pickPreferredLink(episode, { translation: "Дублированная", playerName: "CVH" })).toBeUndefined();
  });

  it("returns undefined when nothing matches, so the caller can use the default", () => {
    expect(pickPreferredLink(episode, { translation: "Someone Else", playerName: "Sibnet" })).toBeUndefined();
    expect(pickPreferredLink(episode, {})).toBeUndefined();
  });
});

describe("qualityOptions", () => {
  it("only lists renditions of the stream that is playing", () => {
    // The bug: Kodik's 720p used to show up while Alloha was playing, and picking it switched
    // provider without saying so.
    expect(qualityOptions(episode, alloha1440)).toEqual(["1440p", "360p"]);
    expect(qualityOptions(episode, kodik720)).toEqual(["720p", "480p"]);
  });

  it("sorts by resolution, highest first, rather than by the order the source returned", () => {
    expect(qualityOptions([alloha360, alloha1440], alloha1440)).toEqual(["1440p", "360p"]);
  });

  it("puts labels without a resolution last", () => {
    const auto = link({ url: "alloha/auto", playerName: "Alloha", translation: "Дублированная", quality: "auto" });
    expect(qualityOptions([alloha1440, auto, alloha360], alloha1440)).toEqual(["1440p", "360p", "auto"]);
  });
});

describe("pickLinkForQuality", () => {
  it("stays within the current provider and dub", () => {
    expect(pickLinkForQuality(episode, alloha1440, "360p")).toBe(alloha360);
    // 720p exists in the episode, but not for Alloha - so there is nothing to switch to.
    expect(pickLinkForQuality(episode, alloha1440, "720p")).toBeUndefined();
  });
});

describe("pickLinkForDimension", () => {
  it("keeps the other two dimensions where the combination exists", () => {
    expect(pickLinkForDimension(episode, kodik720, { playerName: "Alloha" })?.playerName).toBe("Alloha");
  });

  it("keeps the closest candidate when the exact combination does not exist", () => {
    // Switching to the AniLibria dub: only Alloha carries it, so the provider has to give.
    const next = pickLinkForDimension(episode, kodik720, { translation: "AniLibria" });
    expect(next).toBe(allohaOther);
  });

  it("returns undefined when nothing carries the requested value", () => {
    expect(pickLinkForDimension(episode, kodik720, { playerName: "Sibnet" })).toBeUndefined();
  });
});

describe("pickResolvedLink", () => {
  it("keeps the requested quality after an embed expands into renditions", () => {
    const requested = link({ url: "embed", type: "EMBED", playerName: "Alloha", quality: "1440p" });
    expect(pickResolvedLink([alloha360, alloha1440], requested)).toBe(alloha1440);
  });

  it("falls back to the default when the resolved set has no such rendition", () => {
    const requested = link({ url: "embed", type: "EMBED", playerName: "Alloha", quality: "2160p" });
    expect(pickResolvedLink([alloha360, alloha1440], requested)).toBe(alloha360);
  });
});

describe("audio tracks", () => {
  // One dub served as two streams that differ only in sound (Alloha's audio tracks).
  const first1080 = link({ url: "a/1080", playerName: "Alloha", translation: "AniLibria", quality: "1080p", audioTrack: "AniLibriaTV" });
  const first720 = link({ url: "a/720", playerName: "Alloha", translation: "AniLibria", quality: "720p", audioTrack: "AniLibriaTV" });
  const second1080 = link({ url: "b/1080", playerName: "Alloha", translation: "AniLibria", quality: "1080p", audioTrack: "AniLibriaTV 1" });
  const second720 = link({ url: "b/720", playerName: "Alloha", translation: "AniLibria", quality: "720p", audioTrack: "AniLibriaTV 1" });
  const tracks = [first1080, first720, second1080, second720, kodik720];

  it("lists the tracks of the current dub in the order they came", () => {
    expect(audioTrackOptions(tracks, first720)).toEqual(["AniLibriaTV", "AniLibriaTV 1"]);
    expect(audioTrackOptions(tracks, kodik720)).toEqual([]);
  });

  it("switches track in the quality playing now", () => {
    expect(pickLinkForAudioTrack(tracks, first720, "AniLibriaTV 1")).toBe(second720);
  });

  it("keeps the track when the quality changes", () => {
    expect(pickLinkForQuality(tracks, second720, "1080p")).toBe(second1080);
    expect(qualityOptions(tracks, second720)).toEqual(["1080p", "720p"]);
  });

  it("keeps the track through an embed resolving again", () => {
    const requested = link({ url: "embed", type: "EMBED", playerName: "Alloha", quality: "720p", audioTrack: "AniLibriaTV 1" });
    expect(pickResolvedLink([first1080, first720, second1080, second720], requested)).toBe(second720);
  });
});

describe("pickRefreshedLink", () => {
  it("finds the same provider, dub and quality under its new URL", () => {
    const fresh = episode.map((item) => ({ ...item, url: `${item.url}?token=new` }));
    expect(pickRefreshedLink(fresh, kodik480)?.url).toBe("kodik/480?token=new");
  });

  it("hands back the embed when the stream only exists behind one", () => {
    const embed = link({ url: "alloha/embed", type: "EMBED", playerName: "Alloha", translation: "AniLibria" });
    expect(pickRefreshedLink([kodik720, embed], allohaOther)).toBe(embed);
  });

  it("returns nothing when the dub is gone", () => {
    expect(pickRefreshedLink([kodik720], allohaOther)).toBeUndefined();
  });
});

describe("pickDataSaverLink", () => {
  const kodik360 = link({ url: "kodik/360", playerName: "Kodik", translation: "Дублированная", quality: "360p" });

  it("drops to the best quality at or under 480p of the same stream", () => {
    expect(pickDataSaverLink([kodik720, kodik360, kodik480, alloha360], kodik720)).toBe(kodik480);
    expect(pickDataSaverLink(episode, alloha1440)).toBe(alloha360);
  });

  it("takes the lowest when every rendition is taller", () => {
    const hd = link({ url: "a/1080", playerName: "A", quality: "1080p" });
    const sd = link({ url: "a/720", playerName: "A", quality: "720p" });
    expect(pickDataSaverLink([hd, sd], hd)).toBe(sd);
  });

  it("leaves a stream with a single or unnamed rendition alone", () => {
    const auto = link({ url: "b/auto", playerName: "B", quality: "auto" });
    expect(pickDataSaverLink([auto, link({ url: "b/480", playerName: "B", quality: "480p" })], auto)).toBe(auto);
    expect(pickDataSaverLink([allohaOther], allohaOther)).toBe(allohaOther);
  });
});

// An Aniyomi source (Anikoto) lists sub and dub as qualities of one server: the sound is only in
// the label. Issue 8: "watching in dub, the next episode goes back to sub".
describe("sub and dub in the quality label", () => {
  const sub1080 = link({ url: "a/sub/1080", playerName: "HD-1", quality: "HD-1 - Sub - 1080p" });
  const sub720 = link({ url: "a/sub/720", playerName: "HD-1", quality: "HD-1 - Sub - 720p" });
  const dub1080 = link({ url: "a/dub/1080", playerName: "HD-1", quality: "HD-1 - Dub - 1080p" });
  const dub720 = link({ url: "a/dub/720", playerName: "HD-1", quality: "HD-1 - Dub - 720p" });
  const otherDub = link({ url: "b/dub/1080", playerName: "VidCloud-1", quality: "VidCloud-1 - Dub - 1080p" });
  // The source lists its preferred sound first - sub - so with nothing saved that is what plays.
  const next = [sub1080, sub720, dub1080, dub720];

  it("names what a label says besides its resolution", () => {
    expect(qualityVariant("HD-1 - Dub - 1080p", "HD-1")).toBe("dub");
    expect(qualityVariant("HD-1 - Dub - 720p", "HD-1")).toBe("dub");
    expect(qualityVariant("HD-1 - Dub - 1080p")).toBe("hd-1 - dub");
    expect(qualityVariant("1080p")).toBeNull();
    expect(qualityVariant("1920x1080")).toBeNull();
    expect(qualityVariant("Dub 480")).toBe("dub");
    expect(qualityVariant(null)).toBeNull();
    // A server name with regex characters in it is taken out as plain text.
    expect(qualityVariant("Server (HD+) - Dub - 720p", "Server (HD+)")).toBe("dub");
  });

  it("starts the next episode on the dub that was picked", () => {
    const picked = pickPreferredLink(next, { playerName: "HD-1", variant: qualityVariant(dub720.quality, "HD-1") });
    expect(picked).toBe(dub1080);
  });

  it("without a saved variant the source's own order stays", () => {
    expect(pickPreferredLink(next, { playerName: "HD-1" })).toBe(sub1080);
  });

  it("keeps the dub on another server when the first has none this episode", () => {
    expect(pickPreferredLink([sub1080, otherDub], { playerName: "HD-1", variant: "dub" })).toBe(otherDub);
  });

  it("prefers the saved audio track", () => {
    const en = link({ url: "t/en", playerName: "P", audioTrack: "English", quality: "1080p" });
    const ja = link({ url: "t/ja", playerName: "P", audioTrack: "Japanese", quality: "1080p" });
    expect(pickPreferredLink([ja, en], { playerName: "P", audioTrack: "English" })).toBe(en);
  });

  it("data saver lowers the picture without changing the sound", () => {
    expect(pickDataSaverLink(next, dub1080, 720)).toBe(dub720);
    expect(pickDataSaverLink([sub720, dub1080, dub720], dub1080, 480)).toBe(dub720);
  });
});
