// Host side of the "BROWSER" runtime player-resolver contract (see hibiki-sources/README.md's
// Player resolvers section) - the desktop equivalent of Android's BrowserPlayerWebViewExtractor.
// A resolver like extractors/alloha.js can't get a stream with plain HTTP (the page's own JS picks
// a quality/CDN URL client-side, sometimes only after being told to switch quality); instead it
// exposes Provider.browserScript(linkJson), a plain-JS payload meant to run *inside* the loaded
// embed page and report findings back through a `HibikiResolver.*` bridge - mirrors Android's
// WebView + @JavascriptInterface bridge one-to-one, just backed by a hidden BrowserWindow instead.
import type { PlayerLink } from "@shared/types";
import { subtitleTracksFrom, type ReportedSubtitle } from "@shared/resolverSubtitles";
import { logger } from "../../core/logger";
import { type ScriptTarget, type Capture, BRIDGE_SCRIPT, readPageState, waitForChildFrame } from "./browserResolve/page";
import { resolverUrlLabel, originOf, sleep, withTimeout, loadURLBefore, buildLoadOptions } from "./browserResolve/navigation";
import { MEDIA_URL_PATTERN, PLACEHOLDER_URL_PATTERN, type ResolvedStream, type StreamProbe, buildResult } from "./browserResolve/streams";
import { isBlockedHost, addNetworkCapture, removeNetworkCapture } from "./browserResolve/networkCapture";
import { acquireResolverWindow, releaseResolverWindow } from "./browserResolve/windowPool";

export { destroyIdleResolverWindows } from "./browserResolve/windowPool";

// Probing starts fast and backs off to PROBE_DELAY_MS. A resolver whose page already has its
// stream URL - the common case for a healthy embed - used to sit through a flat 500ms before
// anyone looked; the tail of the loop is unchanged, so a slow page costs exactly what it did.
const FIRST_PROBE_DELAY_MS = 100;
const PROBE_DELAY_MS = 500;
// A player page on poor mobile data loads its scripts slowly before it asks for the stream; the
// limits are sized for that, not for a fast connection (where every resolve ends long before).
const MAX_PROBES = 90;
const TIMEOUT_MS = 45_000;
const SETTLE_MS = 600;

