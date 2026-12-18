import { describe, expect, it } from "vitest";
import { canRemoveTab, DEFAULT_MOBILE_TABS, MOBILE_TABS, readMobileTabs, tabFor, type MobileTabPath } from "./mobileTabs";

describe("readMobileTabs", () => {
  it("keeps a usable saved bar, without repeats, unknown screens or more than five", () => {
    expect(readMobileTabs(["/sources", "/", "/sources", "/gone", "/profile"])).toEqual(["/sources", "/", "/profile"]);
    expect(readMobileTabs(["/profile", "/", "/catalog", "/search", "/library", "/sources"])).toHaveLength(5);
  });

  it("falls back to the default when there are too few or no way to the settings", () => {
    expect(readMobileTabs(null)).toBe(DEFAULT_MOBILE_TABS);
    expect(readMobileTabs(["/", "/profile"])).toBe(DEFAULT_MOBILE_TABS);
    expect(readMobileTabs(["/", "/catalog", "/search"])).toBe(DEFAULT_MOBILE_TABS);
  });
});

describe("canRemoveTab", () => {
  it("keeps three tabs, and the last of the profile and the settings", () => {
    expect(canRemoveTab(["/", "/catalog", "/profile"], "/")).toBe(false);
    expect(canRemoveTab(["/", "/catalog", "/search", "/profile"], "/profile")).toBe(false);
    expect(canRemoveTab(["/", "/catalog", "/settings", "/profile"], "/profile")).toBe(true);
  });
});

describe("tabFor", () => {
  it("lights a screen's own tab, else the one it is reached from", () => {
    expect(tabFor("/sources", DEFAULT_MOBILE_TABS)).toBe("/profile");
    expect(tabFor("/sources", ["/", "/sources", "/profile"])).toBe("/sources");
    expect(tabFor("/history", DEFAULT_MOBILE_TABS)).toBe("/library");
    expect(tabFor("/history", ["/", "/catalog", "/settings"])).toBe("/settings");
    expect(tabFor("/anime/a/b", DEFAULT_MOBILE_TABS)).toBeNull();
  });

  it("finds a tab for every screen in the smallest bars", () => {
    const bars: MobileTabPath[][] = [["/sources", "/downloads", "/profile"], ["/sources", "/downloads", "/settings"]];
    for (const bar of bars) for (const path of Object.keys(MOBILE_TABS)) expect(tabFor(path, bar), path).not.toBeNull();
  });
});
