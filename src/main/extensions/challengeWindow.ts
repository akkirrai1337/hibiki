// The visible half of the Cloudflare flow (core/extensions/cloudflare.ts): the site in a window of
// its own, for as long as the person needs to pass its check. The clearance cookie and this
// browser's User-Agent go back to core for the app's own requests.
import { BrowserWindow } from "electron";
import type { ChallengeSession } from "../../platform/types";
import { isClearanceCookie } from "@shared/cloudflare";

// Markers of an interstitial still running, rather than of the real page: title text Cloudflare
// and its lookalikes use, plus the containers their widget mounts into. Deliberately a "still
// challenged?" test and not a "real page?" test - the app cannot know what any given source's real
// page looks like, but it does know what a challenge looks like.
const CHALLENGE_PROBE_SCRIPT = `
  (function () {
    var title = (document.title || "").toLowerCase();
    var challenged = /just a moment|attention required|checking your browser|verifying you are human|один момент/.test(title)
      || !!document.querySelector("#challenge-running, #challenge-form, #cf-chl-widget, .cf-browser-verification, #turnstile-wrapper, #anubis_challenge");
    return { challenged: challenged, ready: document.readyState === "complete" };
  })();
`;


const POLL_MS = 500;
// Once the check is gone the page is still redirecting and writing its cookie; a short calm spell
// before reading it, so the cookie read is the one the site set after the check.
const SETTLE_MS = 1_000;

export function solveChallengeInWindow(url: string): Promise<ChallengeSession | null> {
  const host = new URL(url).hostname;
  return new Promise((resolve) => {
    const parent = BrowserWindow.getFocusedWindow() ?? BrowserWindow.getAllWindows().find((w) => !w.isDestroyed() && w.isVisible());
    const win = new BrowserWindow({
      width: 520,
      height: 700,
      title: `Cloudflare — ${host}`,
      autoHideMenuBar: true,
      backgroundColor: "#0b0b0e",
      parent: parent ?? undefined,
      webPreferences: { sandbox: true, contextIsolation: true },
    });
    // The page title would otherwise replace ours with "Just a moment...".
    win.on("page-title-updated", (event) => event.preventDefault());

    let settled = false;
    let passedAt = 0;
    const finish = (session: ChallengeSession | null) => {
      if (settled) return;
      settled = true;
      clearInterval(poller);
      if (session) {
        if (!win.isDestroyed()) win.close();
      }
      resolve(session);
    };

    const poll = async () => {
      if (settled || win.isDestroyed()) return;
      let state: { challenged: boolean; ready: boolean } | null = null;
      try {
        state = (await win.webContents.executeJavaScript(CHALLENGE_PROBE_SCRIPT)) as { challenged: boolean; ready: boolean };
      } catch {
        // Between the check and the page it leads to.
      }
      if (!state || state.challenged || !state.ready) {
        passedAt = 0;
        return;
      }
      if (!passedAt) passedAt = Date.now();
      if (Date.now() - passedAt < SETTLE_MS || win.isDestroyed()) return;
      const all = await win.webContents.session.cookies.get({ url });
      const wanted = all.filter((cookie) => isClearanceCookie(cookie.name));
      finish({
        cookies: Object.fromEntries(wanted.map((cookie) => [cookie.name, cookie.value])),
        cookieHeader: wanted.map((cookie) => `${cookie.name}=${cookie.value}`).join("; "),
        userAgent: win.webContents.getUserAgent(),
      });
    };
    const poller = setInterval(() => void poll(), POLL_MS);

    win.on("closed", () => finish(null));
    win.loadURL(url).catch(() => {
      // A failed navigation leaves the window showing the error; closing it is the person's call.
    });
  });
}
