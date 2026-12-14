// A title's snapshot (titleSnapshots.ts) standing in for its source: the bridge that answers a call
// from it, and the episode list read through it.
import type { AnimeTitle, PlaybackGroup } from "@shared/types";
import type { BridgeHandler } from "../../platform/types";
import { getCachedAnime } from "../offlineCache";
import { logger } from "../logger";
import type { ExtensionMethod } from "./methods";
import type { NetFetchResult } from "./netFetch";
import { markVerified, readSnapshot, requestKey, usable, versionOf, writeSnapshot, type TitleSnapshot } from "./titleSnapshots";

/** What a call does with a title's snapshot: answers from `serve`, and keeps in `record` what it
 * had to download (titleSnapshots.ts). */
export interface SnapshotSession {
  serve?: Record<string, NetFetchResult>;
  record?: Record<string, NetFetchResult>;
}

const isGet = (options: { method?: string } | undefined) => (options?.method ?? "GET").toUpperCase() === "GET";

/** A bridge that answers a call's GETs from a snapshot and records the ones it downloads. */
export function throughSnapshot(forward: BridgeHandler, session: SnapshotSession): BridgeHandler {
  const keep = (key: string, result: unknown) => {
    const response = result as NetFetchResult | undefined;
    if (session.record && response && response.status === 200 && !response.error) session.record[key] = response;
  };
  return async (kind, payload) => {
    if (kind === "netFetch") {
      const options = payload.options as { method?: string; headers?: Record<string, string> } | undefined;
      if (!isGet(options)) return forward(kind, payload);
      const key = requestKey(payload.url as string, options?.headers);
      const stored = session.serve?.[key];
      if (stored) return stored;
      const result = await forward(kind, payload);
      keep(key, result);
      return result;
    }
    if (kind === "netFetchAll") {
      const requests = (payload.requests as Array<{ url: string; options?: { method?: string; headers?: Record<string, string> } }>) ?? [];
      const keys = requests.map((request) => (isGet(request.options) ? requestKey(request.url, request.options?.headers) : null));
      const results: unknown[] = keys.map((key) => (key ? session.serve?.[key] : undefined));
      const missing = results.map((result, index) => (result === undefined ? index : -1)).filter((index) => index >= 0);
      if (missing.length > 0) {
        const fetched = (await forward(kind, { ...payload, requests: missing.map((index) => requests[index]) })) as unknown[];
        missing.forEach((index, i) => {
          results[index] = fetched[i];
          const key = keys[index];
          if (key) keep(key, fetched[i]);
        });
      }
      return results;
    }
    return forward(kind, payload);
  };
}

/** What reading through a snapshot needs from the runtime. */
export interface SnapshotHost {
  run<T>(method: ExtensionMethod, sourceId: string, args: unknown[], options: { snapshot: SnapshotSession }): Promise<T>;
  getTitleCore(sourceId: string, id: string): Promise<AnimeTitle>;
}

/**
 * The episode list from the title's snapshot while it holds (titleSnapshots.ts), else from the
 * source - and then what the source downloaded for it becomes the new snapshot, under the
 * details' version as they are now (read alongside: the title page asks for them at the same
 * moment, and shareRead makes that one request).
 */
export async function playbackGroupsThroughSnapshot(host: SnapshotHost, sourceId: string, titleId: string): Promise<PlaybackGroup[]> {
  const snapshot = await snapshotFor(host, sourceId, titleId, "list");
  if (snapshot) {
    const added: Record<string, NetFetchResult> = {};
    const groups = await host.run<PlaybackGroup[]>("getPlaybackGroups", sourceId, [titleId], { snapshot: { serve: snapshot.responses, record: added } });
    if (Object.keys(added).length > 0) await writeSnapshot(sourceId, titleId, { ...snapshot, responses: { ...snapshot.responses, ...added } });
    logger.debug("ext", `${sourceId}.getPlaybackGroups(${titleId}) from its snapshot${Object.keys(added).length ? `, ${Object.keys(added).length} request(s) added` : ""}`);
    return groups;
  }
  const recorded: Record<string, NetFetchResult> = {};
  const [groups, details] = await Promise.all([
    host.run<PlaybackGroup[]>("getPlaybackGroups", sourceId, [titleId], { snapshot: { record: recorded } }),
    host.getTitleCore(sourceId, titleId).catch(() => null),
  ]);
  if (Object.keys(recorded).length > 0) {
    const now = Date.now();
    await writeSnapshot(sourceId, titleId, { version: versionOf(details), savedAt: now, verifiedAt: now, responses: recorded });
  }
  return groups;
}

/**
 * The title's snapshot if it may stand in for the source now, checking the light details when
 * it is due to (titleSnapshots.usable). Null when there is none, it is too old, or the details
 * say something new came out.
 */
export async function snapshotFor(host: SnapshotHost, sourceId: string, titleId: string, purpose: "list" | "links"): Promise<TitleSnapshot | null> {
  const snapshot = await readSnapshot(sourceId, titleId);
  if (!snapshot) return null;
  const cached = await getCachedAnime(sourceId, titleId).catch(() => null);
  const verdict = usable(snapshot, purpose, cached ? versionOf(cached) : undefined);
  if (verdict === "yes") return snapshot;
  if (verdict === "no") return null;
  const details = await host.getTitleCore(sourceId, titleId).catch(() => null);
  if (!details) return null;
  const version = versionOf(details);
  if (version !== snapshot.version) {
    logger.info("ext", `${sourceId}/${titleId}: details changed (${snapshot.version} -> ${version}), episode list is downloaded again`);
    return null;
  }
  await markVerified(sourceId, titleId, snapshot, version);
  return snapshot;
}
