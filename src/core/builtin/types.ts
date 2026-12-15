// What a source built into the app is made of. It answers the same calls as an installed one
// (extensions/methods.ts) and is run through the same path in ExtensionRuntime, so the title
// snapshots, the request cache, the stored session and the site checks all work for it unchanged.
import type { ExtensionMethod } from "../extensions/methods";
import type { NetFetchOptions, NetFetchResult } from "../extensions/netFetch";

export interface SourceStorage {
  get(key: string): string | null;
  set(key: string, value: string): void;
  remove(key: string): void;
}

/** What one call works with: the host's HTTP and the source's own stored values. */
export interface SourceContext {
  fetch(url: string, options?: NetFetchOptions): Promise<NetFetchResult>;
  storage: SourceStorage;
}

export interface BuiltInSource {
  id: string;
  /** The Aniyomi extension that opens this source's players (videoPackage.ts). */
  videoPackage: string;
  call(method: ExtensionMethod, args: unknown[], context: SourceContext): Promise<unknown>;
}
