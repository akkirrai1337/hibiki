import { useTranslation } from "react-i18next";
import { Undo2 } from "lucide-react";
import { cn } from "@/lib/cn";
import { isMobile } from "@/lib/mobile";
import { formatTime, stop } from "../playerUtils";

/** Back to where the playback was before a jump along the seek bar (hooks/useSeekReturn.ts). */
export function SeekReturnPrompt({ returnTo, onReturn, controlsVisible, bottomBarHeight }: {
  returnTo: number | null;
  onReturn: () => void;
  controlsVisible: boolean;
  bottomBarHeight: number;
}) {
  const { t } = useTranslation();
  if (returnTo === null) return null;
  return (
    <div
      onClick={stop}
      onPointerDown={stop}
      className={cn("absolute z-10 transition-[bottom] duration-300", !isMobile && "left-1/2 -translate-x-1/2", controlsVisible ? "bottom-[176px]" : "bottom-8")}
      style={{
        // Phone: at the side - in the middle, a low screen has the pause button right there.
        ...(isMobile ? { left: "max(1.25rem, var(--safe-left))" } : null),
        // Clear of the seek bar's own time bubble, which may be right under it (a mouse resting on the
        // bar keeps it up; on the phone it is gone once the finger is).
        ...(controlsVisible && bottomBarHeight > 0 ? { bottom: bottomBarHeight + (isMobile ? -32 : 8) } : null),
      }}
    >
      <button type="button" onClick={onReturn} className="flex items-center gap-2 whitespace-nowrap rounded-full bg-black/75 px-4 py-2.5 text-sm font-semibold tabular-nums text-white shadow-lg transition-colors hover:bg-black/90">
        <Undo2 className="h-4 w-4" strokeWidth={2.25} />
        {t("watch.player.returnTo", { time: formatTime(returnTo) })}
      </button>
    </div>
  );
}
