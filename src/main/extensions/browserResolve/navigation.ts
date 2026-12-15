// Timing and navigation helpers for the browser resolver: timeouts, loading a URL before the deadline,
// the referrer-aware load options, and a short label for a URL in the log.
import { BrowserWindow } from "electron";

const NAVIGATION_TIMEOUT_MS = 20_000;

export function resolverUrlLabel(raw: string): string {
  try {
    const url = new URL(raw);
    const tail = url.pathname.split("/").filter(Boolean).slice(-2).map((part) =>
      part.length > 24 ? `${part.slice(0, 8)}…` : part,
    ).join("/");
    return `${url.host}/${tail || "…"}${url.search ? "?…" : ""}`;
  } catch {
    return "<invalid-url>";
  }
}

export function originOf(url: string): string | null {
  try {
    return new URL(url).origin;
  } catch {
    return null;
  }
}

export function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

export async function withTimeout<T>(promise: Promise<T>, timeoutMs: number, message: string): Promise<T> {
  if (timeoutMs <= 0) throw new Error(message);
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    return await Promise.race([
      promise,
      new Promise<never>((_resolve, reject) => {
        timer = setTimeout(() => reject(new Error(message)), timeoutMs);
      }),
    ]);
  } finally {
    if (timer) clearTimeout(timer);
  }
}

export async function loadURLBefore(win: BrowserWindow, url: string, deadline: number, options?: Electron.LoadURLOptions): Promise<void> {
  const timeoutMs = Math.min(NAVIGATION_TIMEOUT_MS, deadline - Date.now());
  try {
    await withTimeout(win.loadURL(url, options), timeoutMs, `Navigation timed out for ${url}`);
  } catch (error) {
    if (!win.isDestroyed()) win.webContents.stop();
    throw error;
  }
}

export function buildLoadOptions(headers?: Record<string, string> | null): Electron.LoadURLOptions | undefined {
  if (!headers || Object.keys(headers).length === 0) return undefined;
  const options: Electron.LoadURLOptions = {};
  const extra: string[] = [];
  for (const [key, value] of Object.entries(headers)) {
    // Chromium computes Referer itself from its own referrer-policy engine for a top-level
    // navigation and does not honor one supplied through the generic extraHeaders string -
    // loadURL has a dedicated httpReferrer option for exactly this (seen live: a plain Node
    // fetch() with this same Referer got Alloha's real player page, but loadURL with it folded
    // into extraHeaders still got the "content not found" anti-hotlink response).
    if (key.toLowerCase() === "referer" || key.toLowerCase() === "referrer") options.httpReferrer = value;
    else extra.push(`${key}: ${value}`);
  }
  if (extra.length > 0) options.extraHeaders = extra.join("\n");
  return options;
}
