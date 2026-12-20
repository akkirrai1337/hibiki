import fs from "node:fs/promises";
import path from "node:path";
import { app, BrowserWindow, dialog } from "electron";
import Database from "better-sqlite3";
import { checkpointDb, closeDb, DB_PATH } from "./db";

// Deliberately NOT included: downloaded episode files (ipc/downloads.ts's DOWNLOADS_DIR) - those
// can be many GB, and are re-downloadable from the source at any time, unlike everything below.
const EXTENSIONS_DIR = path.join(app.getPath("userData"), "extensions");

const FORMAT_VERSION = 1;

interface BackupFile {
  formatVersion: number;
  appVersion: string;
  createdAt: number;
  /** hibiki.db, base64 - see checkpointDb() for why a plain file copy is safe to take here. */
  dbBase64: string;
  /** Every file under extensions/ (manifests, scripts, resolvers/ included), relative path -> base64. */
  extensions: Record<string, string>;
  /** The renderer's whole localStorage (zustand's persisted settings stores) - see backup:create's
   * IPC signature, since only the renderer can actually read its own localStorage. */
  localStorage: Record<string, string>;
}

// A missing extensions/ (nothing ever installed) is an empty one; any other failure to read it stops
// the backup, which would otherwise finish without some sources and wipe them on restore.
async function listFilesRecursive(dir: string, base = dir): Promise<string[]> {
  let entries;
  try {
    entries = await fs.readdir(dir, { withFileTypes: true });
  } catch (error) {
    if (dir === base && (error as NodeJS.ErrnoException).code === "ENOENT") return [];
    throw new Error(`Не удалось прочитать папку источников (${path.relative(base, dir) || "."}): ${error instanceof Error ? error.message : String(error)}`);
  }
  const files: string[] = [];
  for (const entry of entries) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) files.push(...(await listFilesRecursive(full, base)));
    else files.push(path.relative(base, full));
  }
  return files;
}

export async function createBackup(localStorageEntries: Record<string, string>): Promise<string | null> {
  const window = BrowserWindow.getFocusedWindow();
  const defaultName = `hibiki-backup-${new Date().toISOString().slice(0, 10)}.hibikibackup`;
  const options: Electron.SaveDialogOptions = {
    title: "Сохранить резервную копию",
    defaultPath: defaultName,
    filters: [{ name: "Резервная копия hibiki", extensions: ["hibikibackup"] }],
  };
  const { canceled, filePath } = await (window ? dialog.showSaveDialog(window, options) : dialog.showSaveDialog(options));
  if (canceled || !filePath) return null;

  checkpointDb();
  const dbBase64 = (await fs.readFile(DB_PATH)).toString("base64");

  const extensionFiles = await listFilesRecursive(EXTENSIONS_DIR);
  const extensions: Record<string, string> = {};
  for (const relativePath of extensionFiles) {
    const contents = await fs.readFile(path.join(EXTENSIONS_DIR, relativePath));
    // Forward slashes regardless of platform, so a backup made on one OS restores correctly on
    // another - `path.join` below rebuilds the real, platform-native separator from these.
    extensions[relativePath.split(path.sep).join("/")] = contents.toString("base64");
  }

  const backup: BackupFile = {
    formatVersion: FORMAT_VERSION,
    appVersion: app.getVersion(),
    createdAt: Date.now(),
    dbBase64,
    extensions,
    localStorage: localStorageEntries,
  };
  await fs.writeFile(filePath, JSON.stringify(backup));
  return filePath;
}

export interface RestoreResult {
  localStorage: Record<string, string>;
}

