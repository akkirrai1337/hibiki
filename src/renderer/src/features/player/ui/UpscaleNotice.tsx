import { useTranslation } from "react-i18next";
import type { UpscalerState } from "../upscaler";
import { Loader2 } from "lucide-react";

export interface UpscaleNoticeProps {
  upscaleState: UpscalerState;
  upscaleNotice: string | null;
}

export function UpscaleNotice({ upscaleState, upscaleNotice }: UpscaleNoticeProps) {
  const { t } = useTranslation();
  return (
    <>
      {(upscaleState === "starting" || upscaleNotice) && (
        <div className="pointer-events-none absolute left-1/2 top-16 z-[7] flex -translate-x-1/2 items-center gap-2 rounded-full bg-black/70 px-3.5 py-1.5 text-xs font-medium text-white/90 shadow-lg backdrop-blur-sm">
          {upscaleState === "starting" && !upscaleNotice && <Loader2 className="h-3.5 w-3.5 animate-spin" strokeWidth={2.25} />}
          {upscaleNotice ?? t("watch.player.upscaleStarting")}
        </div>
      )}
    </>
  );
}
