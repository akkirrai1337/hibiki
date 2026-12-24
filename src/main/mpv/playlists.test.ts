import { describe, expect, it } from "vitest";
import { heightsOf, isPlaylist, onlyFile, rewritePlaylist } from "./playlists";

const base = "https://cdn.test/a/b/720.mp4:hls:manifest.m3u8?token=1";
const rewrite = (text: string, maxHeight = 0) => rewritePlaylist(text, base, maxHeight, (url, kind) => `${kind}<${url}>`);

const master = `#EXTM3U
#EXT-X-MEDIA:TYPE=AUDIO,GROUP-ID="hi",NAME="Dub",URI="hi/dub.m3u8"
#EXT-X-MEDIA:TYPE=AUDIO,GROUP-ID="lo",NAME="Dub",URI="lo/dub.m3u8"
#EXT-X-MEDIA:TYPE=SUBTITLES,GROUP-ID="s",NAME="Subs",URI="subs.m3u8"
#EXT-X-STREAM-INF:BANDWIDTH=900000,RESOLUTION=854x480,CODECS="avc1.4d401f,mp4a.40.2",AUDIO="lo"
480.m3u8
#EXT-X-STREAM-INF:BANDWIDTH=5000000,RESOLUTION=1920x1080,CODECS="avc1.640028,mp4a.40.2",AUDIO="hi"
1080.m3u8
#EXT-X-STREAM-INF:BANDWIDTH=2500000,RESOLUTION=1920x1080,CODECS="hvc1.1.6.L120,mp4a.40.2",AUDIO="hi"
1080-hevc.m3u8
#EXT-X-STREAM-INF:BANDWIDTH=64000,CODECS="mp4a.40.2",AUDIO="lo"
sound.m3u8`;

describe("playlists for mpv", () => {
  it("gives segments, keys and maps addresses of the server", () => {
    const out = rewrite('#EXTM3U\r\n#EXT-X-KEY:METHOD=AES-128,URI="/key?x=1",IV=0x1\n#EXT-X-KEY:METHOD=SAMPLE-AES,URI="skd://k"\n#EXT-X-MAP:URI="init.mp4"\n#EXTINF:6,\n./seg-1.ts\n#EXTINF:6,\n//other.test/2.ts\n#EXTINF:6,\nhttp://third.test/3.ts\n');
    expect(out).toContain('URI="segment<https://cdn.test/key?x=1>",IV=0x1');
    expect(out).toContain('URI="skd://k"');
    expect(out).toContain('URI="segment<https://cdn.test/a/b/init.mp4>"');
    expect(out).toContain("\nsegment<https://cdn.test/a/b/seg-1.ts>\n");
    expect(out).toContain("\nsegment<https://other.test/2.ts>\n");
    expect(out).toContain("\nsegment<http://third.test/3.ts>");
  });

  it("leaves one rendition, the best under the limit, with its own sound", () => {
    const best = rewrite(master);
    expect(best).toContain("playlist<https://cdn.test/a/b/1080-hevc.m3u8>");
    expect(best.match(/#EXT-X-STREAM-INF/g)).toHaveLength(1);
    expect(best).toContain("hi/dub.m3u8");
    expect(best).not.toContain("lo/dub.m3u8");
    expect(best).not.toContain("subs.m3u8");
    expect(rewrite(master, 720)).toContain("/480.m3u8>");
    // Every one taller: the lowest.
    expect(rewrite(master, 360)).toContain("/480.m3u8>");
  });

  it("goes by bitrate where the height is not told", () => {
    const text = "#EXTM3U\n#EXT-X-STREAM-INF:BANDWIDTH=1\nlow.m3u8\n#EXT-X-STREAM-INF:BANDWIDTH=9\nhigh.m3u8\n";
    expect(rewrite(text)).toContain("high.m3u8");
    expect(rewrite(text, 480)).toContain("low.m3u8");
  });

  it("tells a playlist from an error page, and one that is only a file", () => {
    expect(isPlaylist("\uFEFF#EXTM3U\n")).toBe(true);
    expect(isPlaylist("<html>")).toBe(false);
    const one = "#EXTM3U\n#EXTINF:1483,\nhibiki-download://local/a.ts\n#EXT-X-ENDLIST\n";
    expect(onlyFile(one)).toBe("hibiki-download://local/a.ts");
    expect(onlyFile(one.replace("#EXTINF", '#EXT-X-MAP:URI="i.mp4"\n#EXTINF'))).toBeNull();
    expect(onlyFile(one.replace("#EXT-X-ENDLIST", "#EXTINF:5,\nhibiki-download://local/b.ts"))).toBeNull();
  });
});

it("tells the heights of a master playlist and the one it leaves", () => {
  const master = "#EXTM3U\n#EXT-X-STREAM-INF:BANDWIDTH=1,RESOLUTION=1920x1080\na\n#EXT-X-STREAM-INF:BANDWIDTH=1,RESOLUTION=1280x720\nb\n";
  expect(heightsOf(master, 0)).toEqual({ heights: [1080, 720], height: 1080 });
  expect(heightsOf(master, 800)?.height).toBe(720);
  expect(heightsOf("#EXTM3U\n#EXTINF:6,\n1.ts\n", 0)).toBeNull();
});
