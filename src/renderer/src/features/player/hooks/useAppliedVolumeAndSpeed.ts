import { useEffect, type RefObject } from "react";
import type { PlayerLink } from "@shared/types";
import { usePlayerPrefsStore } from "@/stores/playerPrefsStore";

export function useAppliedVolumeAndSpeed({ videoRef, link, playbackSpeed }: { videoRef: RefObject<HTMLVideoElement | null>; link: PlayerLink | undefined; playbackSpeed: number }): void {
  // Push the remembered volume onto the element itself. A fresh <video> (new episode, new stream
  // after a player switch) always comes up at 1.0 unmuted, so this has to re-run per `link`, not
  // just once on mount. Reading the live store instead of the `volume`/`muted` state keeps this
  // off the render loop: the element's own volumechange is what feeds those back.
  useEffect(() => {
    const video = videoRef.current;
    if (!video) return;
    const { volume: preferred, muted: preferredMuted } = usePlayerPrefsStore.getState();
    video.volume = preferred;
    video.muted = preferredMuted;
  }, [link]);

  // Applied separately (not just via loadedmetadata above) so changing the speed in the in-player
  // settings menu takes effect immediately on whatever's already playing, not just next episode.
  useEffect(() => {
    const video = videoRef.current;
    if (video) video.playbackRate = playbackSpeed;
  }, [playbackSpeed]);
}
