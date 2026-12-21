// Offers a lighter quality when the line cannot carry the one playing, or the phone went over to mobile
// data with one above its limit. Only offers: here every quality is a stream of its own, and moving to
// another one reloads the picture. A stream of several renditions moves by itself (hls.js), a quality
// picked by hand is left alone, and so is everything with data saver off. Log scope: player:quality.
import { useCallback, useEffect, useRef, useState, type RefObject } from "react";
import type Hls from "hls.js";
import type { PlayerLink } from "@shared/types";
import { autoQualityCap, isCellular, subscribeConnection } from "@/lib/connectionQuality";
import { isTallerThan, pickLighterLink } from "@/lib/playerLinks";
import { log } from "@/lib/log";
import { usePlayerPrefsStore } from "@/stores/playerPrefsStore";
import { StallTracker } from "../stallTracker";

/** An offer nobody takes goes away by itself. */
const OFFER_MS = 20_000;
/** A wait this soon after a seek is the seek's. */
const AFTER_SEEK_MS = 3_000;

export interface LowerQualityOffer {
  reason: "stalls" | "mobile";
  quality: string;
}

export function useLowerQualityOffer({ videoRef, hlsInstanceRef, link, links, pickedByHand, offline, selectQuality }: {
  videoRef: RefObject<HTMLVideoElement | null>;
  hlsInstanceRef: RefObject<Hls | null>;
  link: PlayerLink | undefined;
  links: PlayerLink[] | undefined;
  pickedByHand: boolean;
  offline: boolean;
  selectQuality: (quality: string) => void;
}): { offer: LowerQualityOffer | null; accept: () => void; dismiss: () => void } {
  const [offer, setOffer] = useState<LowerQualityOffer | null>(null);
  // Turned down once, not asked again for this episode.
  const dismissedRef = useRef(false);
  // A quality taken from an offer counts as picked by hand from then on, but may still be lowered.
  const loweredRef = useRef(false);
  const stateRef = useRef({ link, links, pickedByHand, offline });
  stateRef.current = { link, links, pickedByHand, offline };

  const propose = useCallback((reason: LowerQualityOffer["reason"]) => {
    const state = stateRef.current;
    if (dismissedRef.current || !state.link || !state.links || state.offline || (state.pickedByHand && !loweredRef.current)) return;
    if (usePlayerPrefsStore.getState().dataSaver === "off" || (hlsInstanceRef.current?.levels.length ?? 0) > 1) return;
    const cap = autoQualityCap(state.link.url);
    if (reason === "mobile" && (cap === null || !isTallerThan(state.link, cap))) return;
    const lighter = pickLighterLink(state.links, state.link, reason === "mobile" || (cap !== null && isTallerThan(state.link, cap)) ? cap : null);
    if (!lighter?.quality) return;
    log.info("player:quality", `offering ${lighter.quality} instead of ${state.link.quality ?? "?"} (${reason})`);
    setOffer({ reason, quality: lighter.quality });
  }, [hlsInstanceRef]);

  useEffect(() => {
    setOffer(null);
    const video = videoRef.current;
    if (!video || !link?.url) return;
    const tracker = new StallTracker();
    let started = false;
    let seekedAt = 0;
    let timer: number | undefined;
    const check = () => { if (tracker.tooMany(Date.now())) { tracker.reset(); propose("stalls"); } };
    const onWaiting = () => {
      if (!started || video.paused || video.seeking || Date.now() - seekedAt < AFTER_SEEK_MS) return;
      tracker.start(Date.now());
      // Looked at while it lasts, too: one long wait is as bad as several.
      window.clearInterval(timer);
      timer = window.setInterval(check, 1_000);
    };
    const onPlaying = () => {
      started = true;
      window.clearInterval(timer);
      tracker.end(Date.now());
      check();
    };
    const onSeeking = () => { seekedAt = Date.now(); window.clearInterval(timer); tracker.forget(); };
    video.addEventListener("waiting", onWaiting);
    video.addEventListener("playing", onPlaying);
    video.addEventListener("seeking", onSeeking);
    return () => {
      video.removeEventListener("waiting", onWaiting);
      video.removeEventListener("playing", onPlaying);
      video.removeEventListener("seeking", onSeeking);
      window.clearInterval(timer);
    };
  }, [videoRef, link?.url, propose]);

  useEffect(() => {
    let wasCellular = isCellular();
    return subscribeConnection(() => {
      const cellular = isCellular();
      if (cellular && !wasCellular) propose("mobile");
      wasCellular = cellular;
    });
  }, [propose]);

  const dismiss = useCallback(() => { dismissedRef.current = true; setOffer(null); }, []);
  useEffect(() => {
    if (!offer) return;
    const timer = window.setTimeout(dismiss, OFFER_MS);
    return () => window.clearTimeout(timer);
  }, [offer, dismiss]);
  const accept = () => {
    if (!offer) return;
    loweredRef.current = true;
    setOffer(null);
    selectQuality(offer.quality);
  };
  return { offer, accept, dismiss };
}
