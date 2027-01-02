import fs from "node:fs/promises";
import { existsSync, renameSync } from "node:fs";
import { randomUUID } from "node:crypto";
import path from "node:path";
import { app, BrowserWindow, dialog } from "electron";
import Database from "better-sqlite3";
import type { BackupRestoreLabels, BackupRestoreResult } from "../shared/types";
import { checkpointDb, closeDb, DB_PATH } from "./db";

// Deliberately NOT included: downloaded episode files (ipc/downloads.ts's DOWNLOADS_DIR) - those
// can be many GB, and are re-downloadable from the source at any time, unlike everything below.
const EXTENSIONS_DIR = path.join(app.getPath("userData"), "extensions");
const PROFILE_DIR = path.join(app.getPath("userData"), "profile");
const BANNER_FILENAME = /^banner(?:-\d+)?\.(?:gif|png|jpe?g|webp|mp4)$/i;

const FORMAT_VERSION = 1;

interface BackupFile {
  formatVersion: number;
  appVersion: string;
  createdAt: number;
  /** A self-contained SQLite snapshot, encoded as base64. */
  dbBase64: string;
  /** Every file under extensions/ (manifests, scripts, resolvers/ included), relative path -> base64. */
  extensions: Record<string, string>;
  /** The renderer's whole localStorage (zustand's persisted settings stores) - see backup:create's
   * IPC signature, since only the renderer can actually read its own localStorage. */
  localStorage: Record<string, string>;
  banner?: { filename: string; base64: string };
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

export async function chooseBackupDestination(): Promise<string | null> {
  const window = BrowserWindow.getFocusedWindow();
  const defaultName = `hibiki-backup-${new Date().toISOString().slice(0, 10)}.hibikibackup`;
  const options: Electron.SaveDialogOptions = {
    title: "Сохранить резервную копию",
    defaultPath: defaultName,
    filters: [{ name: "Резервная копия hibiki", extensions: ["hibikibackup"] }],
  };
  const { canceled, filePath } = await (window ? dialog.showSaveDialog(window, options) : dialog.showSaveDialog(options));
  return canceled ? null : filePath ?? null;
}

export async function createBackup(localStorageEntries: Record<string, string>, destination?: string): Promise<string | null> {
  const filePath = destination ?? await chooseBackupDestination();
  if (!filePath) return null;

  const snapshot = `${filePath}.${randomUUID()}.sqlite.tmp`;
  let dbBase64: string;
  try {
    const db = new Database(DB_PATH, { fileMustExist: true });
    try {
      db.prepare("VACUUM INTO ?").run(snapshot);
    } finally {
      db.close();
    }
    dbBase64 = (await fs.readFile(snapshot)).toString("base64");
  } finally {
    await fs.rm(snapshot, { force: true });
  }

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
  const filename = bannerFilename(localStorageEntries);
  if (filename) {
    try {
      backup.banner = { filename, base64: (await fs.readFile(path.join(PROFILE_DIR, filename))).toString("base64") };
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
    }
  }
  const staging = `${filePath}.${randomUUID()}.tmp`;
  try {
    await fs.writeFile(staging, JSON.stringify(backup), { flag: "wx", flush: true });
    await fs.rename(staging, filePath);
  } finally {
    await fs.rm(staging, { force: true });
  }
  return filePath;
}

let restoring = false;

export async function restoreBackup(labels?: BackupRestoreLabels, holdQueue?: () => Promise<() => Promise<void>>): Promise<BackupRestoreResult | null> {
  if (restoring) throw new Error("Восстановление уже выполняется");
  restoring = true;
  try {
    return await restoreProfile(labels, holdQueue);
  } finally {
    restoring = false;
  }
}

async function restoreProfile(labels?: BackupRestoreLabels, holdQueue?: () => Promise<() => Promise<void>>): Promise<BackupRestoreResult | null> {
  const window = BrowserWindow.getFocusedWindow();
  const options: Electron.OpenDialogOptions = {
    title: "Выбрать резервную копию",
    properties: ["openFile"],
    filters: [{ name: "Резервная копия hibiki", extensions: ["hibikibackup"] }],
  };
  const { canceled, filePaths } = await (window ? dialog.showOpenDialog(window, options) : dialog.showOpenDialog(options));
  const archivePath = filePaths[0];
  if (canceled || !archivePath) return null;

  const backup = parseBackup(await fs.readFile(archivePath, "utf8"));
  const dbBytes = Buffer.from(backup.dbBase64, "base64");

  // Everything is written beside the live files and checked first; only then do they replace the
  // profile, each by a rename. A damaged copy fails here with the library and sources untouched.
  const dbStaging = `${DB_PATH}.restore`;
  const extensionsStaging = `${EXTENSIONS_DIR}.restore`;
  const previousExtensions = `${EXTENSIONS_DIR}.${randomUUID()}.previous`;
  const bannerPath = backup.banner ? path.join(PROFILE_DIR, backup.banner.filename) : null;
  const bannerStaging = bannerPath ? `${bannerPath}.${randomUUID()}.restore` : null;
  const previousBanner = bannerPath ? `${bannerPath}.${randomUUID()}.previous` : null;
  let savedBanner = false;
  let installedBanner = false;
  let savedExtensions = false;
  let installedExtensions = false;
  let rollbackQueue: (() => Promise<void>) | undefined;
  try {
    await fs.rm(dbStaging, { force: true });
    await fs.writeFile(dbStaging, dbBytes);
    prepareRestoredDatabase(dbStaging, currentDeviceId());
    const [archived, current] = await Promise.all([profileSummary(dbStaging, labels), profileSummary(DB_PATH, labels)]);
    const date = typeof backup.createdAt === "number" && Math.abs(backup.createdAt) <= 8.64e15
      ? new Date(backup.createdAt).toLocaleString(labels?.locale) : "—";
    const confirm: Electron.MessageBoxOptions = {
      type: "warning",
      title: labels?.title ?? "Восстановление профиля",
      message: path.basename(archivePath),
      detail: [
        `${labels?.archive ?? "Резервная копия"} · ${date} · hibiki ${backup.appVersion ?? "—"}\n${archived}`,
        `${labels?.current ?? "Текущий профиль"}\n${current}`,
        labels?.detail ?? "Резервная копия заменит библиотеку, историю просмотра, настройки и источники на этом устройстве.",
      ].join("\n\n"),
      buttons: [labels?.cancel ?? "Отмена", labels?.apply ?? "Восстановить", labels?.saveCurrent ?? "Сохранить текущий профиль"],
      defaultId: 0,
      cancelId: 0,
      noLink: true,
    };
    const { response } = await (window ? dialog.showMessageBox(window, confirm) : dialog.showMessageBox(confirm));
    if (response === 2) return { saveCurrentFirst: true };
    if (response !== 1) return null;

    await fs.rm(extensionsStaging, { recursive: true, force: true });
    await fs.mkdir(extensionsStaging, { recursive: true });
    for (const [relativePath, contentBase64] of Object.entries(backup.extensions)) {
      const destination = path.join(extensionsStaging, ...relativePath.split("/"));
      await fs.mkdir(path.dirname(destination), { recursive: true });
      await fs.writeFile(destination, Buffer.from(contentBase64, "base64"));
    }
    if (backup.banner && bannerStaging) {
      await fs.mkdir(PROFILE_DIR, { recursive: true });
      await fs.writeFile(bannerStaging, Buffer.from(backup.banner.base64, "base64"));
    }
    rollbackQueue = await holdQueue?.();

    try {
      await fs.rename(EXTENSIONS_DIR, previousExtensions);
      savedExtensions = true;
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
    }
    await fs.rename(extensionsStaging, EXTENSIONS_DIR);
    installedExtensions = true;
    if (bannerPath && bannerStaging && previousBanner) {
      try {
        await fs.rename(bannerPath, previousBanner);
        savedBanner = true;
      } catch (error) {
        if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
      }
      await fs.rename(bannerStaging, bannerPath);
      installedBanner = true;
    }

    // Closing the connection flushes the WAL. Keep the close and rename in one turn so
    // an IPC handler cannot reopen the old database between them.
    checkpointDb();
    closeDb();
    renameSync(dbStaging, DB_PATH);
  } catch (error) {
    try {
      if (installedBanner && bannerPath) await fs.rm(bannerPath, { force: true });
      if (savedBanner && previousBanner && bannerPath) await fs.rename(previousBanner, bannerPath);
      if (installedExtensions) await fs.rename(EXTENSIONS_DIR, extensionsStaging);
      if (savedExtensions) await fs.rename(previousExtensions, EXTENSIONS_DIR);
    } finally {
      await rollbackQueue?.();
    }
    throw error;
  } finally {
    await Promise.allSettled([
      ...[dbStaging, `${dbStaging}-wal`, `${dbStaging}-shm`].map((file) => fs.rm(file, { force: true })),
      fs.rm(extensionsStaging, { recursive: true, force: true }),
      ...(bannerStaging ? [fs.rm(bannerStaging, { force: true })] : []),
    ]);
  }

  if (savedExtensions) await fs.rm(previousExtensions, { recursive: true, force: true }).catch(() => undefined);
  if (savedBanner && previousBanner) await fs.rm(previousBanner, { force: true }).catch(() => undefined);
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
  if (!isBase64(backup.dbBase64) || !Object.values(backup.extensions).every(isBase64)) throw new BackupError(DAMAGED);
  if (backup.banner !== undefined) {
    const banner = backup.banner;
    if (!isRecord(banner) || typeof banner.filename !== "string" || !BANNER_FILENAME.test(banner.filename)
      || banner.filename !== bannerFilename(backup.localStorage) || typeof banner.base64 !== "string" || !isBase64(banner.base64)) throw new BackupError(DAMAGED);
  }
  if (!Buffer.from(backup.dbBase64, "base64").subarray(0, SQLITE_HEADER.length).equals(SQLITE_HEADER)) throw new BackupError(DAMAGED);
  return backup as unknown as BackupFile;
}

const SQLITE_HEADER = Buffer.from("SQLite format 3\0", "latin1");

function isBase64(value: string): boolean {
  return Buffer.from(value, "base64").toString("base64") === value;
}

function bannerFilename(localStorage: Record<string, string>): string | null {
  try {
    const entry = localStorage["hibiki-profile"];
    if (!entry) return null;
    const { state } = JSON.parse(entry) as { state?: { bannerFilename?: unknown } };
    return typeof state?.bannerFilename === "string" && BANNER_FILENAME.test(state.bannerFilename) ? state.bannerFilename : null;
  } catch {
    return null;
  }
}

function hasTable(db: Database.Database, name: string): boolean {
  return !!db.prepare("select 1 from sqlite_master where type = 'table' and name = ?").get(name);
}

function readDeviceId(db: Database.Database): string | null {
  if (!hasTable(db, "sync_state")) return null;
  const row = db.prepare("select value from sync_state where key = 'device_id'").get() as { value: string } | undefined;
  return row?.value ?? null;
}

function currentDeviceId(): string | null {
  if (!existsSync(DB_PATH)) return null;
  const db = new Database(DB_PATH, { readonly: true, fileMustExist: true });
  try {
    return readDeviceId(db);
  } finally {
    db.close();
  }
}

async function profileSummary(file: string, labels?: BackupRestoreLabels): Promise<string> {
  if (!existsSync(file)) return "—";
  const db = new Database(file, { readonly: true, fileMustExist: true });
  let titles: number;
  let watched: number;
  let peers: number;
  let downloads: { file_path: string; parts: string | null }[] = [];
  try {
    const count = (query: string) => (db.prepare(query).get() as { total: number }).total;
    titles = count("select count(*) as total from library");
    watched = hasTable(db, "watch_progress") ? count("select count(*) as total from watch_progress where watched = 1") : 0;
    peers = hasTable(db, "sync_peers") ? count("select count(*) as total from sync_peers") : 0;
    if (hasTable(db, "downloaded_episodes")) {
      const parts = db.prepare("select 1 from pragma_table_info('downloaded_episodes') where name = 'parts'").get() ? "parts" : "null as parts";
      downloads = db.prepare(`select file_path, ${parts} from downloaded_episodes`).all() as typeof downloads;
    }
  } finally {
    db.close();
  }
  let unavailable = 0;
  for (let start = 0; start < downloads.length; start += 32) {
    const available = await Promise.all(downloads.slice(start, start + 32).map(async ({ file_path, parts }) => {
      try {
        const raw: unknown = parts === null ? {} : JSON.parse(parts);
        const files = isStringRecord(raw) ? [file_path, ...Object.values(raw)] : [file_path];
        const stats = await Promise.all(files.map((filename) => fs.stat(filename)));
        return stats.every((stat) => stat.isFile() && stat.size > 0);
      } catch {
        return false;
      }
    }));
    unavailable += available.filter((value) => !value).length;
  }
  return [
    `${labels?.titles ?? "Тайтлов в библиотеке"}: ${titles}`,
    `${labels?.watched ?? "Просмотренных серий"}: ${watched}`,
    `${labels?.unavailable ?? "Недоступных загрузок"}: ${unavailable}`,
    `${labels?.pairedDevices ?? "Связанных устройств"}: ${peers}`,
  ].join("\n");
}

/**
 * Validate the staged database and clear any confirmed but unexecuted device replacement
 * carried over by the archive. Older backup formats may predate this column.
 */
function prepareRestoredDatabase(file: string, deviceId: string | null): void {
  let db: Database.Database | null = null;
  try {
    db = new Database(file, { fileMustExist: true });
    const check = db.pragma("quick_check", { simple: true });
    if (check !== "ok") throw new Error(String(check));
    if (!hasTable(db, "library")) throw new Error("no library table");
    const archivedDevice = readDeviceId(db);
    if (archivedDevice && archivedDevice !== deviceId) {
      db.prepare("update sync_state set value = ? where key = 'device_id'").run(deviceId ?? randomUUID());
      db.prepare("delete from sync_state where key like 'replacement:%'").run();
      if (hasTable(db, "sync_peers")) db.prepare("delete from sync_peers").run();
    }
    if (db.prepare("select 1 from pragma_table_info('sync_peers') where name = 'pending_replace'").get()) {
      db.prepare("update sync_peers set pending_replace = null where pending_replace is not null").run();
    }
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
