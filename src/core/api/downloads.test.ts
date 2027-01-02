// HLS downloads whose sound is a separate stream, over a real migrated database (node:sqlite, as in
// repositories.test.ts) and in-memory files.
import { createHash } from "node:crypto";
import { readdirSync, readFileSync } from "node:fs";
import { DatabaseSync, type SQLInputValue } from "node:sqlite";
import { fileURLToPath } from "node:url";
import { drizzle } from "drizzle-orm/sqlite-proxy";
import { afterEach, describe, expect, it, vi } from "vitest";
import * as schema from "../db/schema";
import { applyMigrations, type MigrationJournal } from "../db/migrate";
import { setNetworkConfig } from "../networkConfig";
import { getPlatform, installPlatform } from "../platform";
import type { Platform } from "../../platform/types";
import type { DownloadProgress, PlayerLink } from "@shared/types";
import type { ExtensionRuntime } from "../extensions/runtime";
import { createDownloadsApi, episodeFileTag } from "./downloads";
import { recordDownloadedEpisode } from "../offlineCache";

vi.mock("../logger", () => ({ logger: { debug: vi.fn(), info: vi.fn(), warn: vi.fn(), error: vi.fn() } }));

const migrationsDir = fileURLToPath(new URL("../db/migrations", import.meta.url));
const journal = JSON.parse(readFileSync(`${migrationsDir}/meta/_journal.json`, "utf-8")) as MigrationJournal;
const sqlByTag = Object.fromEntries(
  readdirSync(migrationsDir).filter((name) => name.endsWith(".sql")).map((name) => [name.replace(/\.sql$/, ""), readFileSync(`${migrationsDir}/${name}`, "utf-8")]),
);

/** The name a download's files share, before their extensions. */
const stem = (r: { sourceId: string; animeId: string; episodeId: string; episodeLabel: string }) => `${r.episodeLabel} [${episodeFileTag(r)}]`;

const request = { sourceId: "src", animeId: "a1", groupId: "g1", episodeId: "e1", episodeNumber: 1, episodeLabel: "Episode 1", animeTitle: "Title" };

/** A downloads API over a fresh database whose links are all `link`, with `remote` answering every
 * URL (`gate`, when given, holds each segment fetch until it resolves); every event is collected. */
async function setup(link: PlayerLink, remote: Record<string, string>, gate?: Promise<void>, linksGate?: Promise<void>) {
  const sqlite = new DatabaseSync(":memory:");
  const values = (sql: string, params: unknown[]) => sqlite.prepare(sql).all(...(params as SQLInputValue[])).map((row) => Object.values(row));
  const db = drizzle(async (sql, params, method) => {
    if (method === "run") {
      sqlite.prepare(sql).run(...(params as SQLInputValue[]));
      return { rows: [] };
    }
    const rows = values(sql, params);
    return { rows: method === "get" ? (rows[0] as unknown as unknown[]) : rows };
  }, { schema });
  await applyMigrations(journal, sqlByTag, {
    exec: async (sql) => void sqlite.exec(sql),
    values: async (sql) => values(sql, []),
  }, async (text) => createHash("sha256").update(text).digest("hex"));

  const files = new Map<string, string>();
  const requested: { url: string; headers?: Record<string, string> }[] = [];
  const body = (url: string) => {
    if (!(url in remote)) throw new Error(`HTTP 404`);
    return remote[url];
  };
  const events: DownloadProgress[] = [];
  const listeners = new Set<(progress: DownloadProgress) => void>();
  installPlatform({
    db: { get: () => db },
    paths: { downloads: "dl" },
    files: {
      join: (...parts: string[]) => parts.join("/"),
      mkdir: async () => {},
      stat: async (path: string) => (files.has(path) ? { size: files.get(path)!.length } : null),
      writeText: async (path: string, text: string) => void files.set(path, text),
      remove: async (path: string) => void files.delete(path),
    },
    http: { request: async ({ url }: { url: string }) => ({ status: 200, body: body(url) }) },
    downloads: {
      fetchToFile: async ({ url, headers, filePath, append, signal }: { url: string; headers?: Record<string, string>; filePath: string; append: boolean; signal?: AbortSignal }) => {
        requested.push({ url, headers });
        if (gate) {
          const aborted = () => Object.assign(new Error("aborted"), { name: "AbortError" });
          if (signal?.aborted) throw aborted();
          await Promise.race([gate, new Promise((_, reject) => signal?.addEventListener("abort", () => reject(aborted())))]);
        }
        const data = body(url);
        files.set(filePath, (append ? files.get(filePath) ?? "" : "") + data);
        return { status: 200, headers: {}, bytesWritten: data.length };
      },
    },
    events: { emit: (_channel: string, progress: DownloadProgress) => { events.push(progress); for (const listener of listeners) listener(progress); } },
  } as unknown as Platform);

  const runtime = {
    getPlayerLinks: async () => {
      await linksGate;
      return [link];
    },
    getById: async () => null,
    getPlaybackGroups: async () => [],
  } as unknown as ExtensionRuntime;
  const api = createDownloadsApi(runtime);
  /** The first event among `statuses` for this title's episode. */
  const settled = (animeId: string, statuses = ["done", "error", "unsupported", "cancelled"]) =>
    new Promise<DownloadProgress>((resolve) => {
      const listener = (progress: DownloadProgress) => {
        if (progress.animeId !== animeId || !statuses.includes(progress.status)) return;
        listeners.delete(listener);
        resolve(progress);
      };
      listeners.add(listener);
    });
  return { api, files, requested, events, settled };
}