export async function restoreBackup(): Promise<RestoreResult | null> {
  const window = BrowserWindow.getFocusedWindow();
  const options: Electron.OpenDialogOptions = {
    title: "Выбрать резервную копию",
    properties: ["openFile"],
    filters: [{ name: "Резервная копия hibiki", extensions: ["hibikibackup"] }],
  };
  const { canceled, filePaths } = await (window ? dialog.showOpenDialog(window, options) : dialog.showOpenDialog(options));
  if (canceled || filePaths.length === 0) return null;

  const backup = parseBackup(await fs.readFile(filePaths[0], "utf8"));
  const dbBytes = Buffer.from(backup.dbBase64, "base64");

  // Everything is written beside the live files and checked first; only then do they replace the
  // profile, each by a rename. A damaged copy fails here with the library and sources untouched.
  const dbStaging = `${DB_PATH}.restore`;
  const extensionsStaging = `${EXTENSIONS_DIR}.restore`;
  await fs.rm(dbStaging, { force: true });
  await fs.rm(extensionsStaging, { recursive: true, force: true });
  try {
    await fs.writeFile(dbStaging, dbBytes);
    checkDatabase(dbStaging);
    await fs.mkdir(extensionsStaging, { recursive: true });
    for (const [relativePath, contentBase64] of Object.entries(backup.extensions)) {
      const destination = path.join(extensionsStaging, ...relativePath.split("/"));
      await fs.mkdir(path.dirname(destination), { recursive: true });
      await fs.writeFile(destination, Buffer.from(contentBase64, "base64"));
    }
  } catch (error) {
    for (const file of [dbStaging, `${dbStaging}-wal`, `${dbStaging}-shm`]) await fs.rm(file, { force: true });
    await fs.rm(extensionsStaging, { recursive: true, force: true });
    throw error instanceof BackupError ? error : new Error(`Не удалось подготовить восстановление: ${error instanceof Error ? error.message : String(error)}`);
  }

  // Closed (not just checkpointed) before overwriting - the running process still holds this file
  // open otherwise, and better-sqlite3's own -wal/-shm sidecars from the CURRENT session would
  // otherwise get replayed on top of the restored file's content the next time the app starts,
  // silently reintroducing whatever the restore was meant to undo.
  checkpointDb();
  closeDb();
  await fs.rm(`${DB_PATH}-wal`, { force: true });
  await fs.rm(`${DB_PATH}-shm`, { force: true });
  await fs.rm(`${dbStaging}-wal`, { force: true });
  await fs.rm(`${dbStaging}-shm`, { force: true });
  await fs.rename(dbStaging, DB_PATH);

  // Replaced whole, not merged - a source uninstalled after this backup was made should actually be
  // gone again post-restore, not linger alongside whatever the backup brings back.
  await fs.rm(EXTENSIONS_DIR, { recursive: true, force: true });
  await fs.rename(extensionsStaging, EXTENSIONS_DIR);

  return { localStorage: backup.localStorage };
}

class BackupError extends Error {}

const DAMAGED = "Файл повреждён или не является резервной копией hibiki";

/** The backup file's contents, every part checked for shape before anything is written. */
export function parseBackup(raw: string): BackupFile {
  let backup: unknown;
  try {
    backup = JSON.parse(raw);
  } catch {
    throw new BackupError(DAMAGED);
  }
  if (!isRecord(backup)) throw new BackupError(DAMAGED);
  if (backup.formatVersion !== FORMAT_VERSION) {
    throw new BackupError("Эта резервная копия сделана в несовместимой версии hibiki");
  }
  if (typeof backup.dbBase64 !== "string" || !isStringRecord(backup.extensions) || !isStringRecord(backup.localStorage)) throw new BackupError(DAMAGED);
  for (const relativePath of Object.keys(backup.extensions)) {
    // Only plain paths inside extensions/: nothing absolute, nothing climbing out with "..".
    const parts = relativePath.split("/");
    if (!relativePath || path.isAbsolute(relativePath) || /^[a-zA-Z]:/.test(relativePath) || parts.some((part) => part === "" || part === "." || part === ".." || part.includes("\\"))) throw new BackupError(DAMAGED);
  }
  if (!Buffer.from(backup.dbBase64, "base64").subarray(0, SQLITE_HEADER.length).equals(SQLITE_HEADER)) throw new BackupError(DAMAGED);
  return backup as unknown as BackupFile;
}

const SQLITE_HEADER = Buffer.from("SQLite format 3\0", "latin1");

/**
 * Opens the staged database: SQLite's own quick check, and the library table this app keeps. Not
 * read-only - a WAL database cannot be opened so without its sidecar files; nothing is written.
 */
function checkDatabase(file: string): void {
  let db: Database.Database | null = null;
  try {
    db = new Database(file, { fileMustExist: true });
    const check = db.pragma("quick_check", { simple: true });
    if (check !== "ok") throw new Error(String(check));
    if (!db.prepare("select 1 from sqlite_master where type = 'table' and name = 'library'").get()) throw new Error("no library table");
  } catch {
    throw new BackupError("База данных в резервной копии повреждена");
  } finally {
    db?.close();
  }
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function isStringRecord(value: unknown): value is Record<string, string> {
  return isRecord(value) && Object.values(value).every((item) => typeof item === "string");
}
