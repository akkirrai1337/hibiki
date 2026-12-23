import { beforeEach, expect, test, vi } from "vitest";
import type { SyncCandidate } from "@shared/types";

const ensureLocalNetwork = vi.fn();
vi.mock("./native", () => ({ HibikiSync: { ensureLocalNetwork } }));
const { withLocalNetwork } = await import("./localNetwork");

const api = () => ({
  devices: vi.fn(async () => []), remove: vi.fn(async () => undefined), stopPairing: vi.fn(async () => undefined), pairingInfo: vi.fn(async () => null),
  startPairing: vi.fn(async () => ({ code: "123456", expiresAt: 0, closesAt: 0 })), discover: vi.fn(async () => []), pair: vi.fn(), syncNow: vi.fn(async () => undefined),
});

beforeEach(() => ensureLocalNetwork.mockReset());

test("without the permission nothing goes out, and the error names it", async () => {
  ensureLocalNetwork.mockResolvedValue({ granted: false });
  const inner = api();
  const sync = withLocalNetwork(inner);
  for (const call of [() => sync.discover!(), () => sync.startPairing!(), () => sync.pair!({} as SyncCandidate, "1", "merge"), () => sync.syncNow!("a")]) {
    await expect(call()).rejects.toThrow("no-local-network");
  }
  for (const call of [inner.discover, inner.startPairing, inner.pair, inner.syncNow]) expect(call).not.toHaveBeenCalled();
});

test("with it the calls pass on as they are; listing devices never asks", async () => {
  ensureLocalNetwork.mockResolvedValue({ granted: true });
  const inner = api();
  const sync = withLocalNetwork(inner);
  await sync.syncNow!("a");
  expect(inner.syncNow).toHaveBeenCalledWith("a");
  await sync.devices();
  expect(ensureLocalNetwork).toHaveBeenCalledTimes(1);
});
