import { useEffect, type Dispatch, type RefObject, type SetStateAction } from "react";
import { useBackHandler } from "@/lib/mobile";

/** The settings menu and the episode list close on a click outside them and on the phone's back. */
export function useMenuDismiss({ settingsOpen, setSettingsOpen, settingsRef, episodeListOpen, setEpisodeListOpen, episodeListRef, hideTimerRef }: {
  settingsOpen: boolean;
  setSettingsOpen: Dispatch<SetStateAction<boolean>>;
  settingsRef: RefObject<HTMLDivElement | null>;
  episodeListOpen: boolean;
  setEpisodeListOpen: Dispatch<SetStateAction<boolean>>;
  episodeListRef: RefObject<HTMLDivElement | null>;
  hideTimerRef: RefObject<ReturnType<typeof setTimeout> | null>;
}): void {
  // Closing on outside click (not just re-toggling the gear) matches every other dropdown in the
  // app; keeping controls from auto-hiding while it's open avoids the menu floating over faded-out
  // controls with no gear left to close it.
  useEffect(() => {
    if (!settingsOpen) return;
    if (hideTimerRef.current) clearTimeout(hideTimerRef.current);
    const onPointerDown = (e: PointerEvent) => {
      if (e.target instanceof Node && settingsRef.current?.contains(e.target)) return;
      setSettingsOpen(false);
    };
    window.addEventListener("pointerdown", onPointerDown, { capture: true });
    return () => window.removeEventListener("pointerdown", onPointerDown, { capture: true });
  }, [settingsOpen]);

  // Same reasoning as the settings menu's outside-click effect above, for the episode list panel.
  useEffect(() => {
    if (!episodeListOpen) return;
    if (hideTimerRef.current) clearTimeout(hideTimerRef.current);
    const onPointerDown = (e: PointerEvent) => {
      if (e.target instanceof Node && episodeListRef.current?.contains(e.target)) return;
      setEpisodeListOpen(false);
    };
    window.addEventListener("pointerdown", onPointerDown, { capture: true });
    return () => window.removeEventListener("pointerdown", onPointerDown, { capture: true });
  }, [episodeListOpen]);

  useBackHandler(settingsOpen || episodeListOpen, () => { setSettingsOpen(false); setEpisodeListOpen(false); });
}
