// What Settings holds, shared by the desktop window (SettingsModal) and the phone's page
// (pages/settings.tsx): the categories, how they are grouped, what search can find, and each one's content.
import { useTranslation } from "react-i18next";
import { useQuery } from "@tanstack/react-query";
import { ArrowDownToLine, Bell, CheckCircle2, ChevronRight, Eye, FastForward, ImageUp, DatabaseBackup, Home, Info, Languages, MessageCircle, Monitor, MonitorPlay, Moon, Palette, PanelBottom, Plus, RefreshCw, ScrollText, SlidersHorizontal, Sparkles, Sun, Timer, Wifi } from "lucide-react";
import { isMobile } from "@/lib/mobile";
import { hibiki } from "@/lib/hibiki";
import { usePlayerPrefsStore } from "@/stores/playerPrefsStore";
import { useUiStore } from "@/stores/uiStore";
import { useNewEpisodesPrefs } from "@/lib/newEpisodes";
import { ACCENT_PRESETS, BACKGROUND_THEME_PRESETS, CUSTOM_BACKGROUND_THEME_ID, customBackgroundGradientCss, DEFAULT_ACCENT, isMonoAccent, MONO_ACCENT, resolveAccent } from "@/lib/theme";
import { DeviceSyncSection } from "@/components/DeviceSync";
import { SettingsSection, SettingsRow, SettingsGroup, SettingsToggleRow, SecondsControl, PercentControl } from "./primitives";
import { ThemeOption, ThemeCard, AccentSwatch, BackgroundThemeSwatch, GradientStopSwatch, CustomAccentInput, SwatchDivider } from "./appearance";
import { DiagnosticsSection } from "./DiagnosticsSection";
import { BackupSection } from "./BackupSection";
import { TrackingSection } from "./TrackingSection";
import { BuiltInSourceSections } from "./BuiltInSourceSection";
import { NavBarSection } from "./NavBarSection";
import { HomeSortSection } from "./HomeSortSection";
import { UpscaleRow } from "./UpscaleRow";
import { LanguageSection } from "./LanguageSection";
import { AboutSection } from "./AboutSection";
import { NetworkSection } from "./NetworkSection";
import { DesktopSection } from "./DesktopSection";

export type SettingsCategoryId = "appearance" | "desktop" | "navbar" | "general" | "language" | "player" | "network" | "tracking" | "home" | "data" | "diagnostics" | "about";
export type SettingsGroupId = "interface" | "watching" | "accounts" | "system";

export interface SettingsCategory {
  id: SettingsCategoryId;
  label: string;
  icon: typeof Palette;
  group: SettingsGroupId;
  /** Opened from inside another category (phone), not listed on its own. */
  parent?: SettingsCategoryId;
}

export const SETTINGS_GROUPS: SettingsGroupId[] = ["interface", "watching", "accounts", "system"];

/** The categories this device shows, in rail order. */
export function useSettingsCategories(): SettingsCategory[] {
  const { t } = useTranslation();
  // Same "sources" query HomeSortSection reads (shared cache, no extra request): its category only
  // exists while there is a source to sort.
  const sourcesQuery = useQuery({ queryKey: ["sources"], queryFn: () => hibiki.sources.list() });
  const hasSource = (sourcesQuery.data?.length ?? 0) > 0;
  return [
    { id: "appearance", label: t("settings.appearance.title"), icon: Palette, group: "interface" },
    // The desktop's own switches (scrollbars, shortcuts, window memory, ...) have no counterpart on the phone.
    ...(isMobile ? [] : [{ id: "desktop" as const, label: t("settings.desktop.title"), icon: Monitor, group: "interface" as const }]),
    ...(isMobile ? [{ id: "navbar" as const, label: t("settings.navBar.title"), icon: PanelBottom, group: "interface" as const, parent: "appearance" as const }] : []),
    { id: "language", label: t("settings.language"), icon: Languages, group: "interface" },
    ...(hasSource ? [{ id: "home" as const, label: t("settings.home.title"), icon: Home, group: "interface" as const }] : []),
    { id: "player", label: t("settings.player.title"), icon: MonitorPlay, group: "watching" },
    { id: "network", label: t("settings.network.title"), icon: Wifi, group: "watching" },
    { id: "tracking", label: t("tracking.settings.title"), icon: RefreshCw, group: "accounts" },
    { id: "general", label: t("settings.general"), icon: SlidersHorizontal, group: "system" },
    // Backups write and read a file through the desktop's save/open dialogs; the phone has none yet.
    ...(isMobile ? [] : [{ id: "data" as const, label: t("settings.data.title"), icon: DatabaseBackup, group: "system" as const }]),
    { id: "diagnostics", label: t("settings.diagnostics.title"), icon: ScrollText, group: "system" },
    { id: "about", label: t("settings.about.title"), icon: Info, group: "system" },
  ];
}

