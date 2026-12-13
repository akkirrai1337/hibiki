// Press-and-hold on the video: after a moment the speed goes to 2x until the finger / button lets go
// (the Android app's hold-to-fast-forward). Also remembers that a release ended a hold, so the click
// that follows it does not toggle play. The chip's state stays with the player (the keyboard's held
// space drives it too).
import { useCallback, useRef, type RefObject } from "react";
import { FAST_FORWARD_SPEED, HOLD_TO_FAST_FORWARD_MS } from "../constants";

export interface PointerHoldInput {
  videoRef: RefObject<HTMLVideoElement | null>;
  containerRef: RefObject<HTMLDivElement | null>;
  playbackSpeed: number;
  setFastForwardActive: (active: boolean) => void;
}

export function usePointerHold({ videoRef, containerRef, playbackSpeed, setFastForwardActive }: PointerHoldInput) {
  // Set on pointerup when the press had become a hold; consumed (and cleared) by the click that
  // the browser fires immediately after - see onVideoPointerUp.
  const pointerHoldWasActiveRef = useRef(false);
  // A press that turned into a hold has to swallow the click the browser fires on release,
  // otherwise letting go would also pause the video through the container's own onClick.
  const pointerHoldRef = useRef<{ timer: ReturnType<typeof setTimeout> | null; active: boolean }>({ timer: null, active: false });
  const endPointerHold = useCallback(() => {
    const hold = pointerHoldRef.current;
    if (hold.timer) { clearTimeout(hold.timer); hold.timer = null; }
    if (!hold.active) return;
    hold.active = false;
    setFastForwardActive(false);
    const video = videoRef.current;
    if (video) video.playbackRate = playbackSpeed;
  }, [playbackSpeed]);
  // Only a plain left-press on the video itself starts a hold - the controls sit on top of this
  // container, and a press that begins on the seek bar or a button is that control's business.
  const onVideoPointerDown = useCallback((e: React.PointerEvent) => {
    if (e.button !== 0) return;
    if (e.target !== videoRef.current && e.target !== containerRef.current) return;
    const hold = pointerHoldRef.current;
    if (hold.timer) clearTimeout(hold.timer);
    hold.timer = setTimeout(() => {
      hold.active = true;
      const video = videoRef.current;
      if (video) video.playbackRate = FAST_FORWARD_SPEED;
      setFastForwardActive(true);
    }, HOLD_TO_FAST_FORWARD_MS);
  }, []);
  const onVideoPointerUp = useCallback(() => {
    // Read before endPointerHold() clears it - the click event that follows this release still has
    // to know whether it belonged to a hold.
    pointerHoldWasActiveRef.current = pointerHoldRef.current.active;
    endPointerHold();
  }, [endPointerHold]);
  return { endPointerHold, onVideoPointerDown, onVideoPointerUp, pointerHoldWasActiveRef };
}
