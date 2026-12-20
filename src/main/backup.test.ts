import { expect, it, vi } from "vitest";

vi.mock("electron", () => ({ app: { getPath: () => "/tmp/hibiki-test", getVersion: () => "0" }, BrowserWindow: {}, dialog: {} }));
vi.mock("./db", () => ({ checkpointDb: vi.fn(), closeDb: vi.fn(), DB_PATH: "/tmp/hibiki-test/hibiki.db" }));
vi.mock("better-sqlite3", () => ({ default: vi.fn() }));

const { parseBackup } = await import("./backup");

const sqlite = Buffer.concat([Buffer.from("SQLite format 3\0", "latin1"), Buffer.alloc(84)]).toString("base64");
const good = { formatVersion: 1, appVersion: "0", createdAt: 1, dbBase64: sqlite, extensions: { "a/manifest.json": "e30=" }, localStorage: { k: "v" } };

it("accepts a whole backup", () => {
  expect(parseBackup(JSON.stringify(good))).toEqual(good);
});

it("refuses a backup with a part missing or the wrong shape, before anything is written", () => {
  for (const broken of [
    "not json",
    "[]",
    { ...good, formatVersion: 2 },
    { ...good, dbBase64: undefined },
    { ...good, dbBase64: Buffer.from("not a database at all, just text").toString("base64") },
    { ...good, extensions: undefined },
    { ...good, extensions: { a: 1 } },
    { ...good, localStorage: undefined },
    { ...good, localStorage: { k: null } },
  ]) {
    expect(() => parseBackup(typeof broken === "string" ? broken : JSON.stringify(broken))).toThrow();
  }
});

it("refuses extension paths that would land outside the extensions folder", () => {
  for (const bad of ["../evil.js", "a/../../evil.js", "/etc/x", "C:/x", "a//b", "a\\..\\b", ""]) {
    expect(() => parseBackup(JSON.stringify({ ...good, extensions: { [bad]: "e30=" } }))).toThrow();
  }
});