/**
 * What the settings search can find: each category's setting names (translation keys, so the
 * search works in the current language) and a few names that are never translated.
 */
export const SETTINGS_SEARCH_INDEX: Record<SettingsCategoryId, { keys: string[]; terms?: string[] }> = {
  appearance: { keys: ["settings.appearance.theme", "settings.appearance.accentColor", "settings.appearance.backgroundTheme"] },
  desktop: { keys: ["settings.desktop.scrollbars", "settings.desktop.shortcuts", "settings.desktop.rememberWindow", "settings.desktop.centeredLayout", "settings.desktop.trackerSearchSort", "settings.desktop.dubSearch", "settings.desktop.posterColumns", "settings.desktop.pagePadding"] },
  navbar: { keys: ["settings.navBar.title"] },
  language: { keys: ["settings.language"] },
  home: { keys: ["settings.home.sort", "settings.home.personalized"] },
  player: { keys: ["settings.player.autoSkipDelay", "settings.player.skipButtonTimeout", "settings.player.watchedThreshold", "settings.player.upscale"], terms: ["Anime4K"] },
  network: {
    keys: ["settings.player.dataSaver", isMobile ? "settings.network.qualityWifi" : "settings.network.qualityMax", ...(isMobile ? ["settings.network.qualityMobile"] : []), "settings.network.buffer", "settings.network.timeout", "settings.network.homeRefresh", "settings.network.maxDownloads", "settings.network.doh", "settings.network.cache", "settings.network.proxy", "settings.network.trafficTitle", "settings.network.cloudflareReset"],
    terms: ["Cloudflare", "DNS"],
  },
  tracking: { keys: ["deviceSync.title", "tracking.import.title"], terms: ["AniList", "MyAnimeList", "Shikimori"] },
  general: { keys: ["settings.discord.enabled", "settings.discord.ignoreNsfw", "settings.catalogAutoLoad.enabled", "settings.autoUpdate"], terms: ["Discord"] },
  data: { keys: ["settings.data.backup", "settings.data.restore"] },
  diagnostics: { keys: ["settings.diagnostics.export", "settings.diagnostics.memory", "settings.diagnostics.saveMemory"] },
  about: { keys: ["update.releaseNotes", "settings.about.github", "settings.about.license", "settings.about.report"] },
};

/** One category's settings. */
export function SettingsCategoryContent({ id, onOpen }: { id: SettingsCategoryId; onOpen?: (id: SettingsCategoryId) => void }) {
  switch (id) {
    case "appearance": return <AppearanceSettings onOpenNavBar={isMobile && onOpen ? () => onOpen("navbar") : undefined} />;
    case "desktop": return <DesktopSection />;
    case "navbar": return <NavBarSection />;
    case "general": return <GeneralSettings />;
    case "language": return <LanguageSection />;
    case "player": return <PlayerSettings />;
    case "network": return <NetworkSection />;
    case "tracking": return <div className="space-y-4"><DeviceSyncSection /><TrackingSection /><BuiltInSourceSections /></div>;
    case "home": return <HomeSortSection />;
    case "data": return <BackupSection />;
    case "diagnostics": return <DiagnosticsSection />;
    case "about": return <AboutSection />;
  }
}

