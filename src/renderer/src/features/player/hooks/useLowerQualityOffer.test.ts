// @vitest-environment jsdom
import { act, cleanup, renderHook } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type { PlayerLink } from "@shared/types";
import { usePlayerPrefsStore } from "@/stores/playerPrefsStore";
import { useLowerQualityOffer } from "./useLowerQualityOffer";

const net = vi.hoisted(() => ({ cap: null as number | null, cellular: false, tell: () => {} }));
vi.mock("@/lib/connectionQuality", () => ({
  autoQualityCap: () => net.cap, isCellular: () => net.cellular,
  subscribeConnection: (listener: () => void) => { net.tell = listener; return () => {}; },
}));
vi.mock("@/lib/log", () => ({ log: { debug: vi.fn(), info: vi.fn(), warn: vi.fn(), error: vi.fn() } }));

const links = [1080, 720, 480].map((height) => ({ type: "DIRECT_HLS", url: `https://c/${height}`, quality: `${height}p`, playerName: "P", translation: "D" }) as PlayerLink);

function setup({ pickedByHand = false, levels = 1 } = {}) {
  const video = document.createElement("video");
  vi.spyOn(video, "paused", "get").mockReturnValue(false);
  const selectQuality = vi.fn();
  const videoRef = { current: video };
  const hlsInstanceRef = { current: { levels: Array(levels).fill({}) } as never };
  const hook = renderHook((props: { link: PlayerLink; pickedByHand: boolean }) => useLowerQualityOffer({
    videoRef, hlsInstanceRef, links, offline: false, selectQuality, ...props,
  }), { initialProps: { link: links[0], pickedByHand } });
  const fire = (name: string) => act(() => { video.dispatchEvent(new Event(name)); });
  const wait = (ms: number) => act(() => { vi.advanceTimersByTime(ms); });
  const stall = (ms: number) => { fire("waiting"); wait(ms); fire("playing"); wait(10_000); };
  fire("playing");
  return { ...hook, fire, wait, stall, selectQuality };
}

beforeEach(() => { vi.useFakeTimers(); net.cap = null; net.cellular = false; usePlayerPrefsStore.setState({ dataSaver: "auto" }); });
afterEach(() => { cleanup(); vi.useRealTimers(); });

it("offers the next quality down after the third stall, and takes it when told to", () => {
  const { result, stall, selectQuality } = setup();
  stall(1000);
  stall(1000);
  expect(result.current.offer).toBeNull();
  stall(1000);
  expect(result.current.offer).toEqual({ reason: "stalls", quality: "720p" });
  expect(selectQuality).not.toHaveBeenCalled();
  act(() => result.current.accept());
  expect(selectQuality).toHaveBeenCalledExactlyOnceWith("720p");
});

it("offers during one long stall, and further down even after an offer was taken", () => {
  const { result, fire, wait, rerender } = setup();
  fire("waiting");
  wait(11_000);
  act(() => result.current.accept());
  rerender({ link: links[1], pickedByHand: true });
  fire("playing");
  fire("waiting");
  wait(11_000);
  expect(result.current.offer?.quality).toBe("480p");
});

it("does not ask again once turned down, by hand or by silence", () => {
  const { result, stall, wait } = setup();
  for (let i = 0; i < 3; i++) stall(1000);
  wait(20_000);
  expect(result.current.offer).toBeNull();
  for (let i = 0; i < 4; i++) stall(1000);
  expect(result.current.offer).toBeNull();
});

it("leaves alone seeks, a quality picked by hand, a stream that adapts itself, and data saver off", () => {
  const seeking = setup();
  for (let i = 0; i < 4; i++) { seeking.fire("seeking"); seeking.stall(1000); }
  expect(seeking.result.current.offer).toBeNull();
  for (const options of [{ pickedByHand: true }, { levels: 3 }]) {
    const { result, stall } = setup(options);
    for (let i = 0; i < 4; i++) stall(1000);
    expect(result.current.offer).toBeNull();
  }
  usePlayerPrefsStore.setState({ dataSaver: "off" });
  const off = setup();
  for (let i = 0; i < 4; i++) off.stall(1000);
  expect(off.result.current.offer).toBeNull();
});

it("offers the mobile limit's quality when Wi-Fi gives way to mobile data", () => {
  const { result } = setup();
  net.cellular = true;
  net.cap = 480;
  act(() => net.tell());
  expect(result.current.offer).toEqual({ reason: "mobile", quality: "480p" });
});
