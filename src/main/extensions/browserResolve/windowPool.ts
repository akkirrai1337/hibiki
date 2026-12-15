// The hidden windows browser resolves run in, kept for a while and reused (see browserResolveHost.ts).
import { BrowserWindow } from "electron";
import { originOf, withTimeout } from "./navigation";

// Every resolve used to build and tear down its own hidden window, which means a full Chromium
// renderer process spawn per embed - paid again for each mirror the fallback chain tries. The
// windows are kept for a while and handed to the next resolve instead.
//
// A pooled window is remembered *together with the referring page it is currently showing*, so a
// second episode from the same source skips that page load entirely - the iframe below is simply
// re-injected into the document already there. The URL is tracked here rather than read back off
// the page on purpose: the decision "do I have a usable referer document" must never be answered
// by a window still showing some *other* embed's page, which is how an iframe ends up injected
// into a stranger's document.
const RESOLVER_WINDOW_IDLE_TTL_MS = 5 * 60_000;
const RESOLVER_WINDOW_RESET_TIMEOUT_MS = 2_000;
const MAX_IDLE_RESOLVER_WINDOWS = 2;

interface IdleResolverWindow {
  window: BrowserWindow;
  /** The referring page loaded in it, or null for a window holding nothing reusable. */
  refererUrl: string | null;
  timer: ReturnType<typeof setTimeout>;
}

const idleResolverWindows: IdleResolverWindow[] = [];

function takeIdleWindow(match: (entry: IdleResolverWindow) => boolean): IdleResolverWindow | null {
  for (let i = idleResolverWindows.length - 1; i >= 0; i--) {
    const entry = idleResolverWindows[i];
    if (!match(entry)) continue;
    idleResolverWindows.splice(i, 1);
    clearTimeout(entry.timer);
    if (entry.window.isDestroyed()) continue;
    return entry;
  }
  return null;
}

/** A pooled window plus whether it already holds `refererUrl` and needs no navigation. */
export function acquireResolverWindow(refererUrl: string | null): { window: BrowserWindow; hasReferer: boolean } {
  if (refererUrl) {
    const matching = takeIdleWindow((entry) => entry.refererUrl === refererUrl);
    if (matching) return { window: matching.window, hasReferer: true };
  }
  const any = takeIdleWindow(() => true);
  if (any) return { window: any.window, hasReferer: false };
  const window = new BrowserWindow({ show: false, webPreferences: { sandbox: true, contextIsolation: true, images: false } });
  // The embed page's own player autoplays while the extractor waits for its stream requests, and a
  // hidden window still has a working audio output - the episode was audible for the seconds this
  // takes, before our own player had even started. Nothing here is ever meant to be heard.
  window.webContents.setAudioMuted(true);
  return { window, hasReferer: false };
}

export async function releaseResolverWindow(win: BrowserWindow, refererUrl: string | null): Promise<void> {
  if (win.isDestroyed()) return;
  if (idleResolverWindows.length >= MAX_IDLE_RESOLVER_WINDOWS) {
    win.destroy();
    return;
  }
  // An embed that broke out of its frame has navigated the window somewhere else entirely; what is
  // on screen decides what this window may be pooled as, not what it was asked to load.
  const held = refererUrl && originOf(win.webContents.getURL()) === originOf(refererUrl) ? refererUrl : null;
  try {
    if (held) {
      // The embed is torn out now rather than at the start of the next resolve. Two reasons: an
      // idle pooled window must not sit there with somebody's player still loading and playing in
      // it, and the next resolve attaches its child-frame listener before injecting - a leftover
      // frame still navigating would be handed to it as though it were the new embed.
      await withTimeout(
        win.webContents.executeJavaScript(`(function () { if (document.body) document.body.innerHTML = ""; })();`),
        RESOLVER_WINDOW_RESET_TIMEOUT_MS,
        "reset timed out",
      );
    } else {
      // Nothing worth keeping, and the page may still be running scripts of its own: the document,
      // and every timer it started, goes away with the navigation.
      await withTimeout(win.loadURL("about:blank"), RESOLVER_WINDOW_RESET_TIMEOUT_MS, "reset timed out");
    }
  } catch {
    if (!win.isDestroyed()) win.destroy();
    return;
  }
  if (win.isDestroyed()) return;
  const timer = setTimeout(() => {
    const index = idleResolverWindows.findIndex((entry) => entry.window === win);
    if (index >= 0) idleResolverWindows.splice(index, 1);
    if (!win.isDestroyed()) win.destroy();
  }, RESOLVER_WINDOW_IDLE_TTL_MS);
  timer.unref?.();
  idleResolverWindows.push({ window: win, refererUrl: held, timer });
}

/** Releases every idle resolver window - called on app quit, alongside browserFetchHost's own. */
export function destroyIdleResolverWindows(): void {
  for (const entry of idleResolverWindows.splice(0)) {
    clearTimeout(entry.timer);
    if (!entry.window.isDestroyed()) entry.window.destroy();
  }
}