function AppearanceSettings({ onOpenNavBar }: { onOpenNavBar?: () => void }) {
  const { t } = useTranslation();
  const theme = useUiStore((s) => s.theme);
  const setTheme = useUiStore((s) => s.setTheme);
  const accentColor = useUiStore((s) => s.accentColor);
  const defaultAccent = isMobile ? MONO_ACCENT : DEFAULT_ACCENT;
  // White or black picked before the plain accent existed reads as it.
  const currentAccent = isMonoAccent(accentColor) ? MONO_ACCENT : (accentColor ?? defaultAccent);
  const setAccentColor = useUiStore((s) => s.setAccentColor);
  const backgroundTheme = useUiStore((s) => s.backgroundTheme);
  const setBackgroundTheme = useUiStore((s) => s.setBackgroundTheme);
  const customBackgroundGradient = useUiStore((s) => s.customBackgroundGradient);
  const setCustomBackgroundGradient = useUiStore((s) => s.setCustomBackgroundGradient);
  const backgroundGradient = backgroundTheme === CUSTOM_BACKGROUND_THEME_ID
    ? (customBackgroundGradient ? customBackgroundGradientCss(customBackgroundGradient) : undefined)
    : BACKGROUND_THEME_PRESETS.find((p) => p.id === backgroundTheme)?.gradient;

  return (
    <SettingsSection>
      <SettingsRow icon={theme === "dark" ? <Moon className="h-[18px] w-[18px]" strokeWidth={2} /> : <Sun className="h-[18px] w-[18px]" strokeWidth={2} />}>
        {isMobile ? (
          <div className="flex items-center justify-between gap-3">
            <div className="min-w-0">
              <p className="text-sm font-semibold text-text">{t("settings.appearance.theme")}</p>
              <p className="mt-0.5 text-xs leading-relaxed text-muted">{t("settings.appearance.themeHint")}</p>
            </div>
            <div className="flex shrink-0 rounded-lg bg-text/5 p-0.5">
              <ThemeOption active={theme === "light"} icon={Sun} label={t("settings.appearance.light")} onClick={() => setTheme("light")} />
              <ThemeOption active={theme === "dark"} icon={Moon} label={t("settings.appearance.dark")} onClick={() => setTheme("dark")} />
            </div>
          </div>
        ) : (
          <>
            <p className="text-sm font-semibold text-text">{t("settings.appearance.theme")}</p>
            <p className="mt-0.5 text-xs leading-relaxed text-muted">{t("settings.appearance.themeHint")}</p>
            <div role="radiogroup" aria-label={t("settings.appearance.theme")} className="mt-4 grid max-w-[440px] grid-cols-2 gap-3">
              <ThemeCard mode="dark" active={theme === "dark"} icon={Moon} label={t("settings.appearance.dark")} backgroundGradient={backgroundGradient} onClick={() => setTheme("dark")} />
              <ThemeCard mode="light" active={theme === "light"} icon={Sun} label={t("settings.appearance.light")} backgroundGradient={backgroundGradient} onClick={() => setTheme("light")} />
            </div>
          </>
        )}
      </SettingsRow>

      <SettingsRow icon={<Palette className="h-[18px] w-[18px]" strokeWidth={2} />}>
        <p className="text-sm font-semibold text-text">{t("settings.appearance.accentColor")}</p>
        <p className="mt-0.5 text-xs leading-relaxed text-muted">{t("settings.appearance.accentColorHint")}</p>
        <div className="mt-4 flex flex-wrap items-center gap-2.5">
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
          {/* A relative wrapper around the native color input - the input itself is made invisible
              but stays interactive and on top (opacity-0, not display:none), so clicking anywhere
              on our own custom-styled swatch still opens the OS color picker exactly as if the
              native input were the thing visibly clicked. */}
          <label className="relative flex h-8 w-8 shrink-0 cursor-pointer items-center justify-center rounded-full border-[1.5px] border-dashed border-text/25 text-muted transition-colors hover:border-text/50 hover:text-text" title={t("settings.appearance.customColor")}>
            <Plus className="h-3.5 w-3.5" strokeWidth={2.25} />
            <CustomAccentInput value={resolveAccent(currentAccent, theme)} onCommit={setAccentColor} />
          </label>
        </div>
      </SettingsRow>

      <SettingsRow icon={<Sparkles className="h-[18px] w-[18px]" strokeWidth={2} />}>
        <p className="text-sm font-semibold text-text">{t("settings.appearance.backgroundTheme")}</p>
        <p className="mt-0.5 text-xs leading-relaxed text-muted">{t("settings.appearance.backgroundThemeHint")}</p>
        <div className="mt-4 flex flex-wrap items-center gap-2.5">
          <BackgroundThemeSwatch active={backgroundTheme === null} onClick={() => setBackgroundTheme(null)} label={t("settings.appearance.backgroundThemeNone")} />
          {BACKGROUND_THEME_PRESETS.map((preset) => (
            <BackgroundThemeSwatch key={preset.id} gradient={preset.gradient} active={backgroundTheme === preset.id} onClick={() => setBackgroundTheme(preset.id)} />
          ))}
          <SwatchDivider />
          <BackgroundThemeSwatch
            icon={Plus}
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

      {onOpenNavBar && (
        <button type="button" onClick={onOpenNavBar} className="block w-full text-left active:opacity-70">
          <SettingsRow icon={<PanelBottom className="h-[18px] w-[18px]" strokeWidth={2} />}>
            <span className="flex items-center gap-3">
              <span className="min-w-0 flex-1">
                <span className="block text-sm font-semibold text-text">{t("settings.navBar.title")}</span>
                <span className="mt-0.5 block text-xs leading-relaxed text-muted">{t("settings.navBar.rowHint")}</span>
              </span>
              <ChevronRight className="h-5 w-5 shrink-0 text-muted" strokeWidth={2} />
            </span>
          </SettingsRow>
        </button>
      )}
    </SettingsSection>
  );
}

