// Every extension of the default APK repository through the desktop host, the way the app uses one:
// install -> catalogue -> a title -> its groups (lazily, then one group's episodes) -> an episode's
// links. Writes what each step gave, or how it failed, to .tmp/apk-sweep.json, so a run can be read
// for what is broken on the app's side and what is the site's. Live network and slow (minutes), so it
// is off unless HIBIKI_SWEEP_APK=1 (and the host built: `gradlew installDist` in apk-host/).
// HIBIKI_SWEEP_ONLY=<package suffix,...> narrows it; NSFW extensions are left out.
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterAll, describe, expect, it, vi } from "vitest";
import type { AnimeTitle, Episode, PlaybackGroup, PlayerLink } from "@shared/types";
import { ApkHostProcess, apkSourcesPort } from "./apkHost";
import { setLogLevel, setLogSink } from "../../core/logger";

// The host's own log (failed calls with where they broke) next to the report, for working out a failure.
const hostLog = path.join(process.cwd(), ".tmp", "apk-sweep-host.log");
if (process.env.HIBIKI_SWEEP_APK === "1") {
  fs.mkdirSync(path.dirname(hostLog), { recursive: true });
  fs.writeFileSync(hostLog, "");
  setLogLevel("debug");
  setLogSink((line) => fs.appendFileSync(hostLog, line + "\n"));
}

const lib = path.join(process.cwd(), "apk-host", "build", "install", "apk-host", "lib");
const enabled = process.env.HIBIKI_SWEEP_APK === "1" && fs.existsSync(lib);
const only = (process.env.HIBIKI_SWEEP_ONLY ?? "").split(",").map((part) => part.trim()).filter(Boolean);
const PARALLEL = Number(process.env.HIBIKI_SWEEP_PARALLEL ?? 4);
const REPORT = path.join(process.cwd(), ".tmp", "apk-sweep.json");

vi.mock("../../core/platform", () => ({
  getPlatform: () => ({
    apkSources: {},
    http: {
      request: async ({ url }: { url: string }) => {
        const response = await fetch(url);
        return { status: response.status, headers: {}, body: await response.text() };
      },
    },
  }),
}));

interface SourceReport {
  package: string;
  source: string;
  name: string;
  lang: string | null;
  steps: Record<string, { ok: boolean; ms: number; note?: string; error?: string }>;
  title?: { backdrop: boolean; studios: number; description: boolean; poster: boolean };
  groups?: { count: number; pending: number; nested: number };
  episodes?: { count: number; aired: number; filler: number; team: number; summary: number; preview: number };
  links?: { count: number; types: string[] };
}

const message = (error: unknown) => (error instanceof Error ? error.message : String(error)).replace(/\s+/g, " ").slice(0, 300);

