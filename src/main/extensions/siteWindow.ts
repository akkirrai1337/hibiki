// A source's site in a window of its own, for a person to do whatever the site wants of them: pass a
// check nobody recognises, sign in, accept a notice (core/extensions/cloudflare.ts, openSite). Unlike the
// check window (challengeWindow.ts), which knows when a check is gone, nothing here knows when the person
// is done, so the window stays until they close it - and then everything the site left in it is taken
// (every cookie, a sign-in's among them) with the window's User-Agent, for the source's later requests.
// The window shares the default session with the hidden pages, so they see the same cookies.
import { BrowserWindow } from "electron";
import type { ChallengeSession } from "../../platform/types";

export function openSiteInWindow(url: string): Promise<ChallengeSession | null> {
  const host = new URL(url).hostname;
  return new Promise((resolve) => {
    const parent = BrowserWindow.getFocusedWindow() ?? BrowserWindow.getAllWindows().find((w) => !w.isDestroyed() && w.isVisible());
    const win = new BrowserWindow({
      width: 1000,
      height: 760,
      title: host,
      autoHideMenuBar: true,
      backgroundColor: "#0b0b0e",
      parent: parent ?? undefined,
      webPreferences: { sandbox: true, contextIsolation: true },
    });
    // The page's own title would hide whose site this is.
    win.on("page-title-updated", (event) => event.preventDefault());
    // Read before the window goes: nothing of it can be asked once it is destroyed.
    const session = win.webContents.session;
    const userAgent = win.webContents.getUserAgent();
    win.on("closed", () => {
      session.cookies
        .get({ url })
        .then((all) =>
          resolve({
            cookies: Object.fromEntries(all.map((cookie) => [cookie.name, cookie.value])),
            cookieHeader: all.map((cookie) => `${cookie.name}=${cookie.value}`).join("; "),
            userAgent,
          }),
        )
        .catch(() => resolve(null));
    });
    win.loadURL(url).catch(() => {
      // A failed navigation leaves the window showing the error; closing it is the person's call.
    });
  });
}
