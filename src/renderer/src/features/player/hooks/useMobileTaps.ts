// The phone's taps: one shows or hides the controls; two quick ones on the left or right part of the
// screen seek 10s back or forward, and further taps on that side add up (YouTube's and Android's own
// players behave the same). The seek happens once, by the total, when the streak ends.
import { useCallback, useEffect, useRef, type Dispatch, type MouseEvent, type RefObject, type SetStateAction } from "react";
import { SEEK_ACCUMULATION_WINDOW_MS } from "../constants";

const MOBILE_SEEK_SECONDS = 10;
const DOUBLE_TAP_MS = 280;

export interface MobileTapsInput {
  videoRef: RefObject<HTMLVideoElement | null>;
  containerRef: RefObject<HTMLDivElement | null>;
  flashSeek: (direction: "back" | "forward", stepSeconds: number) => void;
  setControlsVisible: Dispatch<SetStateAction<boolean>>;
}

export function useMobileTaps({ videoRef, containerRef, flashSeek, setControlsVisible }: MobileTapsInput) {
  // --- the phone's taps: one shows or hides the controls; two quick ones on the left or right part
  // of the screen seek 10s back or forward, and every further tap on that side while the "+10" is
  // still up adds another 10s (YouTube's and Android's own players behave the same way). A lone
  // tap waits out the double-tap window before it acts, or a double tap would flash the controls.
  // The taps only add up: the video jumps once, by the total, when the streak ends - one seek and
  // one load instead of a fetch from every intermediate position along the way.
  const mobileTapRef = useRef<{
    timer: ReturnType<typeof setTimeout> | null;
    at: number;
    side: "back" | "forward" | null;
    seekUntil: number;
    pendingSeconds: number;
    commit: ReturnType<typeof setTimeout> | null;
  }>({ timer: null, at: 0, side: null, seekUntil: 0, pendingSeconds: 0, commit: null });
  const commitMobileSeek = useCallback(() => {
    const tap = mobileTapRef.current;
    if (tap.commit) { clearTimeout(tap.commit); tap.commit = null; }
    const video = videoRef.current;
    const delta = tap.pendingSeconds;
    tap.pendingSeconds = 0;
    if (!video || delta === 0) return;
    video.currentTime = Math.min(Math.max(0, video.currentTime + delta), video.duration || Infinity);
  }, []);
  const cancelMobileSeek = useCallback(() => {
    const tap = mobileTapRef.current;
    if (tap.timer) clearTimeout(tap.timer);
    if (tap.commit) clearTimeout(tap.commit);
    tap.timer = null;
    tap.commit = null;
    tap.side = null;
    tap.seekUntil = 0;
    tap.pendingSeconds = 0;
  }, []);
  useEffect(() => cancelMobileSeek, [cancelMobileSeek]);
  const onMobileTap = (e: MouseEvent) => {
    const box = containerRef.current?.getBoundingClientRect();
    if (!box) return;
    const x = (e.clientX - box.left) / box.width;
    const side = x < 0.4 ? "back" : x > 0.6 ? "forward" : null;
    const tap = mobileTapRef.current;
    const now = Date.now();
    const seek = (direction: "back" | "forward") => {
      if (tap.timer) { clearTimeout(tap.timer); tap.timer = null; }
      tap.seekUntil = now + SEEK_ACCUMULATION_WINDOW_MS;
      tap.side = direction;
      tap.pendingSeconds += direction === "back" ? -MOBILE_SEEK_SECONDS : MOBILE_SEEK_SECONDS;
      if (tap.commit) clearTimeout(tap.commit);
      tap.commit = setTimeout(commitMobileSeek, SEEK_ACCUMULATION_WINDOW_MS);
      flashSeek(direction, MOBILE_SEEK_SECONDS);
    };
    if (side && side === tap.side && (now < tap.seekUntil || (tap.timer && now - tap.at < DOUBLE_TAP_MS))) {
      seek(side);
      return;
    }
    // Anything else ends a streak that is still adding up: it lands now.
    commitMobileSeek();
    if (tap.timer) clearTimeout(tap.timer);
    tap.at = now;
    tap.side = side;
    tap.seekUntil = 0;
    tap.timer = setTimeout(() => {
      tap.timer = null;
      setControlsVisible((visible) => !visible);
    }, DOUBLE_TAP_MS);
  };
  return { onMobileTap, cancelMobileSeek };
}