/** Downloads one episode whose link is `link`, with `remote` answering every URL; resolves with the files written. */
async function download(link: PlayerLink, remote: Record<string, string>) {
  const { api, files, requested, settled } = await setup(link, remote);
  const done = settled(request.animeId);
  await api.start(request);
  const result = await done;
  return { result, files, requested, api };
}

describe("HLS downloads with separate audio", () => {
  it("save the link's audio stream into a file of its own and record it", async () => {
    const link: PlayerLink = {
      url: "https://cdn.test/v/video.m3u8",
      type: "DIRECT_HLS",
      headers: { Referer: "https://site.test/" },
      audioUrl: "https://cdn.test/a/audio.m3u8",
      audioHeaders: { Referer: "https://audio.test/" },
    };
    const { result, files, requested, api } = await download(link, {
      "https://cdn.test/v/video.m3u8": "#EXTM3U\n#EXTINF:4,\nv1.ts\n#EXTINF:3,\nv2.ts\n#EXT-X-ENDLIST\n",
      "https://cdn.test/v/v1.ts": "V1",
      "https://cdn.test/v/v2.ts": "V2",
      "https://cdn.test/a/audio.m3u8": "#EXTM3U\n#EXTINF:4,\na1.aac\n#EXTINF:3,\na2.aac\n#EXT-X-ENDLIST\n",
      "https://cdn.test/a/a1.aac": "A1",
      "https://cdn.test/a/a2.aac": "A2",
    });
    expect(result).toEqual({ sourceId: "src", animeId: "a1", episodeId: "e1", status: "done", filePath: `dl/Title/${stem(request)}.ts` });
    expect(files.get(`dl/Title/${stem(request)}.ts`)).toBe("V1V2");
    expect(files.get(`dl/Title/${stem(request)}.audio.aac`)).toBe("A1A2");
    expect(requested.find((r) => r.url.endsWith("a1.aac"))?.headers).toEqual({ Referer: "https://audio.test/" });
    expect(await api.getForEpisode("src", "a1", "e1")).toEqual({
      filePath: `dl/Title/${stem(request)}.ts`,
      durationMs: 7000,
      quality: null,
      subtitles: [],
      parts: { audio: `dl/Title/${stem(request)}.audio.aac` },
    });
    expect((await api.list())[0].fileSizeBytes).toBe(8);

    await api.remove("src", "a1", "e1");
    expect(files.size).toBe(0);
  });

  it("say so when a file the episode needs is gone from the disk, without dropping the record", async () => {
    const { files, api } = await download({ url: "https://cdn.test/ep.mp4", type: "DIRECT_MP4" }, { "https://cdn.test/ep.mp4": "video" });
    expect((await api.getForEpisode("src", "a1", "e1"))?.missing).toBeUndefined();
    files.clear();
    expect(await api.getForEpisode("src", "a1", "e1")).toMatchObject({ missing: true });
    expect(await api.list()).toHaveLength(1);
  });

  it("take the audio rendition of a master playlist and the init segments of fMP4 streams", async () => {
    const { result, files, api } = await download({ url: "https://cdn.test/master.m3u8", type: "DIRECT_HLS" }, {
      "https://cdn.test/master.m3u8": [
        "#EXTM3U",
        '#EXT-X-MEDIA:TYPE=AUDIO,GROUP-ID="aud",NAME="English",DEFAULT=NO,URI="audio/en.m3u8"',
        '#EXT-X-MEDIA:TYPE=AUDIO,GROUP-ID="aud",NAME="Japanese",DEFAULT=YES,URI="audio/ja.m3u8"',
        '#EXT-X-STREAM-INF:BANDWIDTH=1000,AUDIO="aud"',
        "video/720.m3u8",
        "",
      ].join("\n"),
      "https://cdn.test/video/720.m3u8": '#EXTM3U\n#EXT-X-MAP:URI="init.mp4"\n#EXTINF:5,\n1.m4s\n#EXTINF:5,\n2.m4s\n#EXT-X-ENDLIST\n',
      "https://cdn.test/video/init.mp4": "VI",
      "https://cdn.test/video/1.m4s": "V1",
      "https://cdn.test/video/2.m4s": "V2",
      "https://cdn.test/audio/ja.m3u8": '#EXTM3U\n#EXT-X-MAP:URI="init.mp4"\n#EXTINF:10,\n1.m4s\n#EXT-X-ENDLIST\n',
      "https://cdn.test/audio/init.mp4": "AI",
      "https://cdn.test/audio/1.m4s": "A1",
    });
    expect(result.status).toBe("done");
    expect(Object.fromEntries(files)).toEqual({
      [`dl/Title/${stem(request)}.m4s`]: "V1V2",
      [`dl/Title/${stem(request)}.init.mp4`]: "VI",
      [`dl/Title/${stem(request)}.audio.m4s`]: "A1",
      [`dl/Title/${stem(request)}.audio.init.mp4`]: "AI",
    });
    expect((await api.getForEpisode("src", "a1", "e1"))?.parts).toEqual({
      videoInit: `dl/Title/${stem(request)}.init.mp4`,
      audio: `dl/Title/${stem(request)}.audio.m4s`,
      audioInit: `dl/Title/${stem(request)}.audio.init.mp4`,
    });
  });
});

