import { expect, it } from "vitest";
import { isValidProxy, parseProxy, proxyAddress } from "./proxy";

it("reads the three kinds, with or without a login", () => {
  expect(parseProxy("http://127.0.0.1:8080")).toEqual({ scheme: "http", host: "127.0.0.1", port: 8080, username: "", password: "" });
  expect(parseProxy(" socks5://user:p%40ss@proxy.example:1080/ ")).toEqual({ scheme: "socks5", host: "proxy.example", port: 1080, username: "user", password: "p@ss" });
  expect(parseProxy("https://h:443")?.scheme).toBe("https");
});

it("refuses what is not an address with a port", () => {
  for (const bad of ["", "host:80", "ftp://h:21", "http://h", "http://h:0", "http://h:99999", "http://h:80/path", "http://:80"]) expect(parseProxy(bad)).toBeNull();
});

it("accepts an empty field as no proxy", () => {
  expect(isValidProxy("")).toBe(true);
  expect(isValidProxy("  ")).toBe(true);
  expect(isValidProxy("nonsense")).toBe(false);
});

it("gives the address without the login", () => {
  expect(proxyAddress(parseProxy("socks5://u:p@h:1080")!)).toBe("socks5://h:1080");
  expect(proxyAddress(parseProxy("http://[::1]:3128")!)).toBe("http://[::1]:3128");
});
