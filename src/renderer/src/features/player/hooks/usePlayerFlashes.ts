import { useCallback, useEffect, useRef, useState } from "react";
import { FLASH_DURATION_MS, SEEK_ACCUMULATION_WINDOW_MS } from "../constants";

export function usePlayerFlashes() {
  // YouTube-style momentary feedback for actions that otherwise happen invisibly (space/click
  // toggling play, arrow-key seeking) - a `key`'d id (not just the kind/direction) so triggering
  // the same one twice in a row restarts its fade-out animation instead of the second press being
  // a no-op against React's own state-diffing.
  const [centerFlash, setCenterFlash] = useState<{ id: number; icon: "play" | "pause" } | null>(null);
  // Mirrors Android's PlayerDoubleTapSeekController: rapid presses in the same direction accumulate
  // into ONE overlay showing the running total ("+15" after three +5 taps) instead of each press
  // spawning its own independent flash - stacking those (the earlier bug: spamming arrow keys piled
  // up overlapping "+5"/"+5"/"+5" instances, all fading out on their own schedule) reads as a smear,
  // not feedback. `streakId` keys the outer fade (stable for the whole accumulation streak, so it
  // doesn't refade on every press); `pulse` keys just the arrow icon's own slide-in "nudge" so *that*
  // still replays on every press within the streak, same as Android's separate `arrowPulse` counter.
  const [seekFlash, setSeekFlash] = useState<{ streakId: number; direction: "back" | "forward"; totalSeconds: number; pulse: number } | null>(null);
  const seekFlashRef = useRef<{ direction: "back" | "forward"; totalSeconds: number; pulse: number; lastAtMs: number; streakId: number } | null>(null);
  const flashIdRef = useRef(0);
  const flashCenterIcon = useCallback((icon: "play" | "pause") => {
    flashIdRef.current += 1;
    setCenterFlash({ id: flashIdRef.current, icon });
  }, []);
  const flashSeek = useCallback((direction: "back" | "forward", stepSeconds: number) => {
    const now = Date.now();
    const prev = seekFlashRef.current;
    const accumulating = !!prev && prev.direction === direction && now - prev.lastAtMs <= SEEK_ACCUMULATION_WINDOW_MS;
    const next = {
      direction,
      totalSeconds: accumulating ? prev!.totalSeconds + stepSeconds : stepSeconds,
      pulse: accumulating ? prev!.pulse + 1 : 0,
      lastAtMs: now,
      streakId: accumulating ? prev!.streakId : ++flashIdRef.current,
    };
    seekFlashRef.current = next;
    setSeekFlash(next);
  }, []);
  useEffect(() => {
    if (!centerFlash) return;
    const timer = setTimeout(() => setCenterFlash(null), FLASH_DURATION_MS);
    return () => clearTimeout(timer);
  }, [centerFlash]);
  useEffect(() => {
    if (!seekFlash) return;
    const timer = setTimeout(() => {
      setSeekFlash(null);
      seekFlashRef.current = null;
    }, FLASH_DURATION_MS);
    return () => clearTimeout(timer);
  }, [seekFlash]);
  return { centerFlash, seekFlash, flashCenterIcon, flashSeek };
}