describe("downloads of two titles with the same episode id", () => {
  const link: PlayerLink = { url: "https://cdn.test/v.m3u8", type: "DIRECT_HLS" };
  const remote = { "https://cdn.test/v.m3u8": "#EXTM3U\n#EXTINF:4,\n1.ts\n#EXT-X-ENDLIST\n", "https://cdn.test/1.ts": "V1" };
  // Some sources number episodes "1", "2"... in every title.
  const first = { ...request, animeId: "a1", episodeId: "1", animeTitle: "First" };
  const second = { ...request, animeId: "a2", episodeId: "1", animeTitle: "Second" };

  it("both run, each into its own title's files and record", async () => {
    const { api, files, settled } = await setup(link, remote);
    const done = Promise.all([settled("a1"), settled("a2")]);
    await api.start(first);
    await api.start(second);
    expect((await done).map((progress) => [progress.animeId, progress.status])).toEqual([["a1", "done"], ["a2", "done"]]);
    expect(files.get(`dl/First/${stem(first)}.ts`)).toBe("V1");
    expect(files.get(`dl/Second/${stem(second)}.ts`)).toBe("V1");
    expect((await api.list()).map((row) => row.animeId).sort()).toEqual(["a1", "a2"]);
  });

  it("cancelling one leaves the other running", async () => {
    let release!: () => void;
    const { api, files, settled } = await setup(link, remote, new Promise<void>((resolve) => { release = resolve; }));
    const running = Promise.all([settled("a1", ["downloading"]), settled("a2", ["downloading"])]);
    const results = Promise.all([settled("a1"), settled("a2")]);
    await api.start(first);
    await api.start(second);
    await running;
    expect((await api.active()).map((entry) => [entry.animeId, entry.status, entry.animeTitle])).toEqual([
      ["a1", "downloading", "First"],
      ["a2", "downloading", "Second"],
    ]);
    await api.cancel(first.sourceId, first.animeId, first.episodeId);
    release();
    expect((await results).map((progress) => [progress.animeId, progress.status])).toEqual([["a1", "cancelled"], ["a2", "done"]]);
    expect(files.has(`dl/First/${stem(first)}.ts`)).toBe(false);
    expect(files.get(`dl/Second/${stem(second)}.ts`)).toBe("V1");
    expect(await api.active()).toEqual([]);
  });
});

