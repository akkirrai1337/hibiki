import { useTranslation } from "react-i18next";
import { useQuery } from "@tanstack/react-query";
import { Cpu, Sparkles } from "lucide-react";
import { isMobile } from "@/lib/mobile";
import { usePlayerPrefsStore } from "@/stores/playerPrefsStore";
import { isWebGpuAvailable, type UpscaleMode } from "@/features/player/upscaler";
import { hibiki } from "@/lib/hibiki";
import { SettingsRow, ChoiceButtons } from "./primitives";

const UPSCALE_MODES: UpscaleMode[] = ["off", "light", "strong"];

/** Anime4K (features/player/upscaler.ts), and on an RTX card a pointer to NVIDIA's own upscaler. */
export function UpscaleRow() {
  const { t } = useTranslation();
  const upscale = usePlayerPrefsStore((s) => s.upscale);
  const setUpscale = usePlayerPrefsStore((s) => s.setUpscale);
  const gpu = useQuery({ queryKey: ["gpu"], queryFn: () => hibiki.app.gpu?.() ?? Promise.resolve(null), staleTime: Infinity });
  const available = isWebGpuAvailable();
  const options = UPSCALE_MODES.map((id) => ({ id, label: t(`watch.settings.upscale${id[0].toUpperCase()}${id.slice(1)}`) }));
  // Desktop: the choice beside the name, and the RTX pointer as a note under the explanation.
  if (!isMobile) {
    return (
      <SettingsRow icon={<Sparkles className="h-[18px] w-[18px]" strokeWidth={2} />}>
        <div className="flex items-start gap-6">
          <div className="min-w-0 flex-1">
            <p className="text-sm font-semibold text-text">{t("settings.player.upscale")}</p>
            <p className="mt-0.5 text-xs leading-relaxed text-muted">{t(available ? "settings.player.upscaleHint" : "settings.player.upscaleUnavailable")}</p>
          </div>
          {available && <ChoiceButtons className="" value={upscale} onChange={setUpscale} options={options} />}
        </div>
        {gpu.data?.nvidiaRtx && (
          <div className="mt-3 flex gap-2.5 rounded-lg bg-text/4 px-3 py-2.5 text-xs leading-relaxed text-muted">
            <Cpu className="mt-px h-3.5 w-3.5 shrink-0" strokeWidth={2} />
            <span>{t("settings.player.rtxHint")}</span>
          </div>
        )}
      </SettingsRow>
    );
  }
  return (
    <SettingsRow icon={<Sparkles className="h-[18px] w-[18px]" strokeWidth={2} />}>
      <p className="text-sm font-semibold text-text">{t("settings.player.upscale")}</p>
      <p className="mt-0.5 text-xs leading-relaxed text-muted">{t(available ? "settings.player.upscaleHint" : "settings.player.upscaleUnavailable")}</p>
      {available && (
        <ChoiceButtons
          value={upscale}
          onChange={setUpscale}
          options={options}
        />
      )}
      {gpu.data?.nvidiaRtx && <p className="mt-2 text-xs leading-relaxed text-muted">{t("settings.player.rtxHint")}</p>}
    </SettingsRow>
  );
}