describe.skipIf(!enabled)("every extension of the default APK repository", () => {
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), "hibiki-apk-sweep-"));
  const host = new ApkHostProcess({ java: process.env.HIBIKI_JAVA ?? "java", libDir: lib }, dataDir);
  const port = apkSourcesPort(host);
  afterAll(async () => {
    await host.stop();
    fs.rmSync(dataDir, { recursive: true, force: true });
  });

  it("goes through each one and writes what it found", async () => {
    const { DEFAULT_APK_REPOSITORY_URL, fetchRepositoryIndex } = await import("../../core/marketplace");
    const index = (await fetchRepositoryIndex(DEFAULT_APK_REPOSITORY_URL))
      .filter((entry) => !entry.isNsfw && entry.apkPackage)
      .filter((entry) => only.length === 0 || only.some((suffix) => entry.apkPackage!.endsWith(suffix)));
    const packages = [...new Map(index.map((entry) => [entry.apkPackage!, entry])).values()];
    const reports: SourceReport[] = [];
    const failedInstalls: Array<{ package: string; error: string }> = [];

    const step = async <T>(report: SourceReport, name: string, run: () => Promise<T>, note?: (value: T) => string): Promise<T | undefined> => {
      const startedAt = Date.now();
      try {
        const value = await run();
        report.steps[name] = { ok: true, ms: Date.now() - startedAt, ...(note ? { note: note(value) } : {}) };
        return value;
      } catch (error) {
        report.steps[name] = { ok: false, ms: Date.now() - startedAt, error: message(error) };
        return undefined;
      }
    };

    const sweepSource = async (packageName: string, source: { id: string; name: string; lang?: string | null; capabilities: readonly string[] }) => {
      const report: SourceReport = { package: packageName, source: source.id, name: source.name, lang: source.lang ?? null, steps: {} };
      reports.push(report);
      const found = await step(report, "popular", () => port.call(source.id, "search", [{ limit: 5 }]) as Promise<AnimeTitle[]>, (titles) => `${titles.length} titles`);
      if (source.capabilities.includes("LATEST_RELEASES")) {
        await step(report, "latest", () => port.call(source.id, "latest", [5]) as Promise<AnimeTitle[]>, (titles) => `${titles.length} titles`);
      }
      await step(report, "search", () => port.call(source.id, "search", [{ query: "one", limit: 5 }]) as Promise<AnimeTitle[]>, (titles) => `${titles.length} titles`);
      const first = found?.[0];
      if (!first) return;
      const title = await step(report, "title", () => port.call(source.id, "getById", [first.id]) as Promise<AnimeTitle>);
      if (title) report.title = { backdrop: !!title.backdropUrl, studios: title.studios?.length ?? 0, description: !!title.description, poster: !!title.posterUrl };
      const groups = await step(report, "groups", () => port.call(source.id, "getPlaybackGroups", [first.id, { lazy: true }]) as Promise<PlaybackGroup[]>, (list) => `${list.length} groups`);
      if (!groups || groups.length === 0) return;
      report.groups = { count: groups.length, pending: groups.filter((group) => group.pending).length, nested: groups.filter((group) => /^season-\d+-\d+/.test(group.id)).length };
      const group = groups[0];
      const episodes = group.pending
        ? await step(report, "groupEpisodes", () => port.call(source.id, "getGroupEpisodes", [first.id, group.id]) as Promise<Episode[]>, (list) => `${list.length} episodes`)
        : group.episodes;
      if (!episodes || episodes.length === 0) return;
      report.episodes = {
        count: episodes.length,
        aired: episodes.filter((episode) => episode.airedAt).length,
        filler: episodes.filter((episode) => episode.filler).length,
        team: episodes.filter((episode) => episode.team).length,
        summary: episodes.filter((episode) => episode.summary).length,
        preview: episodes.filter((episode) => episode.previewUrl).length,
      };
      const links = await step(report, "links", () => port.call(source.id, "getPlayerLinks", [first.id, group.id, episodes[0].id]) as Promise<PlayerLink[]>, (list) => `${list.length} links`);
      if (links) report.links = { count: links.length, types: [...new Set(links.map((link) => link.type))] };
    };

    const queue = [...packages];
    const worker = async () => {
      for (let entry = queue.shift(); entry; entry = queue.shift()) {
        const packageName = entry.apkPackage!;
        try {
          await port.install(entry.manifestUrl, packageName);
        } catch (error) {
          failedInstalls.push({ package: packageName, error: message(error) });
          continue;
        }
        try {
          const sources = (await port.list()).filter((source) => source.packageName === packageName);
          for (const source of sources) await sweepSource(packageName, source);
        } finally {
          await port.uninstall(packageName).catch(() => undefined);
          fs.mkdirSync(path.dirname(REPORT), { recursive: true });
          fs.writeFileSync(REPORT, JSON.stringify({ at: new Date().toISOString(), failedInstalls, sources: reports }, null, 1));
        }
      }
    };
    await Promise.all(Array.from({ length: PARALLEL }, worker));
    expect(reports.length + failedInstalls.length).toBeGreaterThan(0);
  }, 6 * 60 * 60 * 1000);
});
