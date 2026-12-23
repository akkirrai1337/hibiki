// Keyboard of the player: space (tap = play/pause, hold = 2x), F fullscreen, Escape leaves, left/right
// seek, up/down volume, M mute, Z/X subtitle timing. One pair of window listeners, re-attached only
// when an action it calls changes.
import { useEffect, type RefObject } from "react";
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
  useEffect(() => {
    // Refs, not state - this only ever needs to be read/written from key handlers, and re-running
    // the whole effect (which state would trigger) on every hold-start/hold-end would keep
    // tearing down and re-attaching both listeners for no reason.
    const spaceHold = { timer: null as ReturnType<typeof setTimeout> | null, active: false };
    // Keys belong to whatever has focus: a field keeps its own typing, and Space on a focused
    // button must press that button (the gear, a menu row) instead of toggling playback.
    const belongsToFocusedControl = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      if (!target) return false;
      if (target.isContentEditable) return true;
      if (target.tagName === "INPUT" || target.tagName === "TEXTAREA" || target.tagName === "SELECT") return true;
      return e.code === "Space" && (target.tagName === "BUTTON" || target.tagName === "A");
    };
    const onKeyDown = (e: KeyboardEvent) => {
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
      switch (e.code) {
        case "Space":
          e.preventDefault();
          if (e.repeat) break; // the browser auto-repeats keydown while held - only the first matters
          wake();
          spaceHold.timer = setTimeout(() => {
            spaceHold.active = true;
            if (video) video.playbackRate = FAST_FORWARD_SPEED;
            setFastForwardActive(true);
          }, HOLD_TO_FAST_FORWARD_MS);
          break;
        case "KeyF":
          e.preventDefault();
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
      if (e.code !== "Space") return;
      if (menusOpen || belongsToFocusedControl(e)) return;
      e.preventDefault();
      if (spaceHold.timer) {
        clearTimeout(spaceHold.timer);
        spaceHold.timer = null;
      }
      if (spaceHold.active) {
        // Was a hold, not a tap - playback was never paused, just sped up, so release just
        // restores the normal speed rather than also toggling play.
        spaceHold.active = false;
        setFastForwardActive(false);
        const video = videoRef.current;
        if (video) video.playbackRate = playbackSpeed;
      } else {
        togglePlay();
      }
    };
    window.addEventListener("keydown", onKeyDown);
    window.addEventListener("keyup", onKeyUp);
    return () => {
      window.removeEventListener("keydown", onKeyDown);
      window.removeEventListener("keyup", onKeyUp);
      if (spaceHold.timer) clearTimeout(spaceHold.timer);
    };
  }, [togglePlay, toggleMute, toggleFullscreenNow, onBack, wake, playbackSpeed, flashSeek, changeSubtitleDelay, menusOpen, closeMenus]);
}
