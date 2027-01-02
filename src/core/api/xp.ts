import { and, count, desc, eq, lt, notExists, or } from "drizzle-orm";
import { alias } from "drizzle-orm/sqlite-core";
import type { HibikiApi } from "@shared/hibikiApi";
import type { XpEvent } from "@shared/types";
import { xpEvents } from "../db/schema";
import { getPlatform } from "../platform";
import { requestSync } from "../sync/client";

const getDb = () => getPlatform().db.get();

// Recent-first, capped - a running history is meant to be skimmed, not paginated through.
const HISTORY_LIMIT = 100;

/** The xp-history part of `window.hibiki`. */
export function createXpApi(): HibikiApi["xp"] {
  return {
    async list(): Promise<XpEvent[]> {
      const db = getDb();
      const earlier = alias(xpEvents, "earlier_xp_event");
      return await db.select().from(xpEvents).where(notExists(db.select({ id: earlier.id }).from(earlier).where(and(
        eq(earlier.kind, xpEvents.kind),
        or(lt(earlier.createdAt, xpEvents.createdAt), and(eq(earlier.createdAt, xpEvents.createdAt), lt(earlier.id, xpEvents.id))),
      )))).orderBy(desc(xpEvents.createdAt), desc(xpEvents.kind)).limit(HISTORY_LIMIT).all();
    },
    async count(): Promise<number> {
      return (await getDb().select({ total: count() }).from(xpEvents).get())?.total ?? 0;
    },

    async record(kind: string, xp: number, createdAt: number): Promise<void> {
      const db = getDb();
      if (await db.select({ id: xpEvents.id }).from(xpEvents).where(eq(xpEvents.kind, kind)).get()) return;
      await db.insert(xpEvents).values({ kind, xp, createdAt, uid: `achievement:${kind}` }).onConflictDoNothing({ target: xpEvents.uid }).run();
      requestSync();
    },

    // Only ever clears this log - achievement/level progress is derived from watch time and
    // unlocked tiers (see levelProgress.ts), not from these rows, so this can't accidentally take
    // XP or levels away, just the record of how they were earned.
    async clear(): Promise<void> {
      await getDb().delete(xpEvents).run();
      requestSync();
    },
  };
}