describe("download files and their cleanup", () => {
  const link: PlayerLink = { url: "https://cdn.test/v.m3u8", type: "DIRECT_HLS" };
  const remote = { "https://cdn.test/v.m3u8": "#EXTM3U\n#EXTINF:4,\n1.ts\n#EXTINF:4,\n2.ts\n#EXT-X-ENDLIST\n", "https://cdn.test/1.ts": "V1", "https://cdn.test/2.ts": "V2" };

  it("gives the same episode in two dubs, labelled alike, files of their own", async () => {
    const { api, files, settled } = await setup(link, remote);
    const dubA = { ...request, groupId: "dub-a", episodeId: "a-1" };
    const dubB = { ...request, groupId: "dub-b", episodeId: "b-1" };
    const first = settled("a1");
    await api.start(dubA);
    expect((await first).status).toBe("done");
    const second = settled("a1");
    await api.start(dubB);
    expect((await second).status).toBe("done");
    expect(files.get(`dl/Title/${stem(dubA)}.ts`)).toBe("V1V2");
    expect(files.get(`dl/Title/${stem(dubB)}.ts`)).toBe("V1V2");
    await api.remove(dubA.sourceId, dubA.animeId, dubA.episodeId);
    expect(files.has(`dl/Title/${stem(dubA)}.ts`)).toBe(false);
    expect(files.get(`dl/Title/${stem(dubB)}.ts`)).toBe("V1V2");
  });

  it("keeps a file an older download shares with another episode when one of them is removed", async () => {
    const { api, files } = await setup(link, remote);
    files.set("dl/Title/Episode 1.ts", "OLD");
    const row = { sourceId: "src", animeId: "a1", groupId: "g", episodeNumber: 1, episodeLabel: "Episode 1", filePath: "dl/Title/Episode 1.ts", fileSizeBytes: 3, durationMs: null, quality: null, subtitles: [], parts: {} };
    await recordDownloadedEpisode({ ...row, episodeId: "x" });
    await recordDownloadedEpisode({ ...row, episodeId: "y" });
    await api.remove("src", "a1", "x");
    expect(files.get("dl/Title/Episode 1.ts")).toBe("OLD");
    await api.remove("src", "a1", "y");
    expect(files.has("dl/Title/Episode 1.ts")).toBe(false);
  });

  it("removes what a failed download wrote", async () => {
    const { api, files, settled } = await setup(link, { ...remote, "https://cdn.test/2.ts": undefined as unknown as string });
    const result = settled("a1");
    await api.start(request);
    expect((await result).status).toBe("error");
    expect([...files.keys()]).toEqual([]);
    expect(await api.active()).toEqual([]);
  });

  it("drops a download cancelled while its links were on their way", async () => {
    let release!: () => void;
    const { api, files, events } = await setup(link, remote, undefined, new Promise<void>((resolve) => { release = resolve; }));
    await api.start(request);
    await vi.waitFor(async () => expect((await api.active()).map((entry) => entry.status)).toEqual(["downloading"]));
    await api.start(request);
    await api.cancel(request.sourceId, request.animeId, request.episodeId);
    release();
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(events.map((event) => event.status)).toEqual(["queued", "cancelled"]);
    expect([...files.keys()]).toEqual([]);
    expect(await api.list()).toEqual([]);
  });

  it("keeps a download paused while its links were on their way, for a resume to start", async () => {
    let release!: () => void;
    const { api, files, settled } = await setup(link, remote, undefined, new Promise<void>((resolve) => { release = resolve; }));
    await api.start(request);
    await api.pause(request.sourceId, request.animeId, request.episodeId);
    const paused = settled("a1", ["paused"]);
    release();
    expect((await paused).percent).toBe(0);
    expect([...files.keys()]).toEqual([]);
    const done = settled("a1");
    await api.resume(request.sourceId, request.animeId, request.episodeId);
    expect((await done).status).toBe("done");
  });
});

