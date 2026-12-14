import { useEffect, type RefObject } from "react";
import { usePlayerPrefsStore } from "@/stores/playerPrefsStore";
import { attachStableVolume } from "../stableVolume";

export function useStableVolume({ videoRef }: { videoRef: RefObject<HTMLVideoElement | null> }): void {
  // Stable volume (Settings in the player's menu): the element's sound through a compressor.
  const stableVolume = usePlayerPrefsStore((s) => s.stableVolume);
  useEffect(() => {
    const video = videoRef.current;
    if (!video) return;
    return attachStableVolume(video, stableVolume);
  }, [stableVolume]);
}
