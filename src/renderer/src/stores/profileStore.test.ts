// @vitest-environment jsdom
import { afterEach, beforeEach, expect, it, vi } from "vitest";

const open = async () => {
  vi.resetModules();
  return (await import("./profileStore")).useProfileStore;
};
beforeEach(() => localStorage.clear());
afterEach(() => vi.restoreAllMocks());

it("draws a nickname once and keeps it", async () => {
  vi.spyOn(Math, "random").mockReturnValue(0.5);
  expect((await open()).getState().nickname).toBe("nightSamurai");
  vi.spyOn(Math, "random").mockReturnValue(0.99);
  expect((await open()).getState().nickname).toBe("nightSamurai");
});

it("gives one to a profile from before, leaving the rest of it alone", async () => {
  localStorage.setItem("hibiki-profile", JSON.stringify({ state: { name: "Me", avatarDataUrl: "data:x", bannerFilename: "b.gif" }, version: 0 }));
  vi.spyOn(Math, "random").mockReturnValue(0);
  expect((await open()).getState()).toMatchObject({ name: "Me", avatarDataUrl: "data:x", bannerFilename: "b.gif", nickname: "sleepyCat" });
});
