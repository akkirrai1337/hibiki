// The resolver's side inside the embed page: the HibikiResolver bridge, reading what it reported, and
// waiting for the embed frame.
import { BrowserWindow } from "electron";
import { type ReportedSubtitle } from "@shared/resolverSubtitles";
import { withTimeout } from "./navigation";

// Anything that can run JS in a given browsing context and give back its completion value - a
// plain WebContents (no wrapper iframe was used) or an Electron WebFrameMain for a specific
// subframe (see performBrowserResolve's iframe path). Electron's WebFrameMain.executeJavaScript
// runs from the privileged browser process, so - unlike page-level JS - it isn't blocked by the
// same-origin policy that stops the *parent* page from reaching into a cross-origin iframe.
export interface ScriptTarget {
  executeJavaScript(code: string): Promise<unknown>;
}

export type CaptureKind = "master" | "video" | "audio" | "stream" | "network";

export interface Capture {
  url: string;
  kind: CaptureKind;
  quality: string | null;
  /** The audio track it carries, when the resolver reported several (HibikiResolver.track). */
  track?: string | null;
}

// Defines window.HibikiResolver (the JS-side half of the bridge) plus a fallback video-element
// watcher for pages that never call the bridge themselves but do end up setting a real <video>
// src - mirrors Android's fixed VIDEO_ELEMENT_PROBE snippet appended to every probe.
export const BRIDGE_SCRIPT = `
  window.__hibikiDone = false;
  window.__hibikiCaptures = window.__hibikiCaptures || [];
  window.__hibikiLastQuality = null;
  window.__hibikiLastTrack = null;
  window.HibikiResolver = {
    quality: function (label) { window.__hibikiLastQuality = label == null ? null : String(label); },
    // One of several streams of the same episode that differ only in sound (Alloha's audio tracks).
    track: function (label) { window.__hibikiLastTrack = label == null ? null : String(label); },
    master: function (url) { window.__hibikiCaptures.push({ kind: "master", url: String(url), quality: window.__hibikiLastQuality, track: window.__hibikiLastTrack }); },
    video: function (url) { window.__hibikiCaptures.push({ kind: "video", url: String(url), quality: window.__hibikiLastQuality, track: window.__hibikiLastTrack }); },
    audio: function (url) { window.__hibikiCaptures.push({ kind: "audio", url: String(url), quality: window.__hibikiLastQuality, track: window.__hibikiLastTrack }); },
    stream: function (url) { window.__hibikiCaptures.push({ kind: "stream", url: String(url), quality: window.__hibikiLastQuality, track: window.__hibikiLastTrack }); },
    subtitle: function (url, label, language) {
      window.__hibikiSubtitles = window.__hibikiSubtitles || [];
      window.__hibikiSubtitles.push({ url: url == null ? null : String(url), label: label == null ? null : String(label), language: language == null ? null : String(language) });
    },
    done: function () { window.__hibikiDone = true; },
  };
  if (!window.__hibikiVideoWatcherInstalled) {
    window.__hibikiVideoWatcherInstalled = true;
    (function watchVideoElement() {
      var seen = null;
      function check() {
        var v = document.querySelector("video");
        if (v && v.currentSrc && v.currentSrc !== seen && /\\.m3u8(\\?|#|$)/i.test(v.currentSrc)) {
          seen = v.currentSrc;
          window.HibikiResolver.stream(v.currentSrc);
        }
      }
      document.addEventListener("loadedmetadata", check, true);
      document.addEventListener("canplay", check, true);
      document.addEventListener("playing", check, true);
      setInterval(check, 1000);
    })();
  }
`;

interface PageState {
  done: boolean;
  captures: Capture[];
  lastQuality: string | null;
  subtitles?: ReportedSubtitle[];
}

export async function readPageState(target: ScriptTarget, deadline: number): Promise<PageState> {
  try {
    return (await withTimeout(
      target.executeJavaScript(
        `({ done: window.__hibikiDone === true, captures: window.__hibikiCaptures || [], lastQuality: window.__hibikiLastQuality || null, subtitles: window.__hibikiSubtitles || [] })`,
      ),
      deadline - Date.now(),
      "Browser resolver state probe timed out",
    )) as PageState;
  } catch {
    return { done: false, captures: [], lastQuality: null };
  }
}

/** Waits for the iframe injected by performBrowserResolve to finish its own navigation, then
 * returns the WebFrameMain for it - or null if none showed up in time, so the caller can fall
 * back to treating the top frame as the target instead of hanging forever. */
/**
 * The embed frame, as soon as it is usable - which is when its document has committed, not when
 * the last of its fonts and stylesheets has arrived.
 *
 * Waiting for did-frame-finish-load meant waiting out every trailing subresource of the embed page
 * before the resolver script was allowed to look at it, on the assumption that the player would
 * not exist before then. It usually exists far earlier, and when it does not the probe loop
 * already handles that case: the script answers "no-player" and is re-injected on the next probe,
 * a hundred milliseconds later. So the earlier of the two signals wins.
 */
export function waitForChildFrame(win: BrowserWindow, timeoutMs: number): Promise<Electron.WebFrameMain | null> {
  return new Promise((resolve) => {
    let settled = false;
    const finish = (frame: Electron.WebFrameMain | null) => {
      if (settled) return;
      settled = true;
      win.webContents.removeListener("did-frame-finish-load", onFrameLoad);
      win.webContents.removeListener("did-frame-navigate", onFrameNavigate);
      resolve(frame);
    };
    const findFrame = (frameProcessId: number, frameRoutingId: number): Electron.WebFrameMain | undefined =>
      win.webContents.mainFrame.framesInSubtree.find(
        (f) => f.processId === frameProcessId && f.routingId === frameRoutingId,
      );
    const onFrameLoad = (_event: unknown, isMainFrame: boolean, frameProcessId: number, frameRoutingId: number) => {
      if (isMainFrame) return;
      const frame = findFrame(frameProcessId, frameRoutingId);
      if (frame) finish(frame);
    };
    const onFrameNavigate = (
      _event: unknown,
      _url: string,
      httpResponseCode: number,
      _httpStatusText: string,
      isMainFrame: boolean,
      frameProcessId: number,
      frameRoutingId: number,
    ) => {
      // A frame that committed an error page has nothing to run a resolver script in; let the
      // finish-load path or the timeout answer for it instead.
      if (isMainFrame || httpResponseCode >= 400) return;
      const frame = findFrame(frameProcessId, frameRoutingId);
      if (frame) finish(frame);
    };
    win.webContents.on("did-frame-finish-load", onFrameLoad);
    win.webContents.on("did-frame-navigate", onFrameNavigate);
    setTimeout(() => finish(null), timeoutMs);
  });
}
