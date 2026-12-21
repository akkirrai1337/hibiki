import { useTranslation } from "react-i18next";
import { Undo2 } from "lucide-react";
import { cn } from "@/lib/cn";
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
      className={cn("absolute left-1/2 z-10 -translate-x-1/2 transition-[bottom] duration-300", controlsVisible ? "bottom-[176px]" : "bottom-8")}
      // Clear of the seek bar's own time bubble, which may be right under it.
      style={controlsVisible && bottomBarHeight > 0 ? { bottom: bottomBarHeight + 8 } : undefined}
    >
      <button type="button" onClick={onReturn} className="flex items-center gap-2 whitespace-nowrap rounded-full bg-black/75 px-4 py-2.5 text-sm font-semibold tabular-nums text-white shadow-lg transition-colors hover:bg-black/90">
        <Undo2 className="h-4 w-4" strokeWidth={2.25} />
        {t("watch.player.returnTo", { time: formatTime(returnTo) })}
      </button>
    </div>
  );
}
