import { beforeEach, describe, expect, it, vi } from "vitest";
import type { HttpRequest, HttpResponse, Platform } from "../../platform/types";
import { installPlatform } from "../platform";
import { challengeUrlInError, forgetAllClearances, openSite, forgetClearance, isCloudflareChallenge, rememberClearance, solveChallenge, withClearance } from "./cloudflare";
import { clearNetFetchCache, performNetFetch } from "./netFetch";
import { cloudflareCheckError, cloudflareCheckOf, isClearanceCookie } from "@shared/cloudflare";

vi.mock("../logger", () => ({ logger: { debug: vi.fn(), info: vi.fn(), warn: vi.fn(), error: vi.fn() } }));

const CHALLENGE_HTML = `<!DOCTYPE html><html><head><title>Just a moment...</title></head><body><script>window._cf_chl_opt={cvId:'3'}</script></body></html>`;
const session = { cookies: { cf_clearance: "abc" }, cookieHeader: "cf_clearance=abc", userAgent: "Browser/1.0" };

describe("isCloudflareChallenge", () => {
  it("trusts Cloudflare's own cf-mitigated header", () => {
    expect(isCloudflareChallenge(403, { "cf-mitigated": "challenge" }, "")).toBe(true);
  });

  it("recognises the interstitial by its markup on a Cloudflare error status", () => {
    expect(isCloudflareChallenge(403, { server: "cloudflare" }, CHALLENGE_HTML)).toBe(true);
    expect(isCloudflareChallenge(503, { Server: "cloudflare" }, CHALLENGE_HTML)).toBe(true);
  });

  it("leaves ordinary pages, other servers and firewall blocks alone", () => {
    // A normal page behind Cloudflare loads its challenge-platform script too.
    expect(isCloudflareChallenge(200, { server: "cloudflare" }, `<script src="/cdn-cgi/challenge-platform/scripts/jsd/main.js"></script>`)).toBe(false);
    expect(isCloudflareChallenge(403, { server: "nginx" }, CHALLENGE_HTML)).toBe(false);
    expect(isCloudflareChallenge(403, { server: "cloudflare" }, `<title>Attention Required! | Cloudflare</title><h1>Sorry, you have been blocked</h1>`)).toBe(false);
  });

  it("recognises Anubis's proof-of-work wall, which answers 200 from the site's own server", () => {
    // Trimmed from hdrezka.me's answer to a browser User-Agent (Anubis v1.27, Russian locale).
    const anubis = `<!doctype html><html lang="ru"><head><title>Проверяем, что вы не бот!</title><script id="anubis_version" type="application/json">"v1.27.0"</script><script id="anubis_challenge" type="application/json">{"rules":{"algorithm":"fast","difficulty":2}}</script></head><body><h1 id="title">Проверяем, что вы не бот!</h1></body></html>`;
    expect(isCloudflareChallenge(200, { server: "nginx" }, anubis)).toBe(true);
    expect(isCloudflareChallenge(200, { server: "nginx" }, `<p>anubis_challenge is just a word here</p>`)).toBe(false);
  });

  it("reads the page out of an APK source's give-up message", () => {
    expect(challengeUrlInError("java.io.IOException: Cloudflare challenge could not be solved for https://a.example/x")).toBe("https://a.example/x");
    expect(challengeUrlInError("java.io.IOException: Anubis challenge could not be solved for https://hdrezka.me/films/1.html")).toBe("https://hdrezka.me/films/1.html");
    expect(challengeUrlInError("HTTP 500")).toBeNull();
  });
});

describe("isClearanceCookie", () => {
  it("takes the checks' own cookies and nothing of the site's", () => {
    for (const name of ["cf_clearance", "__cf_bm", "cf_chl_rc_m", "techaro.lol-anubis-auth-d82da6a5", "within.website-x-cmd-anubis-auth"]) expect(isClearanceCookie(name), name).toBe(true);
    for (const name of ["PHPSESSID", "dle_user_id", "techaro.lol-anubis-cookie-verification-d82da6a5"]) expect(isClearanceCookie(name), name).toBe(false);
  });
});

