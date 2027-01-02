// Takes a JPEG of the current frame for the history page ("the moment you stopped"): every few
// seconds while the player is on screen and on play / seek / pause. Only while the playback surface
// still exists, never during unmount - a late capture response must not save pixels from the page
// the user has already moved to. Log scope: player:video.
import { useEffect, type RefObject } from "react";
import type { PlayerLink } from "@shared/types";
import { hibiki } from "@/lib/hibiki";
import { log } from "@/lib/log";

export function useThumbnailCapture({ videoRef, link, onCaptureThumbnail }: {
  videoRef: RefObject<HTMLVideoElement | null>;
  link: PlayerLink | undefined;
  onCaptureThumbnail?: ((dataUrl: string, positionMs: number) => void) | undefined;
}): void {
  useEffect(() => {
    let cancelled = false;
    let pending = false;
    let lastCapture = 0;
    // Where the last frame handed over was taken: while paused there it is still the same picture.
    let capturedAt: number | null = null;
    const video = videoRef.current;
    const capture = async () => {
      const surface = video;
      if (cancelled || pending || !onCaptureThumbnail || !surface?.isConnected || document.hidden) return;
      if (!video || video.readyState < 2 || video.seeking) return;
      if (video.paused && video.currentTime === capturedAt) return;
      if (Date.now() - lastCapture < 2000) return;
      const rect = surface.getBoundingClientRect();
      if (rect.width <= 0 || rect.height <= 0) return;
      pending = true;
      lastCapture = Date.now();
      const position = video.currentTime;
      try {
        const dataUrl = await hibiki.player.captureFrame({ x: rect.x, y: rect.y, width: rect.width, height: rect.height });
        if (!cancelled && surface.isConnected && dataUrl && !video.seeking && Math.abs(video.currentTime - position) <= 2) {
          onCaptureThumbnail(dataUrl, Math.round(position * 1000));
          // Taken while playing, the frame may be a moment later than `position`: only a still one counts.
          capturedAt = video.paused && video.currentTime === position ? position : null;
        }
      } catch (error) {
        log.warn("player:video", "thumbnail capture failed:", error);
      } finally {
        pending = false;
      }
    };
    const timer = window.setInterval(capture, 5000);
    video?.addEventListener("playing", capture);
    video?.addEventListener("seeked", capture);
    video?.addEventListener("pause", capture);
    return () => {
      cancelled = true;
      clearInterval(timer);
      video?.removeEventListener("playing", capture);
      video?.removeEventListener("seeked", capture);
      video?.removeEventListener("pause", capture);
    };
  }, [link, onCaptureThumbnail]);
}
