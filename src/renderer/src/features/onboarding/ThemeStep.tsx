// Theme and accent, the same choices as Settings > Appearance. Every pick applies to the whole app at
// once - this screen and its rings included - so the preview is the onboarding itself.
import { useTranslation } from "react-i18next";
import { Moon, Plus, Sun } from "lucide-react";
import { isMobile } from "@/lib/mobile";
import { useUiStore } from "@/stores/uiStore";
import { ACCENT_PRESETS, BACKGROUND_THEME_PRESETS, CUSTOM_BACKGROUND_THEME_ID, customBackgroundGradientCss, DEFAULT_ACCENT, isMonoAccent, MONO_ACCENT, resolveAccent } from "@/lib/theme";
import { AccentSwatch, CustomAccentInput, SwatchDivider, ThemeCard } from "@/features/settings/appearance";
import { StepHeading } from "./parts";

export function ThemeStep() {
  const { t } = useTranslation();
  const theme = useUiStore((s) => s.theme);
  const setTheme = useUiStore((s) => s.setTheme);
  const accentColor = useUiStore((s) => s.accentColor);
  const setAccentColor = useUiStore((s) => s.setAccentColor);
  const backgroundTheme = useUiStore((s) => s.backgroundTheme);
  const customBackgroundGradient = useUiStore((s) => s.customBackgroundGradient);
  const defaultAccent = isMobile ? MONO_ACCENT : DEFAULT_ACCENT;
  const currentAccent = isMonoAccent(accentColor) ? MONO_ACCENT : (accentColor ?? defaultAccent);
  const backgroundGradient = backgroundTheme === CUSTOM_BACKGROUND_THEME_ID
    ? (customBackgroundGradient ? customBackgroundGradientCss(customBackgroundGradient) : undefined)
    : BACKGROUND_THEME_PRESETS.find((p) => p.id === backgroundTheme)?.gradient;

  return (
    <div>
      <StepHeading title={t("onboarding.theme.title")} description={t("onboarding.theme.description")} />

      <h2 className="mt-8 text-[11px] font-bold uppercase tracking-[.14em] text-muted">{t("settings.appearance.theme")}</h2>
      <div role="radiogroup" aria-label={t("settings.appearance.theme")} className="mt-3 grid max-w-[440px] grid-cols-2 gap-3">
        <ThemeCard mode="dark" active={theme === "dark"} icon={Moon} label={t("settings.appearance.dark")} backgroundGradient={backgroundGradient} onClick={() => setTheme("dark")} />
        <ThemeCard mode="light" active={theme === "light"} icon={Sun} label={t("settings.appearance.light")} backgroundGradient={backgroundGradient} onClick={() => setTheme("light")} />
      </div>

      <h2 className="mt-8 text-[11px] font-bold uppercase tracking-[.14em] text-muted">{t("settings.appearance.accentColor")}</h2>
      <div className="mt-3 flex flex-wrap items-center gap-2.5">
        {ACCENT_PRESETS.map((color) => (
          <AccentSwatch
            key={color}
            color={resolveAccent(color, theme)}
            label={color === MONO_ACCENT ? t("settings.appearance.monoAccent") : color}
            active={currentAccent === color}
            onClick={() => setAccentColor(color === defaultAccent ? null : color)}
          />
        ))}
        <SwatchDivider />
        <label className="relative flex h-8 w-8 shrink-0 cursor-pointer items-center justify-center rounded-full border-[1.5px] border-dashed border-text/25 text-muted transition-colors hover:border-text/50 hover:text-text" title={t("settings.appearance.customColor")}>
          <Plus className="h-3.5 w-3.5" strokeWidth={2.25} />
          <CustomAccentInput value={resolveAccent(currentAccent, theme)} onCommit={setAccentColor} />
        </label>
      </div>
      <p className="mt-6 text-xs text-muted">{t("onboarding.theme.later")}</p>
    </div>
  );
}