describe("clearances", () => {
  beforeEach(() => forgetClearance("https://site.example/"));

  it("a reset names the sites it forgot to the APK sources, which expire the checks' cookies there", () => {
    const resetClearances = vi.fn(async () => {});
    installPlatform({ apkSources: { resetClearances } } as unknown as Platform);
    rememberClearance("https://hdrezka.me/films/1.html", { ...session, cookies: { "techaro.lol-anubis-auth-d82da6a5": "jwt" } });
    forgetAllClearances();
    expect(resetClearances).toHaveBeenCalledWith(["https://hdrezka.me/"]);
    expect(withClearance("https://hdrezka.me/", {})).toBeNull();
  });

  it("adds the cookie and the browser's agent for the site and its subdomains only", () => {
    rememberClearance("https://site.example/page", session);
    expect(withClearance("https://api.site.example/v1", { "user-agent": "Mine/1.0", Cookie: "sid=1; cf_clearance=old", Referer: "r" })).toEqual({
      Referer: "r",
      Cookie: "sid=1; cf_clearance=abc",
      "User-Agent": "Browser/1.0",
    });
    expect(withClearance("https://other.example/", {})).toBeNull();
  });

  it("is dropped once the site challenges a request that carried it", async () => {
    installPlatform({
      http: { request: async (): Promise<HttpResponse> => ({ status: 403, url: "", headers: { "cf-mitigated": ["challenge"] }, body: CHALLENGE_HTML }) },
    } as unknown as Platform);
    clearNetFetchCache();
    rememberClearance("https://site.example/", session);
    await performNetFetch("https://site.example/list");
    expect(withClearance("https://site.example/", {})).toBeNull();
  });
});

describe("solveChallenge", () => {
  it("keeps the clearance the window earned, and shares one window per site", async () => {
    const requests: HttpRequest[] = [];
    const solve = vi.fn(async () => session);
    installPlatform({
      browser: { solveChallenge: solve },
      http: { request: async (request: HttpRequest): Promise<HttpResponse> => { requests.push(request); return { status: 200, url: "", headers: {}, body: "ok" }; } },
    } as unknown as Platform);
    clearNetFetchCache();
    const [a, b] = await Promise.all([solveChallenge("https://passed.example/a"), solveChallenge("https://passed.example/b")]);
    expect([a, b]).toEqual([true, true]);
    expect(solve).toHaveBeenCalledTimes(1);
    await performNetFetch("https://passed.example/data");
    expect(requests[0].headers).toMatchObject({ Cookie: "cf_clearance=abc", "User-Agent": "Browser/1.0" });
  });

  it("reports a window closed without passing", async () => {
    installPlatform({ browser: { solveChallenge: async () => null } } as unknown as Platform);
    expect(await solveChallenge("https://closed.example/")).toBe(false);
  });
});

describe("the error that names the check", () => {
  it("survives being wrapped on its way across IPC", () => {
    const error = cloudflareCheckError("demo", "https://site.example/list?page=2");
    const wrapped = new Error(`Error invoking remote method 'source:latest': ${error.message}`);
    expect(cloudflareCheckOf(wrapped)).toEqual({ url: "https://site.example/list?page=2", host: "site.example" });
    expect(cloudflareCheckOf(new Error("HTTP 500"))).toBeNull();
  });
});

describe("openSite", () => {
  it("keeps every cookie the window held and hands them to the APK sources, once it is closed", async () => {
    const applyClearance = vi.fn(async () => {});
    const openSiteWindow = vi.fn(async () => ({ cookies: { PHPSESSID: "s", dle_user_id: "7" }, cookieHeader: "PHPSESSID=s; dle_user_id=7", userAgent: "Browser/1.0" }));
    installPlatform({ browser: { openSite: openSiteWindow }, apkSources: { applyClearance } } as unknown as Platform);
    expect(await openSite("https://hdrezka.fi/films/1.html")).toBe(true);
    expect(applyClearance).toHaveBeenCalledWith("https://hdrezka.fi/films/1.html", expect.objectContaining({ userAgent: "Browser/1.0" }));
    // A JS source's next request to the site carries the sign-in, with the window's User-Agent.
    expect(withClearance("https://hdrezka.fi/ajax", { "User-Agent": "Mine" })).toEqual({ Cookie: "PHPSESSID=s; dle_user_id=7", "User-Agent": "Browser/1.0" });
  });

  it("reports a window that left nothing to read, and joins a second request for the same site", async () => {
    let finish: (value: null) => void = () => {};
    const openSiteWindow = vi.fn(() => new Promise<null>((resolve) => { finish = resolve; }));
    installPlatform({ browser: { openSite: openSiteWindow } } as unknown as Platform);
    const first = openSite("https://other.example/a");
    const second = openSite("https://other.example/b");
    finish(null);
    expect(await Promise.all([first, second])).toEqual([false, false]);
    expect(openSiteWindow).toHaveBeenCalledTimes(1);
  });
});