// A request literally for ".../master.m3u8": the player already asked for the playlist that lists every
// rendition, so waiting for more requests to settle can only add renditions it already knows about.
// buildResult still validates it before anything is returned.
const MASTER_PLAYLIST_REQUEST_PATTERN = /\/master(?:[-_.][^/?#]*)?\.m3u8(?:[?#]|$)/i;
// An HLS master playlist lists every rendition, which is exactly what the resolver script spends
// its time collecting one quality at a time. Finding one means the collecting is already done.

/**
 * Runs a BROWSER-runtime resolver's `browserScript` payload against the given EMBED link's page
 * in a hidden BrowserWindow, capturing whatever stream URL(s) it (or a plain <video> element, or
 * the page's own network requests) surface, and returns them in the same shape a plain
 * Provider.resolve() call would - so callers (see runtime.ts) don't need to distinguish the two.
 */
export async function performBrowserResolve(
  link: PlayerLink,
  script: string,
  timeoutMs = TIMEOUT_MS,
  parentUrl?: string | null,
  blockHosts: string[] = [],
): Promise<ResolvedStream[]> {
  // Covers navigation, iframe setup, probing and validation. Previously the clock started only
  // after all navigation had completed, allowing a dead embed page to hang well beyond 25s.
  const deadline = Date.now() + Math.min(TIMEOUT_MS, timeoutMs);
  const resolveStartedAt = Date.now();
  const sourceRefererUrl = link.headers?.Referer ?? link.headers?.referer ?? null;
  let refererUrl = sourceRefererUrl;
  try {
    if (parentUrl) {
      const parsedParentUrl = new URL(parentUrl);
      if (parsedParentUrl.protocol === "http:" || parsedParentUrl.protocol === "https:") {
        refererUrl = parsedParentUrl.href;
      }
    }
  } catch {
    // Keep the source-provided referrer for malformed/non-HTTP resolver context URLs.
  }
  const { window: win, hasReferer } = acquireResolverWindow(refererUrl);
  logger.info("resolve", `browser pipeline started for ${link.playerName ?? "?"}: target=${resolverUrlLabel(link.url)}, window=${hasReferer ? "pooled with referer" : "navigation required"}`);
  const ses = win.webContents.session;
  const networkCaptures: Capture[] = [];
  const capturedRequestHeaders = new Map<string, Record<string, string>>();
  let currentQuality: string | null = null;
  // Only ever true while the referring page itself is loading - see loadRefererDocument.
  let documentOnly = false;
  // The referring page this window may be pooled under afterwards. Set only once the embed is
  // actually running as a child frame of that page - see the iframe branch below.
  let heldRefererUrl: string | null = null;

  // Read once, up front: `win.webContents` throws on a destroyed window, and the cleanup below
  // runs on exactly the paths where the window may already be gone.
  const webContentsId = win.webContents.id;
  addNetworkCapture(
    ses,
    webContentsId,
    (details) => {
      if (MEDIA_URL_PATTERN.test(details.url) && !PLACEHOLDER_URL_PATTERN.test(details.url)) {
        networkCaptures.push({ url: details.url, kind: "network", quality: currentQuality });
      }
      return { cancel: (documentOnly && details.resourceType !== "mainFrame") || isBlockedHost(details.url, blockHosts) };
    },
    (details) => {
      if (MEDIA_URL_PATTERN.test(details.url) && !PLACEHOLDER_URL_PATTERN.test(details.url)) {
        capturedRequestHeaders.set(details.url, { ...details.requestHeaders });
      }
    },
  );

  // The referring page is wanted for one thing only: a document at the right origin to host the
  // iframe from. Its own scripts, stylesheets, fonts and XHRs are dead weight here - the body is
  // wiped and replaced with the iframe immediately afterwards - but loadURL does not resolve until
  // they have all finished, which on a heavy source SPA is most of the time a resolve takes. So
  // everything below the top-level document is cancelled for the duration of that one navigation.
  const loadRefererDocument = async (url: string): Promise<boolean> => {
    const startedAt = Date.now();
    documentOnly = true;
    try {
      await loadURLBefore(win, url, deadline);
      logger.debug("resolve", `browser referer document ready in ${Date.now() - startedAt}ms: ${resolverUrlLabel(url)}`);
      return true;
    } catch (error) {
      // Some referring pages never fully settle even stripped down to their HTML. As long as the
      // window ended up at that origin, embedding the real link below still works.
      const usable = !win.isDestroyed() && originOf(win.webContents.getURL()) === originOf(url);
      logger.warn("resolve", `browser referer navigation failed in ${Date.now() - startedAt}ms; usable=${usable}: ${resolverUrlLabel(url)}; ${String(error)}`);
      return usable;
    } finally {
      documentOnly = false;
    }
  };

  try {
    // A real <iframe src> embed and a direct top-level loadURL() are NOT equivalent from the
    // target server's point of view, even with an identical Referer header: Chromium computes
    // the Sec-Fetch-Site/Sec-Fetch-Dest request headers from the actual navigation's initiator,
    // not from anything supplied via extraHeaders/httpReferrer - a direct loadURL() always
    // reports Sec-Fetch-Site: none, Sec-Fetch-Dest: document (indistinguishable from someone
    // typing the URL into an address bar), whereas a real embed reports cross-site/iframe. Seen
    // live: some resolvers' target pages (Alloha) actively reject the "none" case as suspicious.
    // So the link is embedded inside a real iframe on the resolver's declared referring page
    // instead of navigated to directly - which conveniently also matches what browserScript
    // payloads like alloha.js already expect (they look for `document.querySelector("iframe")`
    // themselves before falling back to searching the top window).
    let target: ScriptTarget = win.webContents;
    // A pooled window already showing this exact referring page needs no navigation at all - the
    // iframe injection below wipes the body first, so what is left of the previous resolve goes
    // with it.
    const refererStartedAt = Date.now();
    const refererReady = refererUrl ? hasReferer || (await loadRefererDocument(refererUrl)) : false;
    const refererMs = Date.now() - refererStartedAt;
    if (refererUrl && refererReady) {
      const frameLoaded = waitForChildFrame(win, Math.max(0, Math.min(8_000, deadline - Date.now())));
      await withTimeout(win.webContents.executeJavaScript(`
        (function () {
          var iframe = document.createElement("iframe");
          iframe.src = ${JSON.stringify(link.url)};
          iframe.referrerPolicy = "unsafe-url";
          iframe.style.cssText = "position:fixed;inset:0;width:100%;height:100%;border:0;";
          iframe.setAttribute("allow", "autoplay");
          if (!document.body) document.documentElement.appendChild(document.createElement("body"));
          document.body.innerHTML = "";
          document.body.appendChild(iframe);
        })();
      `), deadline - Date.now(), "Browser resolver iframe setup timed out");
      const embedStartedAt = Date.now();
      const childFrame = await frameLoaded;
      // The three phases that used to be one opaque wait, so a slow resolve can be attributed:
      // reaching the referring page, the embed frame committing, and the probing after it.
      logger.debug(
        "resolve",
        `embed ready: referer ${refererMs}ms${hasReferer ? " (pooled)" : ""}, frame ${Date.now() - embedStartedAt}ms; target=${resolverUrlLabel(link.url)}`,
      );
      // Falling back to the top frame (rather than throwing) matches the plain-loadURL behavior
      // this replaces when there's no usable Referer to embed against - some resolver still gets
      // a chance to work even without the real cross-site-embed context.
      if (childFrame) {
        target = childFrame;
        // Only now is the window genuinely holding this referring page, with the embed as a child
        // frame of it. Anything that navigated away below must not be pooled under that claim.
        heldRefererUrl = refererUrl;
      } else {
        await loadURLBefore(win, link.url, deadline, buildLoadOptions(link.headers));
      }
    } else {
      await loadURLBefore(win, link.url, deadline, buildLoadOptions(link.headers));
    }

    let started = false;
    let done = false;
    let lastCount = 0;
    const reportedSubtitles: ReportedSubtitle[] = [];
    // Every stream gets the tracks the page reported, whichever probe it was found on.
    const withSubtitles = (streams: ResolvedStream[]): ResolvedStream[] => {
      const subtitles = subtitleTracksFrom(reportedSubtitles, link.url, streams[0]?.headers["User-Agent"]);
      if (subtitles.length > 0) logger.info("resolve", `browser resolver reported ${subtitles.length} subtitle track(s): ${subtitles.map((track) => track.label).join(", ")}`);
      return subtitles.length > 0 ? streams.map((stream) => ({ ...stream, subtitles })) : streams;
    };
    let lastChangeAt = Date.now();
    // One reachability check per URL for the whole resolve, shared between the master-playlist
    // check below and the final validation in buildResult.
    const probes = new Map<string, Promise<StreamProbe>>();
    // `master()` is an explicit part of the resolver contract. Re-fetching declared URLs merely
    // to rediscover #EXT-X-STREAM-INF adds a CDN round trip (or a CORS timeout) after the resolver
    // already did its provider-specific work. Network-only observations remain subject to
    // validation in buildResult(); only deliberate master reports are trusted.
    for (let probe = 0; probe < MAX_PROBES && !done && Date.now() < deadline; probe++) {
      if (!started) {
        // The script is expected to drive its own state machine forward (see alloha.js's
        // switchNext() timer chain) once it finds what it's looking for - re-injecting it after
        // that would just race a second concurrent run, so only retry while it's telling us it
        // isn't ready yet (alloha.js returns the literal string "no-player" for that case).
        // executeJavaScript's return value is the *completion value* of the executed code, same
        // as pasting it into a console - since the script is already its own invoked IIFE
        // ("(function(){...})();"), it must run as a bare expression statement here, not be
        // wrapped in another function, or its "no-player" return gets swallowed into that
        // wrapper's own (undefined) return instead of surfacing to us.
        let result: unknown;
        const scriptStartedAt = Date.now();
        try {
          result = await withTimeout(
            target.executeJavaScript(`${BRIDGE_SCRIPT}\n${script}`),
            deadline - Date.now(),
            "Browser resolver script timed out",
          );
        } catch (error) {
          logger.warn("resolve", `browser extractor script execution failed after ${Date.now() - scriptStartedAt}ms: ${resolverUrlLabel(link.url)}; ${String(error)}`);
          result = "no-player";
        }
        started = result !== "no-player";
        logger.debug("resolve", `browser extractor script executed in ${Date.now() - scriptStartedAt}ms; ready=${started}; target=${resolverUrlLabel(link.url)}`);
      }

      const probeDelay = Math.min(PROBE_DELAY_MS, FIRST_PROBE_DELAY_MS * 2 ** probe);
      await sleep(Math.min(probeDelay, Math.max(0, deadline - Date.now())));
      const probeStartedAt = Date.now();
      const state = await readPageState(target, deadline);
      currentQuality = state.lastQuality; // tags network captures made before the *next* tick
      reportedSubtitles.push(...(state.subtitles ?? []));
      done = state.done;
      if (probe < 8 || done || state.captures.length > 0 || networkCaptures.length > 0) {
        logger.debug("resolve", `browser probe ${probe + 1}: state read ${Date.now() - probeStartedAt}ms; done=${done}; captured=${state.captures.length + networkCaptures.length}; quality=${state.lastQuality ?? "?"}; elapsed=${Date.now() - resolveStartedAt}ms`);
      }

      const masters = state.captures.filter((capture) => capture.kind === "master" && !PLACEHOLDER_URL_PATTERN.test(capture.url));
      if (masters.length > 0) {
        logger.debug("resolve", `master playlist(s) captured on probe ${probe + 1}: ${masters.length}; stopping early`);
        return withSubtitles(await buildResult(masters, [], link, win, target, deadline, probes, capturedRequestHeaders));
      }

      if (networkCaptures.some((capture) => MASTER_PLAYLIST_REQUEST_PATTERN.test(capture.url))) {
        logger.debug("resolve", `master playlist requested by the page on probe ${probe + 1}; stopping early`);
        break;
      }

      const totalCount = state.captures.length + networkCaptures.length + (state.subtitles?.length ?? 0);
      if (totalCount !== lastCount) {
        lastCount = totalCount;
        lastChangeAt = Date.now();
      } else if (totalCount > 0 && Date.now() - lastChangeAt > SETTLE_MS) {
        break;
      }

      if (done) {
        return await withSubtitles(await buildResult(state.captures, networkCaptures, link, win, target, deadline, probes, capturedRequestHeaders));
      }
    }

    const finalState = await readPageState(target, deadline);
    logger.info("resolve", `browser probing finished after ${Date.now() - resolveStartedAt}ms: page=${finalState.captures.length}, network=${networkCaptures.length}; validating candidates`);
    reportedSubtitles.push(...(finalState.subtitles ?? []));
    return withSubtitles(await buildResult(finalState.captures, networkCaptures, link, win, target, deadline, probes, capturedRequestHeaders));
  } finally {
    removeNetworkCapture(webContentsId);
    void releaseResolverWindow(win, heldRefererUrl);
  }
}
