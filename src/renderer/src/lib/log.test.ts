// @vitest-environment jsdom
import { expect, it, vi } from "vitest";
import { installGlobalErrorLogging } from "./log";

const append = vi.hoisted(() => vi.fn());
vi.mock("./hibiki", () => ({ hibiki: { logs: { append } } }));

it("writes one line for one error, however many times it is installed", () => {
  vi.spyOn(console, "error").mockImplementation(() => undefined);
  installGlobalErrorLogging();
  installGlobalErrorLogging();
  window.dispatchEvent(new ErrorEvent("error", { message: "synthetic" }));
  window.dispatchEvent(Object.assign(new Event("unhandledrejection"), { reason: "synthetic" }));
  expect(append).toHaveBeenCalledTimes(2);
});
