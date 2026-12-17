// BrowserPort on Android: WebViews (HibikiBrowser plugin) shown in the app's browser layout - a site's
// check, a site, a sign-in page.
import type { BrowserPort, ChallengeSession, HarvestedCookie } from "../types";
import { HibikiBrowser } from "./native";
import { logger } from "../../core/logger";
import { isClearanceCookie } from "@shared/cloudflare";

const POLL_MS = 600;

// Same markers desktop's challengeWindow.ts probes for: a "still challenged?" test, since the app
// cannot know what a source's real page looks like but does know what an interstitial looks like.
const CHALLENGE_PROBE_SCRIPT = `
  (function () {
    var title = (document.title || "").toLowerCase();
    var challenged = /just a moment|attention required|checking your browser|verifying you are human|один момент/.test(title)
      || !!document.querySelector("#challenge-running, #challenge-form, #cf-chl-widget, .cf-browser-verification, #turnstile-wrapper, #anubis_challenge");
    return { challenged: challenged, ready: document.readyState === "complete" };
  })();
`;

function parseCookies(header: string): Array<[string, string]> {
  return header
    .split(";")
    .map((part) => part.trim())
    .filter(Boolean)
    .map((part) => {
      const index = part.indexOf("=");
      return index > 0 ? ([part.slice(0, index), part.slice(index + 1)] as [string, string]) : null;
    })
    .filter((pair): pair is [string, string] => pair !== null);
}

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

async function probe(key: string): Promise<{ challenged: boolean; ready: boolean } | null> {
  try {
    return JSON.parse((await HibikiBrowser.eval({ key, js: CHALLENGE_PROBE_SCRIPT })).value || "null");
  } catch {
    return null;
  }
}

// --- a check passed by the person ---------------------------------------------------------------
// The site shown in the app's browser layout (title, address, close) until its check is gone, then
// the check's own cookies (Cloudflare's or Anubis's) and the WebView's User-Agent go back to core for
// the app's requests. The WebView's cookie store is shared, so APK sources are let through as well.
const SOLVED_SETTLE_MS = 1_000;

/** The check's cookies (shared/cloudflare.ts) the WebView holds for `url` and its parent domains. */
async function cloudflareCookies(url: string): Promise<Map<string, string>> {
  const found = new Map<string, string>();
  for (const candidate of cookieUrlsFor(url)) {
    for (const [name, value] of parseCookies((await HibikiBrowser.cookies({ url: candidate })).value)) {
      if (isClearanceCookie(name) && !found.has(name)) found.set(name, value);
    }
  }
  return found;
}

/** Whether the check has handed out its pass: Cloudflare's cf_clearance or Anubis's auth cookie. */
const hasPass = (cookies: Map<string, string>) => [...cookies.keys()].some((name) => name === "cf_clearance" || name.includes("anubis-auth"));

async function solveChallengeVisibly(url: string): Promise<ChallengeSession | null> {
  const key = `check:${new URL(url).origin}`;
  const host = new URL(url).host;
  let closed = false;
  const listener = await HibikiBrowser.addListener("closed", (event) => {
    if (event.key === key) closed = true;
  });
  try {
    await HibikiBrowser.open({ key, url });
    await HibikiBrowser.show({ key });
    let passedAt = 0;
    let lastState = "";
    for (;;) {
      await sleep(POLL_MS);
      if (closed) {
        // Closed by the person once the check let them through: the clearance is there all the same.
        if (hasPass(await cloudflareCookies(url))) {
          logger.info("cloudflare", `check window for ${host} closed after its pass cookie was set`);
          break;
        }
        return null;
      }
      const state = await probe(key);
      const described = state ? `challenged=${state.challenged}, ready=${state.ready}` : "no answer";
      if (described !== lastState) {
        logger.debug("cloudflare", `check page for ${host}: ${described}`);
        lastState = described;
      }
      // A site whose page never finishes loading (ads, long-polling) still counts once the
      // interstitial is gone and the check has handed out its cookie.
      const through = !!state && !state.challenged && (state.ready || hasPass(await cloudflareCookies(url)));
      if (!through) {
        passedAt = 0;
        continue;
      }
      if (!passedAt) passedAt = Date.now();
      if (Date.now() - passedAt >= SOLVED_SETTLE_MS) break;
    }
    const found = await cloudflareCookies(url);
    return {
      cookies: Object.fromEntries(found),
      cookieHeader: [...found].map(([name, value]) => `${name}=${value}`).join("; "),
      userAgent: (await HibikiBrowser.userAgent()).value,
    };
  } finally {
    await listener.remove();
    if (!closed) await HibikiBrowser.close({ key }).catch(() => {});
  }
}

