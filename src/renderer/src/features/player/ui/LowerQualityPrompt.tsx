import { useTranslation } from "react-i18next";
import { X } from "lucide-react";
import { cn } from "@/lib/cn";
import { isMobile } from "@/lib/mobile";
import type { LowerQualityOffer } from "../hooks/useLowerQualityOffer";
import { stop } from "../playerUtils";

/** The offer to go on in a lighter quality, across from the skip button. */
export function LowerQualityPrompt({ offer, onAccept, onDismiss, controlsVisible, bottomBarHeight }: {
  offer: LowerQualityOffer | null;
  onAccept: () => void;
  onDismiss: () => void;
  controlsVisible: boolean;
  bottomBarHeight: number;
}) {
  const { t } = useTranslation();
  if (!offer) return null;
  return (
    <div
      onClick={stop}
      onPointerDown={stop}
      className={cn("absolute left-6 z-10 flex max-w-[min(24rem,60vw)] items-center gap-3 rounded-2xl bg-black/75 py-2 pl-4 pr-2 shadow-lg transition-[bottom] duration-300", controlsVisible ? "bottom-[136px]" : "bottom-8")}
      style={{
        ...(isMobile ? { left: "max(1.25rem, var(--safe-left))" } : null),
        ...(controlsVisible && bottomBarHeight > 0 ? { bottom: bottomBarHeight - 32 } : null),
      }}
    >
      <p className="min-w-0 text-[13px] leading-snug text-white/90">{t(`watch.lowerQuality.${offer.reason}`)}</p>
      <button type="button" onClick={onAccept} className="shrink-0 rounded-full bg-white/92 px-3.5 py-2 text-[13px] font-semibold text-zinc-900 transition-colors hover:bg-white">
        {t("watch.lowerQuality.action", { quality: offer.quality })}
      </button>
      <button type="button" onClick={onDismiss} aria-label={t("watch.lowerQuality.dismiss")} className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full text-white/70 transition-colors hover:bg-white/10 hover:text-white">
        <X className="h-4 w-4" strokeWidth={2.25} />
      </button>
    </div>
  );
}
