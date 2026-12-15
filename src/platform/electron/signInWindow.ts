// The OAuth sign-in window: the service's own login page in a real browser window, watched until
// it redirects to hibiki://...-auth. In a dev run no OS handler points at the dev build, so the
// system-browser + deep-link path can go nowhere; catching the redirect here makes sign-in work
// the same in dev and packaged. One window per tracker at a time.
import { BrowserWindow } from "electron";
import { logger } from "../../core/logger";

const openWindows = new Map<string, BrowserWindow>();

export function openSignInWindow(url: string, redirectPrefix: string): Promise<string | null> {
  const existing = openWindows.get(redirectPrefix);
  if (existing && !existing.isDestroyed()) {
    existing.focus();
    return Promise.resolve(null);
  }

  return new Promise((resolve) => {
    // Its own partition per tracker: the login cookies stay between attempts, and never mix
    // with another service's.
    const partition = `persist:tracker-login-${redirectPrefix.replace(/[^a-z0-9]+/gi, "-")}`;
    const win = new BrowserWindow({
      width: 520,
      height: 760,
      autoHideMenuBar: true,
      title: "Sign in",
      webPreferences: { partition, sandbox: true },
    });
    openWindows.set(redirectPrefix, win);

    let settled = false;
    const finish = (redirect: string | null) => {
      if (settled) return;
      settled = true;
      openWindows.delete(redirectPrefix);
      win.removeAllListeners("closed");
      if (!win.isDestroyed()) win.close();
      resolve(redirect);
    };

    // A custom scheme is reached both by a server redirect (will-redirect) and by a script
    // navigation (will-navigate); watch both rather than guess which the service uses.
    const watch = (event: Electron.Event, target: string) => {
      if (!target.toLowerCase().startsWith(redirectPrefix.toLowerCase())) return;
      event.preventDefault();
      logger.info("tracking", `sign-in window reached ${redirectPrefix}`);
      finish(target);
    };
    win.webContents.on("will-redirect", (event, target) => watch(event, target));
    win.webContents.on("will-navigate", (event, target) => watch(event, target));
    win.on("closed", () => finish(null));

    win.loadURL(url).catch((error: unknown) => {
      logger.error("tracking", `sign-in window failed to load: ${error instanceof Error ? error.message : String(error)}`);
      finish(null);
    });
  });
}

/** Closes any sign-in windows still open at quit, like the other pooled windows. */
export function destroyAllSignInWindows(): void {
  for (const win of openWindows.values()) {
    if (!win.isDestroyed()) win.destroy();
  }
  openWindows.clear();
}
