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
  autoSkipSegments: boolean;
  dismissSegmentPrompt: () => void;
  skipSegmentNow: () => void;
  skipCountdown: number;
}

export function SkipPrompt({ link, sourceSwitching, switchingSource, buffering, activeSegment, dismissedSegmentKey, controlsVisible, autoSkipSegments, dismissSegmentPrompt, skipSegmentNow, skipCountdown }: SkipPromptProps) {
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
          style={isMobile ? { right: "max(1.25rem, var(--safe-right))" } : undefined}
        >
          {autoSkipSegments && (
            <button onClick={dismissSegmentPrompt} className="rounded-full bg-black/60 px-4 py-2.5 text-sm font-semibold text-white shadow-lg transition-colors hover:bg-black/75">
              {t("watch.player.watch")}
            </button>
          )}
          <button onClick={skipSegmentNow} className="rounded-full bg-white/[.92] px-4 py-2.5 text-sm font-semibold text-zinc-900 shadow-lg transition-colors hover:bg-white">
            {t("watch.player.skip")} ({skipCountdown})
          </button>
        </div>
      )}
    </>
  );
}
