// Theme and accent, the same choices as Settings > Appearance. Every pick applies to the whole app at
// once - this screen and its rings included - so the preview is the onboarding itself.
import { useTranslation } from "react-i18next";
import { Moon, Plus, Sun } from "lucide-react";
import { isMobile } from "@/lib/mobile";
import { useUiStore } from "@/stores/uiStore";
import { ACCENT_PRESETS, BACKGROUND_THEME_PRESETS, CUSTOM_BACKGROUND_THEME_ID, customBackgroundGradientCss, DEFAULT_ACCENT, isMonoAccent, MONO_ACCENT, resolveAccent } from "@/lib/theme";
import { cn } from "@/lib/cn";
import { AccentSwatch, CustomAccentInput, ThemeCard } from "@/features/settings/appearance";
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
  const customAccent = !ACCENT_PRESETS.some((color) => color === currentAccent);
  const backgroundGradient = backgroundTheme === CUSTOM_BACKGROUND_THEME_ID
    ? (customBackgroundGradient ? customBackgroundGradientCss(customBackgroundGradient) : undefined)
    : BACKGROUND_THEME_PRESETS.find((p) => p.id === backgroundTheme)?.gradient;

  return (
    <div className="mx-auto w-full max-w-3xl">
      <StepHeading title={t("onboarding.theme.title")} description={t("onboarding.theme.description")} />

      <div role="radiogroup" aria-label={t("settings.appearance.theme")} className="mt-6 grid grid-cols-2 gap-3 sm:mt-9 sm:gap-5">
        <ThemeCard expanded mode="dark" active={theme === "dark"} icon={Moon} label={t("settings.appearance.dark")} backgroundGradient={backgroundGradient} onClick={() => setTheme("dark")} />
        <ThemeCard expanded mode="light" active={theme === "light"} icon={Sun} label={t("settings.appearance.light")} backgroundGradient={backgroundGradient} onClick={() => setTheme("light")} />
      </div>

      <section className="mt-5 rounded-2xl border border-border bg-surface/80 px-4 py-4 text-center sm:mt-6 sm:px-6 sm:py-5">
        <h2 className="text-sm font-semibold text-text">{t("settings.appearance.accentColor")}</h2>
        <div className="mt-4 flex flex-wrap items-center justify-center gap-3">
          {ACCENT_PRESETS.map((color) => (
            <AccentSwatch
              key={color}
              color={resolveAccent(color, theme)}
              label={color === MONO_ACCENT ? t("settings.appearance.monoAccent") : color}
              active={currentAccent === color}
              onClick={() => setAccentColor(color === defaultAccent ? null : color)}
            />
          ))}
          <label
            className={cn(
              "relative flex h-8 w-8 shrink-0 cursor-pointer items-center justify-center rounded-full transition-colors focus-within:ring-2 focus-within:ring-accent",
              customAccent ? "bg-accent-solid text-accent-solid-fg ring-2 ring-text/80 ring-offset-2 ring-offset-bg" : "border-[1.5px] border-dashed border-text/25 text-muted hover:border-text/50",
            )}
            title={t("settings.appearance.customColor")}
          >
            <Plus aria-hidden className="h-3.5 w-3.5" strokeWidth={2.25} />
            <CustomAccentInput label={t("settings.appearance.customColor")} value={resolveAccent(currentAccent, theme)} onCommit={setAccentColor} />
          </label>
        </div>
      </section>
      <p className="mt-4 text-center text-xs text-muted">{t("onboarding.theme.later")}</p>
    </div>
  );
}
