import { useSyncExternalStore } from "react";
import { isMobile } from "./mobile";

// A mouse on a tablet can enable previews even when the main input is touch.
const hover = isMobile && typeof window.matchMedia === "function" ? window.matchMedia("(any-hover: hover)") : null;
function listenHover(changed: () => void) {
  hover?.addEventListener("change", changed);
  return () => hover?.removeEventListener("change", changed);
}
const hasHover = () => hover?.matches ?? true;

export function useHoverPreview() {
  return useSyncExternalStore(listenHover, hasHover);
}
