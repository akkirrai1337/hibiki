// Log scope: player:power.
import { useEffect, type RefObject } from "react";
import type Hls from "hls.js";
import type { PlayerLink } from "@shared/types";
import { log } from "@/lib/log";
import { isMobile } from "@/lib/mobile";
import { setPictureUnseen } from "../renditionCap";

export function useHiddenWindowRendition({ hlsInstanceRef, link }: { hlsInstanceRef: RefObject<Hls | null>; link: PlayerLink | undefined }): void {
  // Desktop: a minimized or fully covered window keeps playing, so it is audio only in effect - the
  // stream drops to its lightest rendition until the window is visible again. (The phone pauses
  // when it leaves the app, see below, unless picture-in-picture or "audio only" is on.)
  useEffect(() => {
    if (isMobile) return;
    const onVisibility = () => {
      const hls = hlsInstanceRef.current;
      if (!hls || hls.levels.length < 2) return;
      setPictureUnseen(hls, "hidden", document.hidden);
      if (document.hidden) log.info("player:power", "window hidden: lightest rendition until it is back");
    };
    document.addEventListener("visibilitychange", onVisibility);
    return () => document.removeEventListener("visibilitychange", onVisibility);
  }, [link?.url]);
}
