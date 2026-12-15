import { useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import { useQuery } from "@tanstack/react-query";
import { useRouter } from "@tanstack/react-router";
import { Bell, Wifi, ArrowDownToLine, CheckCircle2, DatabaseBackup, Home, Info, Languages, MessageCircle, MonitorPlay, Moon, Palette, RefreshCw, ScrollText, SlidersHorizontal, Sparkles, Sun, Timer } from "lucide-react";
import { cn } from "@/lib/cn";
import { isMobile, useBackHandler } from "@/lib/mobile";
import { motion } from "motion/react";
import { MobilePageHeader } from "@/components/MobilePageHeader";
import { usePlayerPrefsStore } from "@/stores/playerPrefsStore";
import { useSettingsIntentStore } from "@/stores/settingsIntentStore";
import { useUiStore } from "@/stores/uiStore";
import { ACCENT_PRESETS, BACKGROUND_THEME_PRESETS, CUSTOM_BACKGROUND_THEME_ID, customBackgroundGradientCss, DEFAULT_ACCENT, DEFAULT_MOBILE_ACCENT, DEFAULT_MOBILE_ACCENT_LIGHT } from "@/lib/theme";
import { hibiki } from "@/lib/hibiki";
import { DeviceSyncSection } from "@/components/DeviceSync";
import { useNewEpisodesPrefs } from "@/lib/newEpisodes";
import { SettingsSection, SettingsRow, SettingsGroup, SettingsToggleRow, SecondsControl, PercentControl, SettingsCategoryButton } from "@/features/settings/primitives";
import { ThemeOption, AccentSwatch, BackgroundThemeSwatch, GradientStopSwatch, CustomAccentInput } from "@/features/settings/appearance";
import { DiagnosticsSection } from "@/features/settings/DiagnosticsSection";
import { BackupSection } from "@/features/settings/BackupSection";
import { TrackingSection } from "@/features/settings/TrackingSection";
import { BuiltInSourceSections, builtInSectionId } from "@/features/settings/BuiltInSourceSection";
import { HomeSortSection } from "@/features/settings/HomeSortSection";
import { UpscaleRow } from "@/features/settings/UpscaleRow";
import { LanguageSection } from "@/features/settings/LanguageSection";
import { AboutSection } from "@/features/settings/AboutSection";
import { NetworkSection } from "@/features/settings/NetworkSection";
import { MobileSettingsList } from "@/features/settings/mobile";

export function SettingsPage() {
  const { t } = useTranslation();
  const autoSkipDelaySeconds = usePlayerPrefsStore((s) => s.autoSkipDelaySeconds);
  const setAutoSkipDelaySeconds = usePlayerPrefsStore((s) => s.setAutoSkipDelaySeconds);
  const skipButtonTimeoutSeconds = usePlayerPrefsStore((s) => s.skipButtonTimeoutSeconds);
  const setSkipButtonTimeoutSeconds = usePlayerPrefsStore((s) => s.setSkipButtonTimeoutSeconds);
  const watchedThresholdPercent = usePlayerPrefsStore((s) => s.watchedThresholdPercent);
  const setWatchedThresholdPercent = usePlayerPrefsStore((s) => s.setWatchedThresholdPercent);
  const autoUpdate = useUiStore((s) => s.autoUpdate);
  const newEpisodesEnabled = useNewEpisodesPrefs((s) => s.enabled);
  const setNewEpisodesEnabled = useNewEpisodesPrefs((s) => s.setEnabled);
  const setAutoUpdate = useUiStore((s) => s.setAutoUpdate);
  const discordRpcEnabled = useUiStore((s) => s.discordRpcEnabled);
  const setDiscordRpcEnabled = useUiStore((s) => s.setDiscordRpcEnabled);
  const discordIgnoreNsfwSources = useUiStore((s) => s.discordIgnoreNsfwSources);
  const setDiscordIgnoreNsfwSources = useUiStore((s) => s.setDiscordIgnoreNsfwSources);
  const theme = useUiStore((s) => s.theme);
  const setTheme = useUiStore((s) => s.setTheme);
  const accentColor = useUiStore((s) => s.accentColor);
  const defaultAccent = isMobile ? (theme === "light" ? DEFAULT_MOBILE_ACCENT_LIGHT : DEFAULT_MOBILE_ACCENT) : DEFAULT_ACCENT;
  const setAccentColor = useUiStore((s) => s.setAccentColor);
  const backgroundTheme = useUiStore((s) => s.backgroundTheme);
  const setBackgroundTheme = useUiStore((s) => s.setBackgroundTheme);
  const customBackgroundGradient = useUiStore((s) => s.customBackgroundGradient);
  const setCustomBackgroundGradient = useUiStore((s) => s.setCustomBackgroundGradient);
  const catalogAutoLoad = useUiStore((s) => s.catalogAutoLoad);
  const setCatalogAutoLoad = useUiStore((s) => s.setCatalogAutoLoad);
  // Same "sources" query HomeSortSection itself reads (shared cache, no extra request) - just to
  // decide whether that category belongs in the rail at all, the same condition HomeSortSection
  // already used to silently render nothing for.
  const sourcesQuery = useQuery({ queryKey: ["sources"], queryFn: () => hibiki.sources.list() });
  const hasSource = (sourcesQuery.data?.length ?? 0) > 0;
  const categories = [
    { id: "appearance" as const, label: t("settings.appearance.title"), icon: Palette },
    { id: "general" as const, label: t("settings.general"), icon: SlidersHorizontal },
    { id: "language" as const, label: t("settings.language"), icon: Languages },
    { id: "player" as const, label: t("settings.player.title"), icon: MonitorPlay },
    { id: "network" as const, label: t("settings.network.title"), icon: Wifi },
    { id: "tracking" as const, label: t("tracking.settings.title"), icon: RefreshCw },
    ...(hasSource ? [{ id: "home" as const, label: t("settings.home.title"), icon: Home }] : []),
    // Backups write and read a file through the desktop's save/open dialogs; the phone has none yet.
    ...(isMobile ? [] : [{ id: "data" as const, label: t("settings.data.title"), icon: DatabaseBackup }]),
    { id: "diagnostics" as const, label: t("settings.diagnostics.title"), icon: ScrollText },
    { id: "about" as const, label: t("settings.about.title"), icon: Info },
  ];
  const [category, setCategory] = useState<(typeof categories)[number]["id"]>("appearance");
  // The "Home" tab can disappear (last source just got uninstalled) out from under whichever tab
  // was open - falls back to the first one rather than rendering an empty pane for a category that
  // no longer exists in the rail.
  const desktopCategory = categories.some((c) => c.id === category) ? category : categories[0].id;
  // Phone: settings as Android has them - a list of sections, each opening as a screen of its own
  // (Back returns to the list) - instead of a row of chips over one long page.
  const [mobileCategory, setMobileCategory] = useState<(typeof categories)[number]["id"] | null>(null);
  const mobileOpen = categories.find((c) => c.id === mobileCategory) ?? null;
  const activeCategory = isMobile ? mobileOpen?.id ?? null : desktopCategory;
  const router = useRouter();
  // Sent here to sign in: Back leads to where that was asked, not to the list of sections.
  const [sentHere, setSentHere] = useState(false);
  const leaveMobileCategory = () => {
    if (sentHere) router.history.back();
    setSentHere(false);
    openMobileCategory(null);
  };
  useBackHandler(mobileOpen !== null, leaveMobileCategory);
  const openMobileCategory = (id: (typeof categories)[number]["id"] | null) => {
    setMobileCategory(id);
    // A section opens at its top, and the list comes back at its own.
    document.querySelector<HTMLElement>('[data-page-scroll="/settings"]')?.scrollTo({ top: 0 });
  };
  const accountOf = useSettingsIntentStore((s) => s.accountOf);
  const clearIntent = useSettingsIntentStore((s) => s.clear);
  useEffect(() => {
    if (!accountOf) return;
    setCategory("tracking");
    setMobileCategory("tracking");
    setSentHere(true);
    clearIntent();
    // Once the sections above it have their height.
    setTimeout(() => document.getElementById(builtInSectionId(accountOf))?.scrollIntoView({ block: "center", behavior: "smooth" }), 350);
  }, [accountOf, clearIntent]);

  return <div className="flex h-full bg-app-bg mobile:h-auto mobile:min-h-full mobile:flex-col">
    {isMobile && <div className="px-4 pt-2">
      <MobilePageHeader title={mobileOpen?.label ?? t("nav.settings")} parent="/profile" onBack={mobileOpen ? leaveMobileCategory : undefined} />
    </div>}
    {isMobile && !mobileOpen && <MobileSettingsList categories={categories} onOpen={openMobileCategory} />}
    <nav className="flex w-56 shrink-0 flex-col gap-0.5 overflow-y-auto border-r border-border px-3 py-8 mobile:hidden">
      {categories.map((c) => (
        <SettingsCategoryButton key={c.id} active={activeCategory === c.id} icon={c.icon} label={c.label} onClick={() => setCategory(c.id)} />
      ))}
    </nav>
    <motion.div
      // Phone: a section slides in over where the list was, as a screen of its own.
      key={isMobile ? activeCategory ?? "list" : "content"}
      initial={isMobile && activeCategory ? { opacity: 0.5, x: 28 } : false}
      animate={{ opacity: 1, x: 0 }}
      transition={{ duration: 0.22, ease: [0.2, 0.8, 0.2, 1] }}
      className={cn("min-w-0 flex-1 overflow-y-auto p-8 mobile:overflow-visible mobile:px-4 mobile:pb-6 mobile:pt-1", isMobile && !activeCategory && "hidden")}
    >
    {/* Not centered (`mx-auto`) - a wide window would then float this column in the middle of
        whatever's left of the rail, forcing a long mouse trip from the category just clicked over
        to the settings it opened. Left-aligned right next to the rail instead, same as the rail
        itself, so the two stay close together regardless of window width. */}
    <div className="max-w-xl">

      {activeCategory === "appearance" && (
      <SettingsSection>
        <SettingsRow icon={theme === "dark" ? <Moon className="h-[18px] w-[18px]" strokeWidth={2} /> : <Sun className="h-[18px] w-[18px]" strokeWidth={2} />}>
          <div className="flex items-center justify-between gap-3">
            <div className="min-w-0">
              <p className="text-sm font-semibold text-text">{t("settings.appearance.theme")}</p>
              <p className="mt-0.5 text-xs leading-relaxed text-muted">{t("settings.appearance.themeHint")}</p>
            </div>
            <div className="flex shrink-0 rounded-lg bg-text/[.05] p-0.5">
              <ThemeOption active={theme === "light"} icon={Sun} label={t("settings.appearance.light")} onClick={() => setTheme("light")} />
              <ThemeOption active={theme === "dark"} icon={Moon} label={t("settings.appearance.dark")} onClick={() => setTheme("dark")} />
            </div>
          </div>
        </SettingsRow>

        <SettingsRow icon={<Palette className="h-[18px] w-[18px]" strokeWidth={2} />}>
          <p className="text-sm font-semibold text-text">{t("settings.appearance.accentColor")}</p>
          <p className="mt-0.5 text-xs leading-relaxed text-muted">{t("settings.appearance.accentColorHint")}</p>
          <div className="mt-3 flex flex-wrap items-center gap-2">
            {ACCENT_PRESETS.map((color) => (
              <AccentSwatch key={color} color={color} active={(accentColor ?? defaultAccent) === color} onClick={() => setAccentColor(color === defaultAccent ? null : color)} />
            ))}
            {/* A relative wrapper around the native color input - the input itself is made invisible
                but stays interactive and on top (opacity-0, not display:none), so clicking anywhere
                on our own custom-styled swatch still opens the OS color picker exactly as if the
                native input were the thing visibly clicked. */}
            <label className="relative flex h-7 w-7 shrink-0 cursor-pointer items-center justify-center rounded-full border border-dashed border-border text-muted transition-colors hover:border-accent/60 hover:text-text" title={t("settings.appearance.customColor")}>
              <Palette className="h-3.5 w-3.5" strokeWidth={2} />
              <CustomAccentInput value={accentColor ?? defaultAccent} onCommit={setAccentColor} />
            </label>
          </div>
        </SettingsRow>

        <SettingsRow icon={<Sparkles className="h-[18px] w-[18px]" strokeWidth={2} />}>
          <p className="text-sm font-semibold text-text">{t("settings.appearance.backgroundTheme")}</p>
          <p className="mt-0.5 text-xs leading-relaxed text-muted">{t("settings.appearance.backgroundThemeHint")}</p>
          <div className="mt-3 flex flex-wrap items-center gap-2">
            <BackgroundThemeSwatch active={backgroundTheme === null} onClick={() => setBackgroundTheme(null)} label={t("settings.appearance.backgroundThemeNone")} />
            {BACKGROUND_THEME_PRESETS.map((preset) => (
              <BackgroundThemeSwatch key={preset.id} gradient={preset.gradient} active={backgroundTheme === preset.id} onClick={() => setBackgroundTheme(preset.id)} />
            ))}
            <BackgroundThemeSwatch
              icon={Palette}
              gradient={customBackgroundGradient ? customBackgroundGradientCss(customBackgroundGradient) : undefined}
              active={backgroundTheme === CUSTOM_BACKGROUND_THEME_ID}
              onClick={() => setBackgroundTheme(CUSTOM_BACKGROUND_THEME_ID)}
              label={t("settings.appearance.backgroundThemeCustom")}
            />
            {backgroundTheme === CUSTOM_BACKGROUND_THEME_ID && (
              <div className="flex items-center gap-1.5 pl-1">
                <GradientStopSwatch
                  value={customBackgroundGradient?.from ?? DEFAULT_ACCENT}
                  onCommit={(from) => setCustomBackgroundGradient({ from, to: customBackgroundGradient?.to ?? DEFAULT_ACCENT })}
                  label={t("settings.appearance.backgroundThemeCustomFrom")}
                />
                <GradientStopSwatch
                  value={customBackgroundGradient?.to ?? DEFAULT_ACCENT}
                  onCommit={(to) => setCustomBackgroundGradient({ from: customBackgroundGradient?.from ?? DEFAULT_ACCENT, to })}
                  label={t("settings.appearance.backgroundThemeCustomTo")}
                />
              </div>
            )}
          </div>
        </SettingsRow>

      </SettingsSection>
      )}

      {activeCategory === "general" && (
      <SettingsSection>
        <SettingsGroup>
          {/* Discord and the app's own updater are desktop programs; the phone has neither. */}
          {!isMobile && <SettingsToggleRow
            icon={<MessageCircle className="h-4 w-4" strokeWidth={2} />}
            title={t("settings.discord.enabled")}
            hint={t("settings.discord.hint")}
            checked={discordRpcEnabled}
            onChange={setDiscordRpcEnabled}
          />}
          {!isMobile && discordRpcEnabled && (
            <SettingsToggleRow
              indent
              title={t("settings.discord.ignoreNsfw")}
              hint={t("settings.discord.ignoreNsfwHint")}
              checked={discordIgnoreNsfwSources}
              onChange={setDiscordIgnoreNsfwSources}
            />
          )}
          {/* Notices exist where the host can show them (the phone). */}
          {hibiki.newEpisodes?.notify && <SettingsToggleRow
            icon={<Bell className="h-4 w-4" strokeWidth={2} />}
            title={t("newEpisodes.setting")}
            hint={t("newEpisodes.settingHint")}
            checked={newEpisodesEnabled}
            onChange={(value) => {
              setNewEpisodesEnabled(value);
              if (value) void hibiki.newEpisodes?.ensurePermission?.();
            }}
          />}
          <SettingsToggleRow
            icon={<ArrowDownToLine className="h-4 w-4" strokeWidth={2} />}
            title={t("settings.catalogAutoLoad.enabled")}
            hint={t("settings.catalogAutoLoad.hint")}
            checked={catalogAutoLoad}
            onChange={setCatalogAutoLoad}
          />
          {!isMobile && <SettingsToggleRow
            icon={<RefreshCw className="h-4 w-4" strokeWidth={2} />}
            title={t("settings.autoUpdate")}
            hint={t("settings.autoUpdateHint")}
            checked={autoUpdate}
            onChange={setAutoUpdate}
          />}
        </SettingsGroup>
      </SettingsSection>
      )}

      {activeCategory === "language" && <LanguageSection />}

      {activeCategory === "player" && (
      <SettingsSection>
        <SettingsRow icon={<Timer className="h-[18px] w-[18px]" strokeWidth={2} />}>
          <SecondsControl
            label={t("settings.player.autoSkipDelay")}
            hint={t("settings.player.autoSkipDelayHint")}
            value={autoSkipDelaySeconds}
            onChange={setAutoSkipDelaySeconds}
          />
        </SettingsRow>
        <SettingsRow icon={<Timer className="h-[18px] w-[18px]" strokeWidth={2} />}>
          <SecondsControl
            label={t("settings.player.skipButtonTimeout")}
            hint={t("settings.player.skipButtonTimeoutHint")}
            value={skipButtonTimeoutSeconds}
            onChange={setSkipButtonTimeoutSeconds}
          />
        </SettingsRow>
        <SettingsRow icon={<CheckCircle2 className="h-[18px] w-[18px]" strokeWidth={2} />}>
          <PercentControl
            label={t("settings.player.watchedThreshold")}
            hint={t("settings.player.watchedThresholdHint")}
            value={watchedThresholdPercent}
            onChange={setWatchedThresholdPercent}
          />
        </SettingsRow>
        <UpscaleRow />
      </SettingsSection>
      )}

      {activeCategory === "network" && <NetworkSection />}
      {activeCategory === "tracking" && <div className="space-y-4"><DeviceSyncSection /><TrackingSection /><BuiltInSourceSections /></div>}
      {activeCategory === "home" && <HomeSortSection />}
      {activeCategory === "data" && <BackupSection />}
      {activeCategory === "diagnostics" && <DiagnosticsSection />}
      {activeCategory === "about" && <AboutSection />}
    </div>
    </motion.div>
  </div>;
}
