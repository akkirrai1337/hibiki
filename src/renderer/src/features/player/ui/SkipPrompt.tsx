import { useTranslation } from "react-i18next";
import type { PlayerLink, VideoSegment } from "@shared/types";
import { cn } from "@/lib/cn";
import { isMobile } from "@/lib/mobile";
import { stop, segmentKey } from "../playerUtils";

export interface SkipPromptProps {
  link: PlayerLink | undefined;
  sourceSwitching: boolean | undefined;
  switchingSource: boolean;
  buffering: boolean;
  activeSegment: VideoSegment | null;
  dismissedSegmentKey: string | null;
  controlsVisible: boolean;
  // The bottom controls bar's measured height (0 until measured): the prompt sits on top of the bar.
  bottomBarHeight: number;
  autoSkipSegments: boolean;
  dismissSegmentPrompt: () => void;
  skipSegmentNow: () => void;
  skipCountdown: number;
}

export function SkipPrompt({ link, sourceSwitching, switchingSource, buffering, activeSegment, dismissedSegmentKey, controlsVisible, bottomBarHeight, autoSkipSegments, dismissSegmentPrompt, skipSegmentNow, skipCountdown }: SkipPromptProps) {
  const { t } = useTranslation();
  return (
    <>
      {link && !sourceSwitching && !switchingSource && !buffering && activeSegment && dismissedSegmentKey !== segmentKey(activeSegment) && (
        <div
          onClick={stop}
          className={cn(
            "absolute right-6 z-10 flex items-center gap-2 transition-[bottom] duration-300",
            controlsVisible ? "bottom-[136px]" : "bottom-8",
            // Phone: just above the seek bar while the controls are up, low on the screen otherwise.
            isMobile && (controlsVisible ? "mobile:bottom-16" : "mobile:bottom-6"),
          )}
          style={{
            ...(isMobile ? { right: "max(1.25rem, var(--safe-right))" } : null),
            // Riding on the bar's real height: the bar's size changes (safe areas, the quick actions row,
            // the window), and a fixed offset let the prompt sit over the seek bar and the time. The bar
            // starts 40px (its fade) below its top.
            ...(controlsVisible && bottomBarHeight > 0 ? { bottom: bottomBarHeight - 32 } : null),
          }}
        >
          {autoSkipSegments && (
            <button onClick={dismissSegmentPrompt} className="rounded-full bg-black/60 px-4 py-2.5 text-sm font-semibold text-white shadow-lg transition-colors hover:bg-black/75">
              {t("watch.player.watch")}
            </button>
          )}
          <button onClick={skipSegmentNow} className="rounded-full bg-white/92 px-4 py-2.5 text-sm font-semibold text-zinc-900 shadow-lg transition-colors hover:bg-white">
            {t("watch.player.skip")} ({skipCountdown})
          </button>
        </div>
      )}
    </>
  );
}