function GeneralSettings() {
  const { t } = useTranslation();
  const autoUpdate = useUiStore((s) => s.autoUpdate);
  const setAutoUpdate = useUiStore((s) => s.setAutoUpdate);
  const newEpisodesEnabled = useNewEpisodesPrefs((s) => s.enabled);
  const setNewEpisodesEnabled = useNewEpisodesPrefs((s) => s.setEnabled);
  const discordRpcEnabled = useUiStore((s) => s.discordRpcEnabled);
  const setDiscordRpcEnabled = useUiStore((s) => s.setDiscordRpcEnabled);
  const discordIgnoreNsfwSources = useUiStore((s) => s.discordIgnoreNsfwSources);
  const setDiscordIgnoreNsfwSources = useUiStore((s) => s.setDiscordIgnoreNsfwSources);
  const catalogAutoLoad = useUiStore((s) => s.catalogAutoLoad);
  const setCatalogAutoLoad = useUiStore((s) => s.setCatalogAutoLoad);
  return (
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
  );
}

function PlayerSettings() {
  const { t } = useTranslation();
  const autoSkipDelaySeconds = usePlayerPrefsStore((s) => s.autoSkipDelaySeconds);
  const setAutoSkipDelaySeconds = usePlayerPrefsStore((s) => s.setAutoSkipDelaySeconds);
  const skipButtonTimeoutSeconds = usePlayerPrefsStore((s) => s.skipButtonTimeoutSeconds);
  const setSkipButtonTimeoutSeconds = usePlayerPrefsStore((s) => s.setSkipButtonTimeoutSeconds);
  const watchedThresholdPercent = usePlayerPrefsStore((s) => s.watchedThresholdPercent);
  const setWatchedThresholdPercent = usePlayerPrefsStore((s) => s.setWatchedThresholdPercent);
  return (
    <>
      <SettingsSection title={t("settings.player.groups.skip")} icon={<FastForward strokeWidth={2} />}>
        <SettingsRow icon={<Timer className="h-[18px] w-[18px]" strokeWidth={2} />}>
          <SecondsControl label={t("settings.player.autoSkipDelay")} hint={t("settings.player.autoSkipDelayHint")} value={autoSkipDelaySeconds} onChange={setAutoSkipDelaySeconds} />
        </SettingsRow>
        <SettingsRow icon={<Timer className="h-[18px] w-[18px]" strokeWidth={2} />}>
          <SecondsControl label={t("settings.player.skipButtonTimeout")} hint={t("settings.player.skipButtonTimeoutHint")} value={skipButtonTimeoutSeconds} onChange={setSkipButtonTimeoutSeconds} />
        </SettingsRow>
      </SettingsSection>
      <SettingsSection title={t("settings.player.groups.watching")} icon={<Eye strokeWidth={2} />}>
        <SettingsRow icon={<CheckCircle2 className="h-[18px] w-[18px]" strokeWidth={2} />}>
          <PercentControl label={t("settings.player.watchedThreshold")} hint={t("settings.player.watchedThresholdHint")} value={watchedThresholdPercent} onChange={setWatchedThresholdPercent} />
        </SettingsRow>
      </SettingsSection>
      <SettingsSection title={t("settings.player.groups.quality")} icon={<ImageUp strokeWidth={2} />}>
        <UpscaleRow />
      </SettingsSection>
    </>
  );
}
