import { and, desc, eq, inArray, lte } from "drizzle-orm";
import { metadataCache as table } from "./db/schema";
import { getPlatform } from "./platform";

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
    return { value: JSON.parse(row.payload) as T, expires: row.expires };
  } catch {
    return undefined;
  }
}

export async function writeMetadata(scope: string, id: string, value: unknown, ttl: number, account = "") {
  try {
    const db = getPlatform().db.get();
    const touched = Date.now();
    const key = JSON.stringify([scope, account, id]);
    const fields = { payload: JSON.stringify(value), expires: touched + ttl, touched };
    await db.insert(table).values({ key, scope, account, ...fields }).onConflictDoUpdate({ target: table.key, set: fields }).run();
    await db.delete(table).where(and(eq(table.scope, scope), lte(table.expires, touched))).run();
    const overflow = db.select({ key: table.key }).from(table).where(eq(table.scope, scope))
      .orderBy(desc(table.touched), desc(table.key)).limit(-1).offset(5000);
    await db.delete(table).where(inArray(table.key, overflow)).run();
  } catch {
    // Cache failures must never turn a successful remote request into a failed operation.
  }
}
