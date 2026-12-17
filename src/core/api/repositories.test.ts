// The preinstalled repositories, over a real migrated database (node:sqlite, as in sync/changes.test.ts).
import { createHash } from "node:crypto";
import { readdirSync, readFileSync } from "node:fs";
import { DatabaseSync, type SQLInputValue } from "node:sqlite";
import { fileURLToPath } from "node:url";
import { drizzle } from "drizzle-orm/sqlite-proxy";
import { describe, expect, it, vi } from "vitest";
import * as schema from "../db/schema";
import { sourceRepositories } from "../db/schema";
import { applyMigrations, type MigrationJournal } from "../db/migrate";
import { DEFAULT_APK_REPOSITORY_URL, SCRIPT_REPOSITORY_URL, repositoryIndexCandidates, repositoryKey } from "../marketplace";
import { getPlatform, installPlatform } from "../platform";
import type { Platform } from "../../platform/types";
import { createRepositoriesApi } from "./repositories";

vi.mock("../logger", () => ({ logger: { debug: vi.fn(), info: vi.fn(), warn: vi.fn(), error: vi.fn() } }));

const migrationsDir = fileURLToPath(new URL("../db/migrations", import.meta.url));
const journal = JSON.parse(readFileSync(`${migrationsDir}/meta/_journal.json`, "utf-8")) as MigrationJournal;
const sqlByTag = Object.fromEntries(
  readdirSync(migrationsDir).filter((name) => name.endsWith(".sql")).map((name) => [name.replace(/\.sql$/, ""), readFileSync(`${migrationsDir}/${name}`, "utf-8")]),
);

async function install(options: { apk: boolean; markers?: string[]; repositories?: string[] }) {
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
  for (const url of options.repositories ?? []) await db.insert(sourceRepositories).values({ url, addedAt: 1 }).run();
  const files = new Set((options.markers ?? []).map((name) => `data/${name}`));
  installPlatform({
    db: { get: () => db },
    paths: { userData: "data" },
    files: { join: (...parts: string[]) => parts.join("/"), exists: async (path: string) => files.has(path), writeText: async (path: string) => void files.add(path) },
    apkSources: options.apk ? {} : undefined,
  } as unknown as Platform);
  return createRepositoriesApi().repositories;
}

describe("preinstalled repositories", () => {
  it("start a fresh install with the APK repository only, and nothing where APK sources don't run", async () => {
    expect(await (await install({ apk: true })).list()).toEqual([DEFAULT_APK_REPOSITORY_URL]);
    expect(await (await install({ apk: false })).list()).toEqual([]);
  });

  it("drop hibiki-sources, the JS sources' repository, from an install that has it", async () => {
    const repositories = await install({ apk: true, markers: ["apk-repository-seeded"], repositories: [SCRIPT_REPOSITORY_URL, DEFAULT_APK_REPOSITORY_URL] });
    expect(await repositories.list()).toEqual([DEFAULT_APK_REPOSITORY_URL]);
    expect(await repositories.list()).toEqual([DEFAULT_APK_REPOSITORY_URL]);
  });

  it("stay removed once removed", async () => {
    const repositories = await install({ apk: true });
    await repositories.list();
    expect(await repositories.remove(DEFAULT_APK_REPOSITORY_URL)).toEqual([]);
    expect(await repositories.list()).toEqual([]);
  });
});

