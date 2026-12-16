import { eq, inArray, sql } from "drizzle-orm";
import { metadataCache as table } from "./db/schema";
import { getPlatform } from "./platform";

export const METADATA_LIMIT = 32 * 1024 * 1024;

export async function trimMetadata(limit = METADATA_LIMIT) {
  const db = getPlatform().db.get();
  const total = await db.select({ bytes: sql<number>`sum(bytes)` }).from(table).get();
  if (!total || total.bytes <= limit) return;
  // Trim in one statement so concurrent writers cannot delete a newly touched entry.
  await db.delete(table).where(sql`key IN (
    SELECT key FROM (
      SELECT key, sum(bytes) OVER (ORDER BY touched DESC, key DESC) AS used FROM metadata_cache
    ) WHERE used > ${limit}
  )`).run();
}

export const DAY = 86_400_000;

export async function clearMetadata(scope: string, id?: string, account = "") {
  try {
    const where = id === undefined ? eq(table.scope, scope) : eq(table.key, JSON.stringify([scope, account, id]));
    await getPlatform().db.get().delete(table).where(where).run();
  } catch {
    // Optional cache storage may be unavailable.
  }
}

export async function readMetadata<T>(scope: string, id: string, account = "", allowExpired = false) {
  try {
    const db = getPlatform().db.get();
    const key = JSON.stringify([scope, account, id]);
    const row = await db.select().from(table).where(eq(table.key, key)).get();
    if (!row || (!allowExpired && row.expires <= Date.now())) return;
    const value = JSON.parse(row.payload) as T;
    if (row.touched < Date.now() - 60_000) {
      await db.update(table).set({ touched: Date.now() }).where(eq(table.key, key)).run();
    }
    return { value, expires: row.expires };
  } catch {
    return undefined;
  }
}

// Imports can contain thousands of names. Keep SQLite bridge calls proportional to batches.
export async function readPublicBatch<T>(scope: string, ids: number[]) {
  const result = new Map<number, T>();
  if (!ids.length) return result;
  try {
    const db = getPlatform().db.get();
    for (let start = 0; start < ids.length; start += 400) {
      const keys = ids.slice(start, start + 400).map(id => JSON.stringify([scope, "", String(id)]));
      const rows = await db.select().from(table).where(inArray(table.key, keys)).all();
      const touched = Date.now();
      const used: string[] = [];
      for (const row of rows) {
        if (row.expires <= touched) continue;
        result.set(Number(JSON.parse(row.key)[2]), JSON.parse(row.payload));
        if (row.touched < touched - 60_000) used.push(row.key);
      }
      if (used.length) await db.update(table).set({ touched }).where(inArray(table.key, used)).run();
    }
  } catch { /* A partial result is usable. */ }
  return result;
}

type CacheItem = { id: string; value: unknown; ttl: number };
export async function writeBatch(scope: string, items: CacheItem[], account = "") {
  if (!items.length) return true;
  try {
    const db = getPlatform().db.get();
    const touched = Date.now();
    for (let start = 0; start < items.length; start += 100) {
      const rows = items.slice(start, start + 100).map(({ id, value, ttl }) => {
        const key = JSON.stringify([scope, account, id]);
        const payload = JSON.stringify(value);
        const bytes = new TextEncoder().encode(key + payload).length;
        return { key, scope, account, payload, expires: Math.min(Number.MAX_SAFE_INTEGER, touched + ttl), touched, bytes };
      });
      if (rows.some(row => row.bytes > METADATA_LIMIT)) {
        await db.delete(table).where(inArray(table.key, rows.map(row => row.key))).run();
        return false;
      }
      await db.insert(table).values(rows).onConflictDoUpdate({ target: table.key, set: {
        payload: sql`excluded.payload`, expires: sql`excluded.expires`, touched, bytes: sql`excluded.bytes`,
      } }).run();
    }
    await trimMetadata();
    return true;
  } catch {
    return false;
  }
}

export async function writeMetadata(scope: string, id: string, value: unknown, ttl: number, account = "") {
  return writeBatch(scope, [{ id, value, ttl }], account);
}
