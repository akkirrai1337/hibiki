// Log scope: player:power.
import { useEffect, type RefObject } from "react";
import type Hls from "hls.js";
import type { PlayerLink } from "@shared/types";
import { log } from "@/lib/log";
import { isMobile } from "@/lib/mobile";

export function useHiddenWindowRendition({ hlsInstanceRef, link }: { hlsInstanceRef: RefObject<Hls | null>; link: PlayerLink | undefined }): void {
  // Desktop: a minimized or fully covered window keeps playing, so it is audio only in effect - the
  // stream drops to its lightest rendition until the window is visible again. (The phone pauses
  // when it leaves the app, see below, unless picture-in-picture or "audio only" is on.)
  useEffect(() => {
    if (isMobile) return;
    let cappingBeforeHidden: number | null = null;
    const onVisibility = () => {
      const hls = hlsInstanceRef.current;
      if (!hls || hls.levels.length < 2) return;
      if (document.hidden && cappingBeforeHidden === null) {
        cappingBeforeHidden = hls.autoLevelCapping;
        hls.autoLevelCapping = 0;
        log.info("player:power", "window hidden: lightest rendition until it is back");
      } else if (!document.hidden && cappingBeforeHidden !== null) {
        hls.autoLevelCapping = cappingBeforeHidden;
        cappingBeforeHidden = null;
      }
    };
    document.addEventListener("visibilitychange", onVisibility);
    return () => document.removeEventListener("visibilitychange", onVisibility);
  }, [link?.url]);
}
