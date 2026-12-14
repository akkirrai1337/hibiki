// Log scope: player:sleep.
import { useEffect, type RefObject } from "react";
import { log } from "@/lib/log";
import { useSleepTimerStore } from "../sleepTimer";

export function useSleepTimerPause({ videoRef }: { videoRef: RefObject<HTMLVideoElement | null> }): void {
  // Sleep timer: when the chosen minutes run out, playback pauses. One that ran out while no
  // episode was playing just ends - it never stops the next episode the moment it starts.
  const sleepEndsAt = useSleepTimerStore((s) => s.endsAt);
  useEffect(() => {
    if (sleepEndsAt === null) return;
    const remaining = sleepEndsAt - Date.now();
    if (remaining <= 0) {
      useSleepTimerStore.getState().clear();
      return;
    }
    const timer = window.setTimeout(() => {
      videoRef.current?.pause();
      log.info("player:sleep", "sleep timer: paused");
      useSleepTimerStore.getState().clear();
    }, remaining);
    return () => window.clearTimeout(timer);
  }, [sleepEndsAt]);
}
