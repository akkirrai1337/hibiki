// A tracker's sign-in page in a window of the app, watched until it heads for the hibiki://...-auth
// redirect. The system browser needs the OS to hand that link back to the app, which a dev build
// (and some Linux desktops) never gets; catching it here works everywhere the desktop app runs.
//
// Each window starts with an empty, in-memory cookie jar: signing in to a different account must
// not be answered by the last one's session, and no tracker cookie outlives the window's run.
import { BrowserWindow } from "electron";
import { logger } from "../../core/logger";

/** One window per tracker at a time; a second request brings the open one forward. */
const openWindows = new Map<string, BrowserWindow>();
let opened = 0;

export function openSignInWindow(url: string, redirectPrefix: string): Promise<string | null> {
  const existing = openWindows.get(redirectPrefix);
  if (existing && !existing.isDestroyed()) {
    existing.focus();
    return Promise.reject(new Error("A sign-in window for this service is already open"));
  }
  if (!/^https:\/\//i.test(url)) return Promise.reject(new Error("A sign-in page must be https"));

  return new Promise((resolve) => {
    const win = new BrowserWindow({
      width: 520,
      height: 760,
      autoHideMenuBar: true,
      title: "Sign in",
      // No "persist:" prefix: the partition lives in memory and is new for every window.
      webPreferences: { partition: `tracker-sign-in-${++opened}`, sandbox: true, contextIsolation: true, nodeIntegration: false },
    });
    openWindows.set(redirectPrefix, win);
    const prefix = redirectPrefix.toLowerCase();

    let settled = false;
    const finish = (redirect: string | null) => {
      if (settled) return;
      settled = true;
      openWindows.delete(redirectPrefix);
      if (!win.isDestroyed()) win.destroy();
      resolve(redirect);
    };

    // The redirect comes as a server redirect (will-redirect) or a page's own navigation
    // (will-navigate), depending on the service; both are watched.
    const watch = (event: Electron.Event, target: string) => {
      if (!target.toLowerCase().startsWith(prefix)) return;
      event.preventDefault();
      logger.info("tracking", `sign-in window reached ${redirectPrefix}`);
      finish(target);
    };
    win.webContents.on("will-redirect", watch);
    win.webContents.on("will-navigate", watch);
    // A link meant for a new window (a "sign in with..." popup) opens in this one instead.
    win.webContents.setWindowOpenHandler(({ url: target }) => {
      if (/^https:\/\//i.test(target)) void win.loadURL(target).catch(() => undefined);
      return { action: "deny" };
    });
    win.on("closed", () => finish(null));

    win.loadURL(url).catch((error: unknown) => {
      // Aborted by our own preventDefault once the redirect was caught: not a failure.
      if (settled) return;
      logger.warn("tracking", `sign-in window failed to load: ${error instanceof Error ? error.message : String(error)}`);
    });
  });
}

/** At quit, like the other windows the app opens on its own. */
export function destroyAllSignInWindows(): void {
  for (const win of openWindows.values()) {
    if (!win.isDestroyed()) win.destroy();
  }
  openWindows.clear();
}