describe("downloads that wait for something besides their turn", () => {
  const hls = { url: "https://cdn.test/v.m3u8", type: "DIRECT_HLS" } as PlayerLink;
  const remote = { "https://cdn.test/v.m3u8": "#EXTM3U\n#EXTINF:4,\n1.ts\n#EXTINF:4,\n2.ts\n#EXT-X-ENDLIST\n", "https://cdn.test/1.ts": "V1", "https://cdn.test/2.ts": "V2" };
  const nowhere = { downloadsWaitForWifi: false, downloadsYield: false };
  const hold = () => { let release!: () => void; const gate = new Promise<void>((resolve) => { release = resolve; }); return { gate, release }; };
  const at = [request.sourceId, request.animeId, request.episodeId] as const;
  afterEach(() => setNetworkConfig(nowhere));

  it("keeps a partial HLS download and refuses to append from a changed playlist", async () => {
    const responses = { ...remote };
    const { api, files, settled } = await setup(hls, responses);
    const transport = getPlatform().downloads;
    const fetch = transport.fetchToFile.bind(transport);
    const transfer = vi.spyOn(transport, "fetchToFile").mockImplementation(async (req) => {
      if (req.url.endsWith("/2.ts")) throw new Error("network connection lost");
      return fetch(req);
    });
    const paused = settled("a1", ["paused"]);
    await api.start(request);
    expect(await paused).toMatchObject({ percent: 50 });
    expect([...files.values()]).toEqual(["V1"]);
    responses["https://cdn.test/v.m3u8"] = responses["https://cdn.test/v.m3u8"].replace("1.ts", "replacement.ts");
    transfer.mockClear();
    const changed = settled("a1", ["paused"]);
    await api.resume(...at);
    expect(await changed).toMatchObject({ playlistChanged: true, percent: 50 });
    expect(transfer).not.toHaveBeenCalled();
    expect([...files.values()]).toEqual(["V1"]);
    await api.cancel(...at);
    expect(files.size).toBe(0);
  });

  it("continues a partial HLS download when only the host and the signature of its segments changed", async () => {
    const playlist = (host: string, sign: string) => `#EXTM3U\n#EXTINF:4,\n${host}/1.ts?sign=${sign}\n#EXTINF:4,\n${host}/2.ts?sign=${sign}\n#EXT-X-ENDLIST\n`;
    const responses = { [hls.url]: playlist("https://a.test", "old"), "https://a.test/1.ts?sign=old": "V1", "https://b.test/2.ts?sign=new": "V2" };
    const { api, files, settled } = await setup(hls, responses);
    const transport = getPlatform().downloads;
    const fetch = transport.fetchToFile.bind(transport);
    vi.spyOn(transport, "fetchToFile").mockImplementation(async (req) => {
      if (req.url.includes("sign=old") && req.url.includes("/2.ts")) throw new Error("network connection lost");
      return fetch(req);
    });
    const paused = settled("a1", ["paused"]);
    await api.start(request);
    expect(await paused).toMatchObject({ percent: 50 });
    responses[hls.url] = playlist("https://b.test", "new");
    const done = settled("a1");
    await api.resume(...at);
    expect((await done).status).toBe("done");
    expect([...files.values()]).toEqual(["V1V2"]);
  });

  it("reports missing subtitles and retries only the failed track", async () => {
    const good = "https://cdn.test/en.vtt";
    const failed = "https://cdn.test/ru.vtt";
    const vtt = "WEBVTT\n\n00:00:00.000 --> 00:00:01.000\nHello\n";
    const remote = { [good]: vtt, "https://cdn.test/video.mp4": "video" };
    const { api, files, settled } = await setup({
      type: "DIRECT_MP4", url: "https://cdn.test/video.mp4",
      subtitles: [{ url: good, label: "EN" }, { url: failed, label: "RU" }],
    }, remote);
    const http = vi.spyOn(getPlatform().http, "request");
    const video = vi.spyOn(getPlatform().downloads, "fetchToFile");
    const outcome = settled("a1");
    await api.start(request);
    expect(await outcome).toMatchObject({ status: "done", missingSubtitles: ["RU"] });
    expect(await api.list()).toEqual([expect.objectContaining({ missingSubtitles: ["RU"] })]);
    Object.assign(remote, { [failed]: vtt });
    http.mockClear();
    video.mockClear();
    expect(await api.retrySubtitles({ sourceId: request.sourceId, animeId: request.animeId, episodeId: request.episodeId })).toBe(true);
    expect(http).toHaveBeenCalledOnce();
    expect(video).not.toHaveBeenCalled();
    expect([...files.keys()].filter((name) => name.endsWith(".vtt"))).toHaveLength(2);
    expect((await api.list())[0]?.missingSubtitles).toBeUndefined();
  });

  it("keeps the completed MP4 when resuming interrupted subtitles", async () => {
    const subtitles = hold();
    const url = "https://cdn.test/sub.vtt";
    const { api, files, settled } = await setup(
      { type: "DIRECT_MP4", url: "https://cdn.test/video.mp4", subtitles: [{ url }] },
      { [url]: "WEBVTT\n\n00:00:00.000 --> 00:00:01.000\nHello\n" },
    );
    vi.spyOn(getPlatform().downloads, "fetchToFile").mockImplementation(async (req) => {
      if (req.headers?.Range === "bytes=5-") throw new Error("HTTP 416");
      if (typeof req.append === "function") req.append({ status: 200, headers: { "accept-ranges": ["bytes"] } });
      files.set(req.filePath, "video");
      req.onProgress?.(5, 5);
      return { status: 200, headers: {}, bytesWritten: 5 };
    });
    vi.spyOn(getPlatform().http, "request").mockImplementationOnce(({ signal }) => new Promise((_, reject) => {
      signal?.addEventListener("abort", () => reject(new DOMException("Paused", "AbortError")));
      subtitles.release();
    }));
    await api.start(request);
    await subtitles.gate;
    const paused = settled("a1", ["paused"]);
    await api.pause(...at);
    await paused;
    const outcome = settled("a1");
    await api.resume(...at);
    const result = await outcome;
    expect({ result, files: [...files.values()] }).toMatchObject({ result: { status: "done" }, files: expect.arrayContaining(["video"]) });
  });

  it("honours cancel while the episode folder is being created", async () => {
    const folder = hold();
    const entered = hold();
    const { api, settled, files } = await setup(hls, remote);
    vi.spyOn(getPlatform().files, "mkdir").mockImplementationOnce(() => {
      entered.release();
      return folder.gate;
    });
    const outcome = settled("a1");
    await api.start(request);
    await entered.gate;
    await api.cancel(...at);
    folder.release();
    expect((await outcome).status).toBe("cancelled");
    expect(files.size).toBe(0);
  });

  it("honours resume before the source returns its links", async () => {
    const links = hold();
    const { api, settled } = await setup(hls, remote, undefined, links.gate);
    await api.start(request);
    await api.pause(...at);
    expect(await api.active()).toMatchObject([{ status: "paused" }]);
    await api.resume(...at);
    const outcome = settled("a1", ["paused", "done", "error"]);
    links.release();
    expect((await outcome).status).toBe("done");
  });

  it("begin once there is Wi-Fi", async () => {
    setNetworkConfig({ downloadsWaitForWifi: true });
    const { api, events, requested, settled } = await setup(hls, remote);
    await api.start(request);
    expect(events).toEqual([expect.objectContaining({ status: "queued", waiting: "wifi" })]);
    expect(await api.active()).toMatchObject([{ status: "queued", waiting: "wifi" }]);
    expect(requested).toEqual([]);
    const done = settled("a1");
    setNetworkConfig({ downloadsWaitForWifi: false });
    expect((await done).status).toBe("done");
  });

  it("begin without it when told to, before or while waiting", async () => {
    setNetworkConfig({ downloadsWaitForWifi: true });
    const { api, settled } = await setup(hls, remote);
    const first = settled("a1");
    await api.start({ ...request, anyNetwork: true });
    expect((await first).status).toBe("done");
    await api.start({ ...request, animeId: "a2" });
    const second = settled("a2");
    await api.resume(request.sourceId, "a2", request.episodeId);
    expect((await second).status).toBe("done");
  });

  it("stop when Wi-Fi goes and go on from there when it is back", async () => {
    const { gate, release } = hold();
    const { api, files, events, settled } = await setup(hls, remote, gate);
    const downloading = settled("a1", ["downloading"]);
    await api.start(request);
    await downloading;
    const queued = settled("a1", ["queued"]);
    setNetworkConfig({ downloadsWaitForWifi: true });
    expect(await queued).toMatchObject({ waiting: "wifi", percent: 0 });
    expect(events.some((event) => event.status === "paused")).toBe(false);
    release();
    const done = settled("a1");
    setNetworkConfig({ downloadsWaitForWifi: false });
    expect((await done).status).toBe("done");
    expect(files.get(`dl/Title/${stem(request)}.ts`)).toBe("V1V2");
  });

  it("step aside for the player, but not a file that would start over", async () => {
    const { gate, release } = hold();
    const stream = await setup(hls, remote, gate);
    const begun = stream.settled("a1", ["downloading"]);
    await stream.api.start(request);
    await begun;
    const queued = stream.settled("a1", ["queued"]);
    setNetworkConfig({ downloadsYield: true });
    expect((await queued).waiting).toBe("player");
    release();
    const done = stream.settled("a1");
    setNetworkConfig({ downloadsYield: false });
    expect((await done).status).toBe("done");

    const second = hold();
    const file = await setup({ url: "https://cdn.test/v.mp4", type: "DIRECT_MP4" }, { "https://cdn.test/v.mp4": "video" }, second.gate);
    const started = file.settled("a1", ["downloading"]);
    await file.api.start(request);
    await started;
    const fileDone = file.settled("a1");
    setNetworkConfig({ downloadsYield: true });
    second.release();
    expect((await fileDone).status).toBe("done");
    expect(file.requested).toHaveLength(1);
  });

  it("stay paused when paused by hand", async () => {
    const { gate } = hold();
    const { api, settled } = await setup(hls, remote, gate);
    const downloading = settled("a1", ["downloading"]);
    await api.start(request);
    await downloading;
    const paused = settled("a1", ["paused"]);
    setNetworkConfig({ downloadsWaitForWifi: true });
    await api.pause(...at);
    await paused;
    setNetworkConfig({ downloadsWaitForWifi: false });
    expect(await api.active()).toMatchObject([{ status: "paused" }]);
    await api.cancel(...at);
  });
});
