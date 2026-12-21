import { beforeEach, describe, expect, it, vi } from "vitest";

// The host's mobile-data signal, driven by the test.
const metered = vi.hoisted(() => ({ emit: (_value: boolean) => {} }));
vi.mock("@/lib/hibiki", () => ({
  hibiki: { network: { onMeteredChange: (callback: (value: boolean) => void) => { metered.emit = callback; } } },
}));

const { autoQualityCap, isDataSaverActive, recordThroughput, subscribeConnection } = await import("./connectionQuality");
const { usePlayerPrefsStore } = await import("@/stores/playerPrefsStore");
const { useNetworkPrefsStore } = await import("@/stores/networkPrefsStore");

/** A measurement of `mbps` from one 2 MB segment. */
const measure = (mbps: number, url?: string) => recordThroughput(2_000_000, (2_000_000 * 8) / (mbps * 1000), url);

describe("autoQualityCap", () => {
  beforeEach(() => usePlayerPrefsStore.setState({ dataSaver: "auto" }));

  it("leaves a fast Wi-Fi line uncapped", () => {
    metered.emit(false);
    measure(40);
    expect(autoQualityCap()).toBeNull();
  });

  it("holds mobile data to 720p however fast it is, and before anything was measured", () => {
    metered.emit(true);
    expect(autoQualityCap()).toBe(720);
    measure(40);
    expect(autoQualityCap()).toBe(720);
  });

  it("still goes lower on a slow mobile line", () => {
    // A network change forgets the last line's measurement.
    metered.emit(false);
    metered.emit(true);
    measure(2);
    expect(autoQualityCap()).toBe(480);
  });

  it("is not applied with data saver off", () => {
    metered.emit(true);
    usePlayerPrefsStore.setState({ dataSaver: "off" });
    expect(autoQualityCap()).toBeNull();
  });

  it("judges each server by its own speed", () => {
    metered.emit(true);
    metered.emit(false);
    measure(40, "https://p1.fast.test/a");
    measure(2, "https://p1.slow.test/a");
    expect(autoQualityCap("https://p2.slow.test/b")).toBe(480);
    expect(autoQualityCap("https://p2.fast.test/b")).toBeNull();
    // Not played from yet: the line itself is fast.
    expect(autoQualityCap("https://new.test/a")).toBeNull();
  });

  it("stays under the limit set for the kind of network, and says when it changes", () => {
    metered.emit(true);
    metered.emit(false);
    const told = vi.fn();
    const off = subscribeConnection(told);
    useNetworkPrefsStore.setState({ wifiMaxHeight: 480, mobileMaxHeight: 0 });
    expect(told).toHaveBeenCalled();
    expect(autoQualityCap()).toBe(480);
    // A choice of picture, not a poor line.
    expect(isDataSaverActive()).toBe(false);
    metered.emit(true);
    expect(autoQualityCap()).toBeNull();
    useNetworkPrefsStore.setState({ mobileMaxHeight: 360 });
    expect(autoQualityCap()).toBe(360);
    usePlayerPrefsStore.setState({ dataSaver: "on" });
    expect(autoQualityCap()).toBe(360);
    off();
    useNetworkPrefsStore.setState({ wifiMaxHeight: 0, mobileMaxHeight: 720 });
  });
});
