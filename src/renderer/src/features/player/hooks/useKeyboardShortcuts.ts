// Keyboard of the player: space (tap = play/pause, hold = 2x), F fullscreen, Escape leaves, left/right
// seek, up/down volume, M mute, Z/X subtitle timing. One pair of window listeners, re-attached only
// when an action it calls changes.
import { useCallback, useEffect, useRef, type RefObject } from "react";
import { SUBTITLE_DELAY_STEP_MS } from "@/lib/subtitleDelay";
import { FAST_FORWARD_SPEED, HOLD_TO_FAST_FORWARD_MS, SEEK_STEP_SECONDS, VOLUME_STEP } from "../constants";

export function useKeyboardShortcuts({
  videoRef, selectedSubtitleIdRef, playbackSpeed,
  togglePlay, toggleMute, toggleFullscreenNow, onBack, wake, flashSeek, changeSubtitleDelay, setFastForwardActive,
  menusOpen, closeMenus,
}: {
  videoRef: RefObject<HTMLVideoElement | null>;
  selectedSubtitleIdRef: RefObject<string | null>;
  playbackSpeed: number;
  togglePlay: () => void;
  toggleMute: () => void;
  toggleFullscreenNow: () => void;
  onBack: () => void;
  wake: () => void;
  flashSeek: (direction: "back" | "forward", stepSeconds: number) => void;
  changeSubtitleDelay: (deltaMs: number | null) => void;
  setFastForwardActive: (active: boolean) => void;
  /** The settings menu or the episode list is open. */
  menusOpen: boolean;
  closeMenus: () => void;
}): void {
  // Outlives the effect: a menu opened while Space is held re-attaches the listeners, and the release
  // still has to end the hold it began. `down` - the player took this press, so its release is the player's.
  const spaceHoldRef = useRef({ timer: null as ReturnType<typeof setTimeout> | null, active: false, down: false });
  const speedRef = useRef(playbackSpeed);
  speedRef.current = playbackSpeed;
  const cancelHold = useCallback(() => {
    const hold = spaceHoldRef.current;
    if (hold.timer) clearTimeout(hold.timer);
    hold.timer = null;
    hold.down = false;
    if (!hold.active) return;
    hold.active = false;
    if (videoRef.current) videoRef.current.playbackRate = speedRef.current;
    setFastForwardActive(false);
  }, [videoRef, setFastForwardActive]);
  useEffect(() => {
    const onVisibility = () => { if (document.hidden) cancelHold(); };
    window.addEventListener("blur", cancelHold);
    document.addEventListener("visibilitychange", onVisibility);
    return () => {
      window.removeEventListener("blur", cancelHold);
      document.removeEventListener("visibilitychange", onVisibility);
      cancelHold();
    };
  }, [cancelHold]);
  // Whether the focus was moved with the keyboard. Not `:focus-visible`: Chromium turns that on for a
  // mouse-focused control too, as soon as any key is pressed.
  const keyboardFocusRef = useRef(false);
  useEffect(() => {
    const onPointer = () => { keyboardFocusRef.current = false; };
    const onTab = (e: KeyboardEvent) => { if (e.code === "Tab") keyboardFocusRef.current = true; };
    window.addEventListener("pointerdown", onPointer, true);
    window.addEventListener("keydown", onTab, true);
    return () => {
      window.removeEventListener("pointerdown", onPointer, true);
      window.removeEventListener("keydown", onTab, true);
    };
  }, []);
  useEffect(() => {
    // Refs, not state - this only ever needs to be read/written from key handlers, and re-running
    // the whole effect (which state would trigger) on every hold-start/hold-end would keep
    // tearing down and re-attaching both listeners for no reason.
    const spaceHold = spaceHoldRef.current;
    // A field keeps its own typing. A button or a slider keeps its keys only when it was reached with
    // the keyboard: a mouse click leaves the focus on it too, and Space after a click on "next episode",
    // or an arrow after dragging the volume, is still meant for the player.
    const belongsToFocusedControl = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      if (!target) return false;
      if (target.isContentEditable) return true;
      if (target.tagName === "TEXTAREA" || target.tagName === "SELECT") return true;
      const slider = target.tagName === "INPUT" && (target as HTMLInputElement).type === "range";
      if (target.tagName === "INPUT" && !slider) return true;
      if (slider) return e.code.startsWith("Arrow") && keyboardFocusRef.current;
      return e.code === "Space" && (target.tagName === "BUTTON" || target.tagName === "A") && keyboardFocusRef.current;
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.defaultPrevented) return;
      const video = videoRef.current;
      // Escape is the one key that still works while a menu is open - it closes the menu first,
      // then leaves fullscreen (the browser's own handling), and only then leaves the player.
      if (e.code === "Escape") {
        if (menusOpen) {
          e.preventDefault();
          closeMenus();
        } else if (!document.fullscreenElement) {
          e.preventDefault();
          onBack();
        }
        return;
      }
      if (menusOpen || belongsToFocusedControl(e)) return;
      // Alt+Left/Right goes back and forward in the app (useDesktopShortcuts).
      if (e.altKey && (e.code === "ArrowLeft" || e.code === "ArrowRight")) return;
      switch (e.code) {
        case "Space":
          e.preventDefault();
          if (e.repeat) break; // the browser auto-repeats keydown while held - only the first matters
          spaceHold.down = true;
          wake();
          spaceHold.timer = setTimeout(() => {
            spaceHold.active = true;
            if (video) video.playbackRate = FAST_FORWARD_SPEED;
            setFastForwardActive(true);
          }, HOLD_TO_FAST_FORWARD_MS);
          break;
        case "KeyF":
          e.preventDefault();
          if (e.repeat) break;
          toggleFullscreenNow();
          wake();
          break;
        case "ArrowLeft":
          if (!video) break;
          e.preventDefault();
          video.currentTime = Math.max(0, video.currentTime - SEEK_STEP_SECONDS);
          flashSeek("back", SEEK_STEP_SECONDS);
          wake();
          break;
        case "ArrowRight":
          if (!video) break;
          e.preventDefault();
          video.currentTime = Math.min(video.duration || Infinity, video.currentTime + SEEK_STEP_SECONDS);
          flashSeek("forward", SEEK_STEP_SECONDS);
          wake();
          break;
        case "ArrowUp":
          if (!video) break;
          e.preventDefault();
          video.volume = Math.min(1, video.volume + VOLUME_STEP);
          video.muted = false;
          wake();
          break;
        case "ArrowDown":
          if (!video) break;
          e.preventDefault();
          video.volume = Math.max(0, video.volume - VOLUME_STEP);
          wake();
          break;
        case "KeyM":
          e.preventDefault();
          if (e.repeat) break;
          toggleMute();
          wake();
          break;
        // Subtitle timing, the keys mpv uses: Z shows the lines sooner, X later.
        case "KeyZ":
        case "KeyX":
          if (!selectedSubtitleIdRef.current || e.ctrlKey || e.metaKey || e.altKey) break;
          e.preventDefault();
          changeSubtitleDelay(e.code === "KeyZ" ? -SUBTITLE_DELAY_STEP_MS : SUBTITLE_DELAY_STEP_MS);
          break;
      }
    };
    const onKeyUp = (e: KeyboardEvent) => {
      if (e.code !== "Space" || !spaceHold.down) return;
      e.preventDefault();
      const wasHeld = spaceHold.active;
      cancelHold();
      if (!wasHeld) togglePlay();
    };
    window.addEventListener("keydown", onKeyDown);
    window.addEventListener("keyup", onKeyUp);
    return () => {
      window.removeEventListener("keydown", onKeyDown);
      window.removeEventListener("keyup", onKeyUp);
    };
  }, [togglePlay, toggleMute, toggleFullscreenNow, onBack, wake, flashSeek, changeSubtitleDelay, menusOpen, closeMenus, cancelHold, selectedSubtitleIdRef, setFastForwardActive, videoRef]);
}
