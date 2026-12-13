// Whether the page is fullscreen and whether this <video> is in the browser's native
// picture-in-picture window - tracked from the platform's own events, read by the control icons.
import { useEffect, useState, type RefObject } from "react";

export function useFullscreenAndPip({ videoRef }: { videoRef: RefObject<HTMLVideoElement | null> }) {
  // Initialised from the document: moving to another episode remounts the whole player (see the
  // keyed WatchPage), and fullscreen outlives that, so a fresh instance can start out inside it.
  const [isFullscreen, setIsFullscreen] = useState(() => !!document.fullscreenElement);
  const [isPip, setIsPip] = useState(false);
  // --- fullscreen tracking ---
  useEffect(() => {
    const onChange = () => setIsFullscreen(!!document.fullscreenElement);
    document.addEventListener("fullscreenchange", onChange);
    return () => document.removeEventListener("fullscreenchange", onChange);
  }, []);

  // --- picture-in-picture tracking (native fallback path only - see togglePip) ---
  useEffect(() => {
    const video = videoRef.current;
    if (!video) return;
    const onEnter = () => setIsPip(true);
    const onLeave = () => setIsPip(false);
    video.addEventListener("enterpictureinpicture", onEnter);
    video.addEventListener("leavepictureinpicture", onLeave);
    return () => {
      video.removeEventListener("enterpictureinpicture", onEnter);
      video.removeEventListener("leavepictureinpicture", onLeave);
    };
  }, []);
  return { isFullscreen, isPip };
}
