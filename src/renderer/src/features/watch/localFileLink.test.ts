import { describe, expect, it, vi } from "vitest";
import type { DownloadedEpisodeFile } from "@shared/types";
import { localFileLink } from "./localFileLink";

vi.mock("@/lib/hibiki", () => ({ downloadFileUrl: (path: string) => `file:${path}` }));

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
