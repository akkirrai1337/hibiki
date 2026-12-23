// Android 17 on, reaching another device of the same network takes a permission of its own: without it
// every connection there just times out. Asked for at what the person does to sync - looking for a
// device, pairing, showing a code, "sync now" - never by the syncs that run on their own.
import type { HibikiApi } from "@shared/hibikiApi";
import { SyncError } from "../../core/sync/client";
import { HibikiSync } from "./native";

type SyncApi = Omit<HibikiApi["sync"], "onChanged">;

async function ensureLocalNetwork(): Promise<void> {
  const { granted } = await HibikiSync.ensureLocalNetwork();
  if (!granted) throw new SyncError("no-local-network");
}

export function withLocalNetwork(api: SyncApi): SyncApi {
  const asking = <Args extends unknown[], Result>(call: (...args: Args) => Promise<Result>) => async (...args: Args): Promise<Result> => {
    await ensureLocalNetwork();
    return call(...args);
  };
  return { ...api, startPairing: asking(api.startPairing!), discover: asking(api.discover!), pair: asking(api.pair!), syncNow: asking(api.syncNow!) };
}