describe("typed repository addresses", () => {
  const raw = "https://raw.githubusercontent.com/akkirrai1337/hibiki-sources/main/repository/index.json";

  it("turn a GitHub file page into its raw copy, and leave a raw URL alone", () => {
    expect(repositoryIndexCandidates("https://github.com/akkirrai1337/hibiki-sources/blob/main/repository/index.json")).toEqual([raw]);
    expect(repositoryIndexCandidates(raw)).toEqual([raw]);
  });

  it("turn a repository page into the usual index places, on its branch when one is named", () => {
    const fromRepo = repositoryIndexCandidates("github.com/akkirrai1337/hibiki-sources.git");
    expect(fromRepo[0]).toBe(raw);
    expect(fromRepo).toContain("https://raw.githubusercontent.com/akkirrai1337/hibiki-sources/repo/index.min.json");
    expect(repositoryIndexCandidates("https://github.com/yuzono/anime-repo/tree/repo")).toEqual([
      "https://raw.githubusercontent.com/yuzono/anime-repo/repo/repository/index.json",
      "https://raw.githubusercontent.com/yuzono/anime-repo/repo/index.min.json",
      "https://raw.githubusercontent.com/yuzono/anime-repo/repo/index.json",
    ]);
  });

  it("save the first place that really holds an index", async () => {
    const repositories = await install({ apk: true, markers: ["apk-repository-seeded"] });
    const platform = getPlatform() as unknown as Record<string, unknown>;
    platform.http = {
      request: async ({ url }: { url: string }) => url.includes("/someone/sources/master/index.min.json")
        ? { status: 200, url, headers: {}, body: JSON.stringify([]) }
        : { status: 404, url, headers: {}, body: "" },
    };
    expect(await repositories.add("https://github.com/someone/sources")).toEqual(["https://raw.githubusercontent.com/someone/sources/master/index.min.json"]);
    await expect(repositories.add("https://github.com/someone/nothing-here")).rejects.toThrow("No repository index found");
  });
});

describe("a repository of JS sources", () => {
  it("is refused, by its raw address and through its GitHub page", async () => {
    const repositories = await install({ apk: true, markers: ["apk-repository-seeded"] });
    (getPlatform() as unknown as Record<string, unknown>).http = {
      request: async ({ url }: { url: string }) => url.includes("/repository/index.json")
        ? { status: 200, url, headers: {}, body: JSON.stringify({ extensions: [] }) }
        : { status: 404, url, headers: {}, body: "" },
    };
    await expect(repositories.add("https://raw.githubusercontent.com/someone/scripts/main/repository/index.json")).rejects.toThrow("[repository-scripts-only]");
    await expect(repositories.add("github.com/someone/scripts")).rejects.toThrow("[repository-scripts-only]");
    expect(await repositories.list()).toEqual([]);
  });
});

describe("the same repository twice", () => {
  const OTHER = "https://raw.githubusercontent.com/someone/sources/main/index.min.json";
  const longForm = "https://raw.githubusercontent.com/someone/sources/refs/heads/main/index.min.json";

  it("is one repository under any spelling of its raw address", () => {
    expect(repositoryKey(longForm)).toBe(repositoryKey(OTHER));
    expect(repositoryKey("https://RAW.githubusercontent.com/SomeOne/Sources/main/index.min.json?x=1#top")).toBe(repositoryKey(OTHER));
    expect(repositoryKey("https://raw.githubusercontent.com/someone/sources/dev/index.min.json")).not.toBe(repositoryKey(OTHER));
  });

  it("is refused before anything is fetched, and through a GitHub page too", async () => {
    const repositories = await install({ apk: true, markers: ["apk-repository-seeded"], repositories: [OTHER] });
    const request = vi.fn(async ({ url }: { url: string }) =>
      url.includes("/index.min.json") ? { status: 200, url, headers: {}, body: JSON.stringify([]) } : { status: 404, url, headers: {}, body: "" },
    );
    (getPlatform() as unknown as Record<string, unknown>).http = { request };
    await expect(repositories.add(longForm)).rejects.toThrow("[repository-already-added]");
    await expect(repositories.add(OTHER)).rejects.toThrow("[repository-already-added]");
    expect(request).not.toHaveBeenCalled();
    await expect(repositories.add("github.com/someone/sources")).rejects.toThrow("[repository-already-added]");
    expect(await repositories.list()).toEqual([OTHER]);
  });

  it("saved before this check is cleaned up, the earliest copy staying", async () => {
    const repositories = await install({ apk: true, markers: ["apk-repository-seeded"], repositories: [OTHER, longForm] });
    expect(await repositories.list()).toEqual([OTHER]);
    expect(await repositories.remove(OTHER)).toEqual([]);
  });
});
