// Whole HLS segments kept on disk for a day: an episode opened again, sought back in or prepared ahead
// (the next one) starts without loading them anew. The counterpart of the page's lib/videoCache.ts, which
// mpv cannot reach.
import { createHash, randomUUID } from "node:crypto";
import fs from "node:fs/promises";
import { mkdirSync, readdirSync, rmSync } from "node:fs";
import path from "node:path";

export const OBJECT_LIMIT_BYTES = 32 * 1024 * 1024;
const MAX_AGE_MS = 24 * 60 * 60 * 1000;

export class SegmentCache {
  private trimming: Promise<void> | null = null;

  constructor(private readonly directory: string, private readonly limitBytes = 200 * 1024 * 1024) {
    mkdirSync(directory, { recursive: true });
    // Left by a download the app was closed in the middle of.
    for (const name of readdirSync(directory)) if (name.endsWith(".part")) rmSync(path.join(directory, name), { force: true });
  }

  /** Without the server's name: the same segment comes from whichever edge host answers. */
  private fileOf(url: string): string {
    return path.join(this.directory, createHash("sha256").update(url.replace(/^[a-z]+:\/\/[^/]*\/?/i, "")).digest("hex"));
  }

  async get(url: string): Promise<{ path: string; size: number } | null> {
    const file = this.fileOf(url);
    const stat = await fs.stat(file).catch(() => null);
    if (!stat?.isFile() || stat.size === 0) return null;
    if (Date.now() - stat.mtimeMs > MAX_AGE_MS) {
      await fs.rm(file, { force: true }).catch(() => undefined);
      return null;
    }
    return { path: file, size: stat.size };
  }

  newPart(): string {
    return path.join(this.directory, `${randomUUID()}.part`);
  }

  async commit(part: string, url: string): Promise<void> {
    // Another request for the same segment may be reading the file that is there: that one is as good.
    await fs.rename(part, this.fileOf(url)).catch(() => fs.rm(part, { force: true }));
    this.trimming ??= this.trim().finally(() => { this.trimming = null; });
    await this.trimming;
  }

  private async files(): Promise<Array<{ path: string; size: number; at: number }>> {
    const names = await fs.readdir(this.directory).catch(() => [] as string[]);
    const files = await Promise.all(names.map(async (name) => {
      const file = path.join(this.directory, name);
      const stat = await fs.stat(file).catch(() => null);
      return stat ? { path: file, size: stat.size, at: stat.mtimeMs } : null;
    }));
    return files.filter((file) => file !== null);
  }

  async size(): Promise<number> {
    return (await this.files()).reduce((sum, file) => sum + file.size, 0);
  }

  async clear(): Promise<void> {
    await Promise.all((await this.files()).map((file) => fs.rm(file.path, { force: true }).catch(() => undefined)));
  }

  private async trim(): Promise<void> {
    const files = (await this.files()).filter((file) => !file.path.endsWith(".part")).sort((a, b) => a.at - b.at);
    let used = files.reduce((sum, file) => sum + file.size, 0);
    for (const file of files) {
      if (used <= this.limitBytes) return;
      // One being read right now stays until the next time.
      if (await fs.rm(file.path).then(() => true, () => false)) used -= file.size;
    }
  }
}
