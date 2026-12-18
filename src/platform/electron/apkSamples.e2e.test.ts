// Raw getById answers of the default APK repository's Russian, Ukrainian and English extensions, as
// the host gives them - before titleFacts.ts reads them. Written to .tmp/apk-samples.json; the
// fixtures of core/extensions/__fixtures__ are picked from it by hand, with addresses taken out.
// Live network and slow, so off unless HIBIKI_SAMPLE_APK=1 (and the host built: `gradlew installDist`
// in apk-host/). HIBIKI_SAMPLE_ONLY=<package suffix,...> narrows it; NSFW extensions are left out.
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterAll, describe, expect, it, vi } from "vitest";
import type { AnimeTitle } from "@shared/types";
import { ApkHostProcess, apkSourcesPort } from "./apkHost";

const lib = path.join(process.cwd(), "apk-host", "build", "install", "apk-host", "lib");
const enabled = process.env.HIBIKI_SAMPLE_APK === "1" && fs.existsSync(lib);
const only = (process.env.HIBIKI_SAMPLE_ONLY ?? "").split(",").map((part) => part.trim()).filter(Boolean);
const LANGS = ["ru", "uk", "en"];
const TITLES = 3;
const PARALLEL = 4;
const REPORT = path.join(process.cwd(), ".tmp", "apk-samples.json");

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

describe.skipIf(!enabled)("raw titles of the default APK repository", () => {
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), "hibiki-apk-samples-"));
  const host = new ApkHostProcess({ java: process.env.HIBIKI_JAVA ?? "java", libDir: lib }, dataDir);
  const port = apkSourcesPort(host);
  afterAll(async () => {
    await host.stop();
    fs.rmSync(dataDir, { recursive: true, force: true });
  });

  it("writes what each source answers", async () => {
    const { DEFAULT_APK_REPOSITORY_URL, fetchRepositoryIndex } = await import("../../core/marketplace");
    const index = (await fetchRepositoryIndex(DEFAULT_APK_REPOSITORY_URL))
      .filter((entry) => !entry.isNsfw && entry.apkPackage)
      .filter((entry) => (only.length > 0 ? only.some((suffix) => entry.apkPackage!.endsWith(suffix)) : LANGS.some((lang) => entry.apkPackage!.includes(`.${lang}.`))));
    const queue = [...new Map(index.map((entry) => [entry.apkPackage!, entry])).values()];
    const samples: Array<{ package: string; name: string; lang?: string | null; error?: string; titles: AnimeTitle[] }> = [];
    const worker = async () => {
      for (let entry = queue.shift(); entry; entry = queue.shift()) {
        const packageName = entry.apkPackage!;
        try {
          await port.install(entry.manifestUrl, packageName);
          // One source of a package speaks for it.
          const source = (await port.list()).find((candidate) => candidate.packageName === packageName);
          if (!source) continue;
          const sample = { package: packageName, name: source.name, lang: source.lang, titles: [] as AnimeTitle[] };
          samples.push(sample);
          const found = (await port.call(source.id, "search", [{ limit: TITLES }])) as AnimeTitle[];
          for (const title of found.slice(0, TITLES)) sample.titles.push((await port.call(source.id, "getById", [title.id])) as AnimeTitle);
        } catch (error) {
          samples.push({ package: packageName, name: entry.name, error: String(error).slice(0, 200), titles: [] });
        } finally {
          await port.uninstall(packageName).catch(() => undefined);
          fs.mkdirSync(path.dirname(REPORT), { recursive: true });
          fs.writeFileSync(REPORT, JSON.stringify(samples, null, 1));
        }
      }
    };
    await Promise.all(Array.from({ length: PARALLEL }, worker));
    expect(samples.length).toBeGreaterThan(0);
  }, 60 * 60 * 1000);
});