/**
 * The site shown in the app's browser layout until the person closes it (a check nobody recognises, a
 * sign-in); then every cookie the WebView holds for it and the WebView's User-Agent. The cookie store is
 * shared with APK sources and the hidden pages, so they already carry what the person earned.
 */
async function openSiteVisibly(url: string): Promise<ChallengeSession | null> {
  const key = `site:${new URL(url).origin}`;
  let closed = false;
  const listener = await HibikiBrowser.addListener("closed", (event) => {
    if (event.key === key) closed = true;
  });
  try {
    await HibikiBrowser.open({ key, url });
    await HibikiBrowser.show({ key });
    while (!closed) await sleep(POLL_MS);
    const found = new Map<string, string>();
    for (const candidate of cookieUrlsFor(url)) {
      for (const [name, value] of parseCookies((await HibikiBrowser.cookies({ url: candidate })).value)) {
        if (!found.has(name)) found.set(name, value);
      }
    }
    return {
      cookies: Object.fromEntries(found),
      cookieHeader: [...found].map(([name, value]) => `${name}=${value}`).join("; "),
      userAgent: (await HibikiBrowser.userAgent()).value,
    };
  } finally {
    await listener.remove();
    if (!closed) await HibikiBrowser.close({ key }).catch(() => {});
  }
}

// --- web sign-in ------------------------------------------------------------------------------------
// The site's real sign-in page, shown to the user; done once the session cookie appears, cancelled
// by Back (desktop: closing the window). CookieManager only answers per URL, so the page's own
// address and each parent domain are asked - a session cookie often lands on the bare domain.
const LOGIN_POLL_MS = 700;
const openLogins = new Set<string>();

function cookieUrlsFor(url: string): string[] {
  const { protocol, hostname } = new URL(url);
  const labels = hostname.split(".");
  const urls = [url];
  for (let i = 1; i < labels.length - 1; i++) urls.push(`${protocol}//${labels.slice(i).join(".")}/`);
  return urls;
}

async function login(sourceId: string, url: string, successCookieName: string): Promise<HarvestedCookie[]> {
  if (openLogins.has(sourceId)) throw new Error("A sign-in window for this source is already open");
  if (!URL.canParse(url)) throw new Error(`Source "${sourceId}" declares an invalid web login URL`);
  const key = `login:${sourceId}`;
  openLogins.add(sourceId);
  let closed = false;
  const listener = await HibikiBrowser.addListener("closed", (event) => {
    if (event.key === key) closed = true;
  });
  try {
    await HibikiBrowser.open({ key, url });
    await HibikiBrowser.show({ key });
    for (;;) {
      await sleep(LOGIN_POLL_MS);
      if (closed) throw new Error("Sign-in window closed");
      const found = new Map<string, string>();
      for (const candidate of cookieUrlsFor(url)) {
        for (const [name, value] of parseCookies((await HibikiBrowser.cookies({ url: candidate })).value)) {
          if (!found.has(name)) found.set(name, value);
        }
      }
      if (found.has(successCookieName)) return [...found].map(([name, value]) => ({ name, value }));
    }
  } finally {
    openLogins.delete(sourceId);
    await listener.remove();
    if (!closed) await HibikiBrowser.close({ key }).catch(() => {});
  }
}


export const androidBrowser: BrowserPort = {
  solveChallenge: solveChallengeVisibly,
  openSite: openSiteVisibly,
  login,
  dispose() {},
};
