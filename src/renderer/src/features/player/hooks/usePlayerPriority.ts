// Tells the app when this stream runs short, so episode downloads step aside (lib/playerPriority.ts).
import { useEffect, type RefObject } from "react";
import type { PlayerLink } from "@shared/types";
import { playerBufferSeconds } from "@/lib/connectionQuality";
import { needsNetwork, playerNeedsNetwork, setPlayerNeedsNetwork } from "@/lib/playerPriority";
import { bufferedEnd } from "../loadGate";

/** Paused this long, the player stops loading by itself (useLoadGate): the line is free. */
const PAUSED_MS = 10_000;
/** Nothing has arrived for this long: the stream is dead, and holding downloads back does not help it. */
const DEAD_MS = 30_000;

export function usePlayerPriority({ videoRef, link, offline }: { videoRef: RefObject<HTMLVideoElement | null>; link: PlayerLink | undefined; offline: boolean }): void {
  useEffect(() => {
    const video = videoRef.current;
    if (!video || !link?.url || offline) return;
    let pausedAt: number | null = null;
    let lastEnd = -1;
    let movedAt = Date.now();
    const evaluate = () => {
      const end = bufferedEnd(video);
      if (end !== lastEnd) { lastEnd = end; movedAt = Date.now(); }
      const complete = Number.isFinite(video.duration) && video.duration > 0 && end >= video.duration - 1;
      if (video.ended || complete || (pausedAt !== null && Date.now() - pausedAt >= PAUSED_MS) || Date.now() - movedAt >= DEAD_MS) {
        setPlayerNeedsNetwork(false);
        return;
      }
      const ahead = (end - video.currentTime) / (video.playbackRate || 1);
      setPlayerNeedsNetwork(needsNetwork(playerNeedsNetwork(), ahead, playerBufferSeconds()));
    };
    const onPause = () => { pausedAt = Date.now(); };
    const onPlay = () => { pausedAt = null; evaluate(); };
    const events = ["timeupdate", "progress", "waiting", "playing", "seeking", "ended"] as const;
    for (const name of events) video.addEventListener(name, evaluate);
    video.addEventListener("pause", onPause);
    video.addEventListener("play", onPlay);
    const timer = window.setInterval(evaluate, 2_000);
    evaluate();
    return () => {
      for (const name of events) video.removeEventListener(name, evaluate);
      video.removeEventListener("pause", onPause);
      video.removeEventListener("play", onPlay);
      window.clearInterval(timer);
      setPlayerNeedsNetwork(false);
    };
  }, [videoRef, link?.url, offline]);
}
