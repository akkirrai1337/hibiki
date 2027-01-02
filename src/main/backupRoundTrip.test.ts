import { afterAll, afterEach, beforeEach, expect, it, vi } from "vitest";
import fs from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";

// Exercise the real filesystem and SQLite format, without Electron or a live profile.
const root = await fs.mkdtemp(path.join(tmpdir(), "hibiki-roundtrip-"));
const db = path.join(root, "hibiki.db");
const sources = path.join(root, "extensions");
const archive = path.join(root, "copy.hibikibackup");
const { confirm } = vi.hoisted(() => ({ confirm: vi.fn<(options: Electron.MessageBoxOptions) => Promise<{ response: number }>>() }));
vi.mock("electron", () => ({
  app: { getPath: () => root, getAppPath: () => root, getVersion: () => "test" },
  BrowserWindow: { getFocusedWindow: () => null },
  dialog: {
    showSaveDialog: async () => ({ canceled: false, filePath: archive }),
    showOpenDialog: async () => ({ canceled: false, filePaths: [archive] }),
    showMessageBox: confirm,
  },
}));
vi.mock("drizzle-orm/better-sqlite3", () => ({ drizzle: () => ({}) }));
vi.mock("drizzle-orm/better-sqlite3/migrator", () => ({ migrate: vi.fn() }));
vi.mock("better-sqlite3", () => ({
  default: class extends DatabaseSync {
    constructor(file: string) { super(file); }
    pragma(name: string, options?: { simple: boolean }) {
      const rows = this.prepare("PRAGMA " + name).all();
      return options?.simple ? rows[0]?.[name] : rows;
    }
  },
}));
const { createBackup, restoreBackup } = await import("./backup");
const { getDb, closeDb } = await import("./db");

async function profile(label: string) {
  const conn = new DatabaseSync(db);
  try {
    conn.exec("CREATE TABLE IF NOT EXISTS library (title TEXT); DELETE FROM library");
    conn.prepare("INSERT INTO library VALUES (?)").run(label);
  } finally { conn.close(); }
  await fs.mkdir(sources, { recursive: true });
  await fs.writeFile(path.join(sources, "manifest.json"), JSON.stringify({ label }));
}

beforeEach(async () => {
  confirm.mockReset().mockResolvedValue({ response: 1 });
  await profile("backup");
  await createBackup({ theme: "blue" });
  await profile("current");
});
afterEach(() => { vi.restoreAllMocks(); });
afterAll(async () => { await fs.rm(root, { recursive: true, force: true }); });

it("restores the saved database, source and settings together", async () => {
  const result = await restoreBackup();
  expect(result).toEqual({ localStorage: { theme: "blue" } });
  const conn = new DatabaseSync(db);
  try { expect(conn.prepare("SELECT title FROM library").get()?.title).toBe("backup"); }
  finally { conn.close(); }
  expect(await fs.readFile(path.join(sources, "manifest.json"), "utf8")).toBe('{"label":"backup"}');
});

it.each([0, 2])("previews the verified archive and preserves the profile if the response is %s", async (response) => {
  confirm.mockResolvedValue({ response });
  await expect(restoreBackup()).resolves.toEqual(response === 0 ? null : { saveCurrentFirst: true });
  expect(confirm).toHaveBeenCalledWith(expect.objectContaining({
    message: "copy.hibikibackup",
    detail: expect.stringContaining("hibiki test"),
  }));
  const conn = new DatabaseSync(db);
  try { expect(conn.prepare("SELECT title FROM library").get()?.title).toBe("current"); }
  finally { conn.close(); }
  expect(await fs.readFile(path.join(sources, "manifest.json"), "utf8")).toBe('{"label":"current"}');
});

it("keeps the previous archive when overwriting it fails partway through", async () => {
  const original = await fs.readFile(archive, "utf8");
  const write = fs.writeFile;
  vi.spyOn(fs, "writeFile").mockImplementationOnce(async (target, data) => {
    if (typeof data !== "string") throw new Error("Expected JSON text");
    await write(target, data.slice(0, 50));
    throw new Error("ENOSPC");
  });
  await expect(createBackup({ theme: "red" })).rejects.toThrow("ENOSPC");
  expect((await fs.readFile(archive, "utf8")).length).toBe(original.length);
});

it("keeps the current profile if installing the staged sources fails", async () => {
  const rename = fs.rename;
  vi.spyOn(fs, "rename").mockImplementation(async (from, to) => {
    if (from === sources + ".restore" && to === sources) throw new Error("EBUSY");
    await rename(from, to);
  });
  await expect(restoreBackup()).rejects.toThrow("EBUSY");
  const conn = new DatabaseSync(db);
  const title = conn.prepare("SELECT title FROM library").get()?.title;
  conn.close();
  const manifest = await fs.readFile(path.join(sources, "manifest.json"), "utf8").catch(() => null);
  expect({ title, manifest }).toEqual({ title: "current", manifest: '{"label":"current"}' });
});

it("rejects a damaged source payload before replacing the profile", async () => {
  const copy = JSON.parse(await fs.readFile(archive, "utf8"));
  copy.extensions["manifest.json"] = "%%%";
  await fs.writeFile(archive, JSON.stringify(copy));
  await expect(restoreBackup()).rejects.toThrow();
});

it("includes committed changes or refuses export when a reader blocks the WAL checkpoint", async () => {
  getDb();
  const reader = new DatabaseSync(db);
  const writer = new DatabaseSync(db);
  try {
    reader.exec("BEGIN; SELECT * FROM library");
    writer.exec("UPDATE library SET title='latest'");
    expect(writer.prepare("PRAGMA wal_checkpoint(TRUNCATE)").get()?.busy).toBe(1);
    const result = await createBackup({}).catch(() => null);
    if (!result) return;
    const snapshot = path.join(root, "exported.db");
    const copy = JSON.parse(await fs.readFile(result, "utf8"));
    await fs.writeFile(snapshot, Buffer.from(copy.dbBase64, "base64"));
    const exported = new DatabaseSync(snapshot);
    try { expect(exported.prepare("SELECT title FROM library").get()?.title).toBe("latest"); }
    finally { exported.close(); }
  } finally {
    reader.close();
    writer.close();
    closeDb();
  }
});
