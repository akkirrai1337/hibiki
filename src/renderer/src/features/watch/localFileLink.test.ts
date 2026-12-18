import { beforeEach, describe, expect, it, vi } from "vitest";
import type { DownloadedEpisodeFile } from "@shared/types";
import { localFileLink, openLocalFile } from "./localFileLink";

vi.mock("@/lib/hibiki", () => ({ downloadFileUrl: (path: string) => `file:${path}` }));
vi.mock("@/lib/log", () => ({ log: { info: vi.fn() } }));
const find = vi.hoisted(() => vi.fn());
vi.mock("./localSegments", () => ({ findLocalSegments: find }));

const file = (overrides: Partial<DownloadedEpisodeFile>): DownloadedEpisodeFile => ({
  filePath: "ep.mp4", durationMs: 90_500, quality: "720p", subtitles: [], parts: {}, ...overrides,
}) as DownloadedEpisodeFile;

const playlistText = (url: string) => decodeURIComponent(escape(atob(url.replace("data:application/vnd.apple.mpegurl;base64,", ""))));

describe("localFileLink", () => {
  it("hands an MP4 to the element as it is, with its saved subtitles", () => {
    const link = localFileLink(file({ subtitles: [{ filePath: "ep.ru.vtt", label: "RU", language: "ru" }] as never }));
    expect(link).toEqual({ url: "file:ep.mp4", type: "DIRECT_MP4", quality: "720p", subtitles: [{ url: "file:ep.ru.vtt", label: "RU", language: "ru" }] });
  });

  it("wraps a TS file in a one-segment HLS playlist of its real length", () => {
    const link = localFileLink(file({ filePath: "ep.ts" }));
    expect(link.type).toBe("DIRECT_HLS");
    const text = playlistText(link.url);
    expect(text).toContain("#EXT-X-VERSION:3");
    expect(text).toContain("#EXT-X-TARGETDURATION:91");
    expect(text).toContain("#EXTINF:91,\nfile:ep.ts\n#EXT-X-ENDLIST");
    expect(text).not.toContain("#EXT-X-MAP");
    expect(link.audioUrl).toBeUndefined();
  });

  it("puts fMP4 parts behind their init segment and pairs a separate audio track", () => {
    const link = localFileLink(file({ filePath: "v.m4s", durationMs: null, parts: { videoInit: "v-init.mp4", audio: "a.m4s", audioInit: "a-init.mp4" } as never }));
    const video = playlistText(link.url);
    expect(video).toContain("#EXT-X-VERSION:6");
    expect(video).toContain('#EXT-X-MAP:URI="file:v-init.mp4"');
    expect(video).toContain("#EXT-X-TARGETDURATION:100000");
    expect(playlistText(link.audioUrl!)).toContain('#EXT-X-MAP:URI="file:a-init.mp4"\n#EXTINF:100000,\nfile:a.m4s');
  });
});

describe("openLocalFile", () => {
  beforeEach(() => { find.mockReset(); });

  it("lists the pieces found in a TS file as byte ranges of it", async () => {
    find.mockResolvedValue([{ offset: 0, length: 1000, durationSeconds: 20.02 }, { offset: 1000, length: 500, durationSeconds: 9.5 }]);
    const text = playlistText((await openLocalFile(file({ filePath: "ep.ts" }))).url);
    expect(find).toHaveBeenCalledWith("file:ep.ts", 90_500);
    expect(text).toContain("#EXT-X-VERSION:4");
    expect(text).toContain("#EXT-X-TARGETDURATION:21");
    expect(text).toContain("#EXTINF:20.02000,\n#EXT-X-BYTERANGE:1000@0\nfile:ep.ts\n#EXTINF:9.50000,\n#EXT-X-BYTERANGE:500@1000\nfile:ep.ts\n#EXT-X-ENDLIST");
  });

  it("plays the file whole when it can't be split", async () => {
    const whole = localFileLink(file({ filePath: "ep.ts" }));
    find.mockResolvedValue(null);
    expect(await openLocalFile(file({ filePath: "ep.ts" }))).toEqual(whole);
    find.mockRejectedValue(new Error("no byte ranges"));
    expect(await openLocalFile(file({ filePath: "ep.ts" }))).toEqual(whole);
  });

  it("doesn't look into other files, or one of unknown length", async () => {
    await openLocalFile(file({}));
    await openLocalFile(file({ filePath: "v.m4s" }));
    await openLocalFile(file({ filePath: "ep.ts", durationMs: null }));
    expect(find).not.toHaveBeenCalled();
  });
});
