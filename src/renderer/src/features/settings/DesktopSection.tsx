import { useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import { AppWindow, Columns3, Keyboard, LayoutGrid, Mic, MoveVertical, Search } from "lucide-react";
import { useUiStore } from "@/stores/uiStore";
import { hibiki } from "@/lib/hibiki";
import { SettingsGroup, SettingsRow, SettingsSection, SettingsToggleRow, PosterColumnsControl } from "./primitives";

/**
 * The desktop quality-of-life switches (Settings > Desktop). Each one gates a behavior that is on
 * by default, so turning them all off gives the app exactly the interface it had before they
 * existed. The window one lives in the main process, loaded here over IPC.
 */
export function DesktopSection() {
  const { t } = useTranslation();
  const showScrollbars = useUiStore((s) => s.showScrollbars);
  const setShowScrollbars = useUiStore((s) => s.setShowScrollbars);
  const desktopShortcuts = useUiStore((s) => s.desktopShortcuts);
  const setDesktopShortcuts = useUiStore((s) => s.setDesktopShortcuts);
  const centeredLayout = useUiStore((s) => s.centeredLayout);
  const setCenteredLayout = useUiStore((s) => s.setCenteredLayout);
  const trackerSearchSort = useUiStore((s) => s.trackerSearchSort);
  const setTrackerSearchSort = useUiStore((s) => s.setTrackerSearchSort);
  const dubListSearch = useUiStore((s) => s.dubListSearch);
  const setDubListSearch = useUiStore((s) => s.setDubListSearch);
  const posterColumns = useUiStore((s) => s.posterColumns);
  const setPosterColumns = useUiStore((s) => s.setPosterColumns);
  // Main-process value (it must be known before the window exists): read once, then written back.
  const [rememberWindow, setRememberWindow] = useState<boolean | null>(null);
  useEffect(() => {
    let live = true;
    void hibiki.app.getRememberWindow().then((value) => { if (live) setRememberWindow(value); });
    return () => { live = false; };
  }, []);
  const icon = "h-4 w-4";
  return (
    <SettingsSection>
      <SettingsGroup>
        <SettingsToggleRow
          icon={<MoveVertical className={icon} strokeWidth={2} />}
          title={t("settings.desktop.scrollbars")}
          hint={t("settings.desktop.scrollbarsHint")}
          checked={showScrollbars}
          onChange={setShowScrollbars}
        />
        <SettingsToggleRow
          icon={<Keyboard className={icon} strokeWidth={2} />}
          title={t("settings.desktop.shortcuts")}
          hint={t("settings.desktop.shortcutsHint")}
          checked={desktopShortcuts}
          onChange={setDesktopShortcuts}
        />
        <SettingsToggleRow
          icon={<AppWindow className={icon} strokeWidth={2} />}
          title={t("settings.desktop.rememberWindow")}
          hint={t("settings.desktop.rememberWindowHint")}
          checked={rememberWindow ?? true}
          onChange={(value) => {
            setRememberWindow(value);
            void hibiki.app.setRememberWindow(value);
          }}
        />
        <SettingsToggleRow
          icon={<Columns3 className={icon} strokeWidth={2} />}
          title={t("settings.desktop.centeredLayout")}
          hint={t("settings.desktop.centeredLayoutHint")}
          checked={centeredLayout}
          onChange={setCenteredLayout}
        />
        <SettingsToggleRow
          icon={<Search className={icon} strokeWidth={2} />}
          title={t("settings.desktop.trackerSearchSort")}
          hint={t("settings.desktop.trackerSearchSortHint")}
          checked={trackerSearchSort}
          onChange={setTrackerSearchSort}
        />
        <SettingsToggleRow
          icon={<Mic className={icon} strokeWidth={2} />}
          title={t("settings.desktop.dubSearch")}
          hint={t("settings.desktop.dubSearchHint")}
          checked={dubListSearch}
          onChange={setDubListSearch}
        />
      </SettingsGroup>
      <SettingsRow icon={<LayoutGrid className="h-[18px] w-[18px]" strokeWidth={2} />}>
        <PosterColumnsControl
          label={t("settings.desktop.posterColumns")}
          hint={t("settings.desktop.posterColumnsHint")}
          value={posterColumns}
          onChange={setPosterColumns}
        />
      </SettingsRow>
    </SettingsSection>
  );
}
