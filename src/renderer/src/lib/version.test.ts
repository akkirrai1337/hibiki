import { describe, expect, it } from "vitest";
import { isExtensionUpdateAvailable, isExtensionVersionNewer, type UpdatableExtension } from "./version";

describe("isExtensionVersionNewer", () => {
  it("compares each component numerically, not as text", () => {
    expect(isExtensionVersionNewer("1.0.10", "1.0.9")).toBe(true);
    expect(isExtensionVersionNewer("1.0.9", "1.0.10")).toBe(false);
    expect(isExtensionVersionNewer("1.2.0", "1.10.0")).toBe(false);
  });

  it("treats missing components as zero", () => {
    expect(isExtensionVersionNewer("1.1", "1.0.9")).toBe(true);
    expect(isExtensionVersionNewer("1.0", "1.0.0")).toBe(false);
  });

  it("never prompts an update for an unparseable version", () => {
    expect(isExtensionVersionNewer("nightly", "1.0.0")).toBe(false);
    expect(isExtensionVersionNewer("1.0.1", "")).toBe(false);
    // Typed as string, but these come from manifest JSON - a manifest with no "version" field
    // reaches here as undefined and used to throw, blanking the Sources screen.
    expect(isExtensionVersionNewer("1.0.1", undefined as unknown as string)).toBe(false);
    expect(isExtensionVersionNewer(undefined as unknown as string, "1.0.0")).toBe(false);
  });
});

describe("isExtensionUpdateAvailable", () => {
  const SOURCE: UpdatableExtension = { id: "apk:1", version: "14.12" };

  it("reports an update when the repository has a newer version", () => {
    expect(isExtensionUpdateAvailable(SOURCE, new Map([["apk:1", "14.11"]]))).toBe(true);
  });

  it("stays quiet when the installed version is current", () => {
    expect(isExtensionUpdateAvailable(SOURCE, new Map([["apk:1", "14.12"]]))).toBe(false);
  });

  it("stays quiet for a source that is not installed", () => {
    expect(isExtensionUpdateAvailable(SOURCE, new Map())).toBe(false);
  });
});
