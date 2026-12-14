import { useEffect, type RefObject } from "react";
import { logPlayRequestFailure } from "../playerUtils";

export function useMediaSession({ videoRef, title, episodeLabel }: { videoRef: RefObject<HTMLVideoElement | null>; title: string; episodeLabel: string }): void {
  // The browser's native picture-in-picture window (and the OS media-key overlay) only grows the
  // ±seek buttons and a scrubbing timeline once a Media Session with those actions actually
  // exists - without this, PiP falls back to a bare video frame with nothing but a generic
  // "back to tab" link, which is exactly what a plain requestPictureInPicture() call gets you on
  // its own.
  useEffect(() => {
    if (!("mediaSession" in navigator)) return;
    navigator.mediaSession.metadata = new MediaMetadata({ title: episodeLabel || title, artist: title });
    return () => { navigator.mediaSession.metadata = null; };
  }, [title, episodeLabel]);

  useEffect(() => {
    if (!("mediaSession" in navigator)) return;
    const video = videoRef.current;
    if (!video) return;
    // The PiP window's own skip icons are a fixed 15s, independent of this player's in-app
    // keyboard/double-tap seek step - two different surfaces, no reason to tie them together.
    const PIP_SEEK_STEP_SECONDS = 15;
    const seekBy = (deltaSeconds: number) => {
      video.currentTime = Math.min(Math.max(0, video.currentTime + deltaSeconds), video.duration || Infinity);
    };
    navigator.mediaSession.setActionHandler("play", () => void video.play().catch((error: unknown) => logPlayRequestFailure("media session", error)));
    navigator.mediaSession.setActionHandler("pause", () => video.pause());
    // Electron's Chromium build renders "previoustrack"/"nexttrack" as clickable icons flanking
    // play/pause in the native PiP window, but not "seekbackward"/"seekforward" (confirmed by
    // hand: registering only the seek actions left the PiP window with no flanking buttons at
    // all) - so the ±15s skip has to ride on the icon slots that actually render, rather than the
    // ones semantically meant for it.
    navigator.mediaSession.setActionHandler("previoustrack", () => seekBy(-PIP_SEEK_STEP_SECONDS));
    navigator.mediaSession.setActionHandler("nexttrack", () => seekBy(PIP_SEEK_STEP_SECONDS));
    return () => {
      navigator.mediaSession.setActionHandler("play", null);
      navigator.mediaSession.setActionHandler("pause", null);
      navigator.mediaSession.setActionHandler("previoustrack", null);
      navigator.mediaSession.setActionHandler("nexttrack", null);
    };
  }, []);
}
