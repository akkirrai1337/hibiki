import type { BridgeHandler, ExtensionWorkerResult } from "../../platform/types";
import type { ExtensionMethod } from "../extensions/methods";
import type { NetFetchResult } from "../extensions/netFetch";
import type { BuiltInSource } from "./types";

const named = (name: "AbortError" | "TimeoutError") => Object.assign(new Error(name), { name });

/** Runs one call of a built-in source, under the contract ExtensionHostPort.run has for a script. */
export function runBuiltIn(
  source: BuiltInSource,
  method: ExtensionMethod,
  args: unknown[],
  stored: Record<string, string>,
  bridge: BridgeHandler,
  { timeoutMs, signal }: { timeoutMs: number; signal?: AbortSignal },
): Promise<ExtensionWorkerResult> {
  const values = { ...stored };
  const writes: Record<string, string | null> = {};
  return new Promise((resolve, reject) => {
    if (signal?.aborted) return reject(named("AbortError"));
    const timer = setTimeout(() => reject(named("TimeoutError")), timeoutMs);
    const onAbort = () => {
      clearTimeout(timer);
      reject(named("AbortError"));
    };
    signal?.addEventListener("abort", onAbort, { once: true });
    const done = (result: ExtensionWorkerResult) => {
      clearTimeout(timer);
      signal?.removeEventListener("abort", onAbort);
      resolve(Object.keys(writes).length > 0 ? { ...result, storageWrites: writes } : result);
    };
    source
      .call(method, args, {
        fetch: (url, options) => bridge("netFetch", { url, options }) as Promise<NetFetchResult>,
        storage: {
          get: (key) => values[key] ?? null,
          set: (key, value) => { values[key] = value; writes[key] = value; },
          remove: (key) => { delete values[key]; writes[key] = null; },
        },
      })
      .then(
        (result) => done({ ok: true, result }),
        (error: unknown) => done({ ok: false, error: error instanceof Error ? error.message : String(error) }),
      );
  });
}
