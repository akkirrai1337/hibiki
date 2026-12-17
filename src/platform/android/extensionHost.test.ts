import { expect, it, vi } from "vitest";
import type { FilesPort } from "../types";
import { AndroidExtensionHost } from "./extensionHost";

vi.mock("./native", () => ({ HibikiNet: {}, namedError: vi.fn() }));

it("skips workers without scripts and reuses the warm pool on resume", () => {
  const created = vi.fn();
  const terminated = vi.fn();
  vi.stubGlobal("Worker", class {
    constructor() { created(); }
    terminate() { terminated(); }
  });
  const files = { stat: vi.fn(async () => null) };
  const host = new AndroidExtensionHost(files as unknown as FilesPort);
  try {
    host.warm([]);
    expect(created).not.toHaveBeenCalled();
    host.warm(["a.js"]);
    expect(created).toHaveBeenCalledTimes(2);
    host.warm(["a.js"]);
    expect(created).toHaveBeenCalledTimes(2);
    expect(files.stat).toHaveBeenCalledWith("a.js");
  } finally {
    host.dispose();
    vi.unstubAllGlobals();
  }
  expect(terminated).toHaveBeenCalledTimes(2);
});
