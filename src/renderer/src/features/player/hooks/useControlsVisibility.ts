// Whether the controls bar is showing. While playing it hides after a few seconds without input;
// anything that "wakes" it (mouse move, a key, a tap) brings it back and restarts the countdown.
// On the phone nothing moves a mouse, so an open menu holds the controls up instead.
import { useCallback, useEffect, useRef, useState } from "react";
import { isMobile } from "@/lib/mobile";
import { CONTROLS_HIDE_DELAY_MS } from "../constants";

export function useControlsVisibility({ playing, settingsOpen, episodeListOpen }: { playing: boolean; settingsOpen: boolean; episodeListOpen: boolean }) {
  // Shared with the menus' outside-click effects in VideoPlayer, which stop the countdown while open.
  const hideTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const [controlsVisible, setControlsVisible] = useState(true);
  const scheduleHide = useCallback(() => {
    if (hideTimerRef.current) clearTimeout(hideTimerRef.current);
    hideTimerRef.current = setTimeout(() => setControlsVisible(false), CONTROLS_HIDE_DELAY_MS);
  }, []);
  const wake = useCallback(() => {
    setControlsVisible(true);
    if (playing) scheduleHide();
  }, [playing, scheduleHide]);
  useEffect(() => {
    if (playing) scheduleHide();
    else if (hideTimerRef.current) clearTimeout(hideTimerRef.current);
    return () => { if (hideTimerRef.current) clearTimeout(hideTimerRef.current); };
  }, [playing, scheduleHide]);
  // Phone: nothing moves a mouse to keep the controls awake, so an open menu holds them up itself;
  // shown controls (a tap) start the hide countdown the mouse would have started.
  const menuOpenOnPhone = isMobile && (settingsOpen || episodeListOpen);
  useEffect(() => {
    if (!isMobile) return;
    if (menuOpenOnPhone) {
      if (hideTimerRef.current) clearTimeout(hideTimerRef.current);
      setControlsVisible(true);
    } else if (controlsVisible && playing) scheduleHide();
  }, [menuOpenOnPhone, controlsVisible, playing, scheduleHide]);
  return { controlsVisible, setControlsVisible, hideTimerRef, wake };
}
