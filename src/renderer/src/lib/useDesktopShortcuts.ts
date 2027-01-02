import { useEffect } from "react";
import { useRouter } from "@tanstack/react-router";
import { useSettingsModalStore } from "@/stores/settingsModalStore";
import { useUiStore } from "@/stores/uiStore";
import { isMobile } from "./mobile";

/**
 * Desktop-only global shortcuts:
 * - Ctrl/Cmd+1..6: the sidebar's sections, in the order they are drawn there (Home, Catalog,
 *   Library, Downloads, Trackers, Sources).
 * - Ctrl/Cmd+,: open or close Settings (the desktop window, not the phone's page).
 * - Ctrl/Cmd+B: show or hide the sidebar.
 * - Alt+Left / Alt+Right: history back / forward, the same entries the title bar's arrows use.
 *
 * Matched on `e.code`, not `e.key`, for the same reason as useAppZoom: the physical key keeps the
 * shortcut working on a Cyrillic layout. Ignored while typing in a field, so a text input keeps its
 * own Ctrl+B / Ctrl+1 behavior.
 */
const SECTION_ROUTES = ["/", "/catalog", "/library", "/downloads", "/trackers", "/sources"] as const;

function isTyping(target: EventTarget | null): boolean {
  const element = target as HTMLElement | null;
  return !!element && (element.tagName === "INPUT" || element.tagName === "TEXTAREA" || element.tagName === "SELECT" || element.isContentEditable);
}

export function useDesktopShortcuts(): void {
  const router = useRouter();
  const enabled = useUiStore((s) => s.desktopShortcuts);

  useEffect(() => {
    if (isMobile || !enabled) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.defaultPrevented || isTyping(event.target)) return;
      const mod = event.ctrlKey || event.metaKey;
      const plain = !event.altKey && !event.shiftKey;

      if (mod && plain && event.code === "Comma") {
        event.preventDefault();
        const settings = useSettingsModalStore.getState();
        if (settings.open) settings.close();
        else settings.openSettings();
        return;
      }

      if (mod && plain && event.code === "KeyB") {
        event.preventDefault();
        if (!event.repeat) useUiStore.getState().toggleSidebar();
        return;
      }

      if (mod && plain && /^Digit[1-6]$/.test(event.code)) {
        event.preventDefault();
        const to = SECTION_ROUTES[Number(event.code.slice(-1)) - 1];
        const settings = useSettingsModalStore.getState();
        if (settings.open) settings.close();
        void router.navigate({ to });
        return;
      }

      if (event.altKey && !mod && (event.code === "ArrowLeft" || event.code === "ArrowRight")) {
        event.preventDefault();
        if (event.code === "ArrowLeft") router.history.back();
        else router.history.forward();
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [router, enabled]);
}
