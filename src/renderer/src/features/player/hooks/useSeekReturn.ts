// The way back after a jump along the seek bar: a thumb a little off lands minutes away, and where one
// was is gone. Offered for a few seconds; a second try at the bar meanwhile still returns to the first
// place. The ten-second steps need none - the step back undoes them.
import { useCallback, useEffect, useState, type RefObject } from "react";

const MIN_JUMP_SECONDS = 30;
const OFFER_MS = 8_000;

export function useSeekReturn({ videoRef, setCurrentTime }: { videoRef: RefObject<HTMLVideoElement | null>; setCurrentTime: (seconds: number) => void }) {
  // A new object for every jump, so each one gets its full time on screen.
  const [offer, setOffer] = useState<{ position: number } | null>(null);
  const onSeekEnd = useCallback((from: number, to: number) => {
    setOffer((current) => {
      const position = current?.position ?? from;
      return Math.abs(to - position) >= MIN_JUMP_SECONDS ? { position } : null;
    });
  }, []);
  useEffect(() => {
    if (!offer) return;
    const timer = window.setTimeout(() => setOffer(null), OFFER_MS);
    return () => window.clearTimeout(timer);
  }, [offer]);
  const goBack = () => {
    const video = videoRef.current;
    if (!video || !offer) return;
    video.currentTime = offer.position;
    setCurrentTime(offer.position);
    setOffer(null);
  };
  return { returnTo: offer?.position ?? null, onSeekEnd, goBack };
}
