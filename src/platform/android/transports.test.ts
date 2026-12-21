// The Android download transport over a stand-in for the native plugin: a cancel that comes while the
// request is still being set up must still stop it.
import { beforeEach, expect, it, vi } from "vitest";

const native = vi.hoisted(() => ({
  open: vi.fn(),
  pipe: vi.fn(),
  cancel: vi.fn(async () => undefined),
  addListener: vi.fn(),
  remove: vi.fn(async () => undefined),
}));

vi.mock("./native", () => ({
  HibikiDownloads: { open: native.open, pipe: native.pipe, cancel: native.cancel, addListener: native.addListener },
  HibikiFiles: {},
  HibikiNet: {},
  HibikiSecure: {},
  namedError: (name: string, message: string) => Object.assign(new Error(message), { name }),
  nativeCode: () => undefined,
  nativeMessage: (error: unknown) => String(error),
}));

const { androidDownloadTransfer } = await import("./transports");

const opened = { status: 200, headers: {}, contentLength: 4 };

beforeEach(() => {
  vi.clearAllMocks();
  native.addListener.mockResolvedValue({ remove: native.remove });
  native.open.mockResolvedValue(opened);
  native.pipe.mockResolvedValue({ bytesWritten: 4 });
});

const fetchWith = (controller: AbortController) =>
  androidDownloadTransfer.fetchToFile({ url: "https://cdn.test/a", filePath: "out", append: false, signal: controller.signal });

it("does not open a download cancelled while its listener was being registered", async () => {
  const controller = new AbortController();
  native.addListener.mockImplementation(async () => {
    controller.abort();
    return { remove: native.remove };
  });
  await expect(fetchWith(controller)).rejects.toMatchObject({ name: "AbortError" });
  expect(native.open).not.toHaveBeenCalled();
  expect(native.remove).toHaveBeenCalled();
});

it("closes and does not write a download cancelled while it was being opened", async () => {
  const controller = new AbortController();
  native.open.mockImplementation(async () => {
    controller.abort();
    return opened;
  });
  await expect(fetchWith(controller)).rejects.toMatchObject({ name: "AbortError" });
  expect(native.pipe).not.toHaveBeenCalled();
  expect(native.cancel).toHaveBeenCalledTimes(2);
});

it("lets go of the cancel handler when the listener cannot be registered", async () => {
  const controller = new AbortController();
  native.addListener.mockRejectedValue(new Error("no plugin"));
  await expect(fetchWith(controller)).rejects.toThrow("no plugin");
  controller.abort();
  expect(native.cancel).not.toHaveBeenCalled();
});
