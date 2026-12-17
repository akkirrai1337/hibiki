import { createContext, useContext, useEffect, useLayoutEffect, useRef, useSyncExternalStore } from "react";
import { hibiki } from "@/lib/hibiki";

/**
 * The phone layout: the Android build marks <html> with `mobile` before the first paint (see
 * vite.android.config.ts). Never true on desktop, however narrow the window - the desktop layout
 * stays exactly as it is.
 */
export const isMobile = document.documentElement.classList.contains("mobile");

/** Phone search remembers what it last searched, so opening it again (MobileSearchButton) shows it. */
export const mobileSearchMemory = { query: "" };

// --- the system Back key ------------------------------------------------------------------------
// Whatever is on top answers first: an open sheet or menu registers a handler while it is open and
// closes itself; with none open, Back steps back through the app's history, and on the first screen
// it leaves to the launcher, as other apps do.

const backHandlers: Array<{ current: () => void }> = [];

/**
 * False inside a kept-alive page that is not the one on screen (__root keeps visited tabs mounted).
 * A sheet left open on such a page - a settings category, say - must not keep Back: it took the first
 * Back on whatever screen came next and closed itself out of sight, and the gesture looked swallowed.
 */
export const PageActiveContext = createContext(true);

function subscribeVisibility(listener: () => void) {
  document.addEventListener("visibilitychange", listener);
  return () => document.removeEventListener("visibilitychange", listener);
}
const isDocumentVisible = () => !document.hidden;

/** Kept-alive screens should pause decorative media and UI polling when hidden. */
export function usePageVisible() {
  const active = useContext(PageActiveContext);
  const visible = useSyncExternalStore(subscribeVisibility, isDocumentVisible);
  return active && visible;
}

/** While `active`, Back calls `onBack` instead of navigating - for sheets, menus and overlays. */
export function useBackHandler(active: boolean, onBack: () => void): void {
  const handler = useRef(onBack);
  handler.current = onBack;
  const pageActive = useContext(PageActiveContext);
  const on = active && pageActive;
  useEffect(() => {
    if (!on || !isMobile) return;
    const entry = { current: () => handler.current() };
    backHandlers.push(entry);
    return () => {
      const index = backHandlers.indexOf(entry);
      if (index >= 0) backHandlers.splice(index, 1);
    };
  }, [on]);
}

/**
 * Wires the Back key once, for the whole session. `goBack` steps the router's history; `goUp` is
 * for a screen with nothing behind it (opened from a link, or the app restored onto it) - it moves
 * to the screen above it and answers true, or answers false on the first screen, which leaves.
 */
export function installBackButton(goBack: () => void, goUp: () => boolean): () => void {
  const device = hibiki.device;
  if (!device) return () => {};
  return device.onBack(() => {
    const top = backHandlers[backHandlers.length - 1];
    if (top) {
      top.current();
      return;
    }
    // TanStack's history numbers its entries; 0 is where this session started.
    const index = (window.history.state as { __TSR_index?: number } | null)?.__TSR_index ?? 0;
    if (index > 0) goBack();
    else if (!goUp()) device.minimize();
  });
}

// --- page transitions ---------------------------------------------------------------------------
// Only the incoming page moves - the outgoing one is already gone (hidden or unmounted) by the
// time the route resolves. Tabs settle vertically; going
// to a title slides in from the right, coming back from the left. Nothing for the player: the screen
// turns on the way in and out, and a slide on top of that only reads as a stutter.
// Never from fully transparent: the WebView does not draw a layer at opacity 0, so the new page
// stayed blank for the whole animation and only popped in after it - a flash on every switch.

// The library views already animate their shared selection indicator.
const LIBRARY = new Set(["/library", "/history", "/downloads", "/trackers"]);
const TOP_LEVEL = new Set(["/", "/catalog", "/search", "/library", "/history", "/downloads", "/trackers", "/profile", "/settings", "/sources"]);

function tabPageBox(pathname: string): HTMLElement | null {
  return document.querySelector<HTMLElement>(`[data-page-scroll="${CSS.escape(pathname)}"]`);
}

function historyIndex(): number {
  return (window.history.state as { __TSR_index?: number } | null)?.__TSR_index ?? 0;
}

/** Animates the page box that `pathname` shows, each time it changes (phone only). */
export function usePageTransition(pathname: string): void {
  const previous = useRef<{ pathname: string; index: number } | null>(null);
  useLayoutEffect(() => {
    if (!isMobile) return;
    const from = previous.current;
    const index = historyIndex();
    previous.current = { pathname, index };
    const tabBox = tabPageBox(pathname);
    if (!from || from.pathname === pathname) return;
    if (pathname.startsWith("/watch/") || from.pathname.startsWith("/watch/")) return;
    if (LIBRARY.has(pathname) && LIBRARY.has(from.pathname)) return;
    const tab = TOP_LEVEL.has(pathname) && TOP_LEVEL.has(from.pathname);
    if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) return;
    const box = tabBox ?? document.querySelector<HTMLElement>('[data-scroll-restoration-id="app-main"]');
    if (!box) return;

    // Fading an artwork-heavy scroll surface groups its layers into a large intermediate texture.
    // The cover supplies the same fade while the page itself only slides.
    const artworkPage = pathname === "/" || pathname.startsWith("/anime/");
    const cover = artworkPage && !tab ? document.createElement("div") : null;
    if (cover) {
      cover.className = "page-transition-fade";
      cover.setAttribute("aria-hidden", "true");
      box.parentElement?.append(cover);
    }
    const start: Keyframe = tab
      ? { opacity: 0.94, transform: "translateY(8px)" }
      : { ...(cover ? {} : { opacity: 0.5 }), transform: `translateX(${index < from.index ? -32 : 32}px)` };
    const end: Keyframe = cover ? { transform: "none" } : { opacity: 1, transform: "none" };
    const options: KeyframeAnimationOptions = { duration: tab ? 180 : 240, easing: "cubic-bezier(0.2, 0.8, 0.2, 1)" };

    // A page shown for the first time can take longer to lay out and draw than the whole animation,
    // which then ran out before anything was on screen - no transition at all. So the page is first
    // drawn as the animation's first frame, and the animation starts once that frame is up.
    if (start.opacity !== undefined) box.style.opacity = String(start.opacity);
    box.style.transform = String(start.transform);
    const reset = () => {
      box.style.opacity = "";
      box.style.transform = "";
    };
    let frame = 0;
    let animation: Animation | undefined;
    let fade: Animation | undefined;
    const begin = () => {
      frame = requestAnimationFrame(() => {
        frame = requestAnimationFrame(() => {
          reset();
          animation = box.animate([start, end], options);
          if (cover) {
            fade = cover.animate([{ opacity: 0.5 }, { opacity: 0 }], options);
            fade.onfinish = () => cover.remove();
          }
        });
      });
    };
    // Let Suspense replace the placeholder before spending the transition on an empty box.
    const observer = new MutationObserver(() => {
      if (!box.querySelector(":scope > [data-page-loading]")) {
        observer.disconnect();
        begin();
      }
    });
    if (box.querySelector(":scope > [data-page-loading]")) observer.observe(box, { childList: true });
    else begin();
    return () => {
      observer.disconnect();
      cancelAnimationFrame(frame);
      animation?.cancel();
      fade?.cancel();
      cover?.remove();
      reset();
    };
  }, [pathname]);
}
