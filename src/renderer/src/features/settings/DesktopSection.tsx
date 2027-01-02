import { useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import { useMutation } from "@tanstack/react-query";
import { AppWindow, Columns3, Keyboard, LayoutGrid, Mic, MoveHorizontal, MoveVertical, Search } from "lucide-react";
import { useUiStore } from "@/stores/uiStore";
import { hibiki } from "@/lib/hibiki";
import { ChoiceRow, SettingsGroup, SettingsRow, SettingsSection, SettingsToggleRow, PagePaddingControl, PosterSizeControl } from "./primitives";

/**
 * The desktop quality-of-life switches (Settings > Desktop). Each one gates a behavior that is on
 * by default, so turning them all off gives the app exactly the interface it had before they
 * existed. The window one lives in the main process, loaded here over IPC.
 */
export function DesktopSection() {
  const { t } = useTranslation();
  const scrollbarMode = useUiStore((s) => s.scrollbarMode);
  const setScrollbarMode = useUiStore((s) => s.setScrollbarMode);
  const pagePadding = useUiStore((s) => s.pagePadding);
  const setPagePadding = useUiStore((s) => s.setPagePadding);
  const desktopShortcuts = useUiStore((s) => s.desktopShortcuts);
  const setDesktopShortcuts = useUiStore((s) => s.setDesktopShortcuts);
  const centeredLayout = useUiStore((s) => s.centeredLayout);
  const setCenteredLayout = useUiStore((s) => s.setCenteredLayout);
  const trackerSearchSort = useUiStore((s) => s.trackerSearchSort);
  const setTrackerSearchSort = useUiStore((s) => s.setTrackerSearchSort);
  const dubListSearch = useUiStore((s) => s.dubListSearch);
  const setDubListSearch = useUiStore((s) => s.setDubListSearch);
  const posterSize = useUiStore((s) => s.posterSize);
  const setPosterSize = useUiStore((s) => s.setPosterSize);
  // Main-process value (it must be known before the window exists): read once, then written back.
  const [rememberWindow, setRememberWindow] = useState<boolean | null>(null);
  const rememberWindowSave = useMutation({
    mutationFn: (value: boolean) => hibiki.app.setRememberWindow(value),
    onSuccess: (_, value) => setRememberWindow(value),
  });
  useEffect(() => {
    let live = true;
    void hibiki.app.getRememberWindow().then((value) => { if (live) setRememberWindow(value); });
    return () => { live = false; };
  }, []);
  const icon = "h-4 w-4";
  return (
    <SettingsSection>
      <SettingsGroup>
        <ChoiceRow
          icon={<MoveVertical className={icon} strokeWidth={2} />}
          title={t("settings.desktop.scrollbars")}
          hint={t("settings.desktop.scrollbarsHint")}
          value={scrollbarMode}
          options={[
            { id: "hidden", label: t("settings.desktop.scrollbarHidden") },
            { id: "thin", label: t("settings.desktop.scrollbarThin") },
            { id: "system", label: t("settings.desktop.scrollbarSystem") },
          ]}
          onChange={setScrollbarMode}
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
          hint={t(rememberWindowSave.isError ? "settings.desktop.rememberWindowFailed" : "settings.desktop.rememberWindowHint")}
          checked={rememberWindow ?? true}
          disabled={rememberWindow === null || rememberWindowSave.isPending}
          onChange={(value) => rememberWindowSave.mutate(value)}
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
      <SettingsRow icon={<MoveHorizontal className="h-[18px] w-[18px]" strokeWidth={2} />}>
        <PagePaddingControl
          label={t("settings.desktop.pagePadding")}
          hint={t("settings.desktop.pagePaddingHint")}
          value={pagePadding}
          onChange={setPagePadding}
        />
      </SettingsRow>
      <SettingsRow icon={<LayoutGrid className="h-[18px] w-[18px]" strokeWidth={2} />}>
        <PosterSizeControl
          label={t("settings.desktop.posterColumns")}
          hint={t("settings.desktop.posterColumnsHint")}
          value={posterSize}
          onChange={setPosterSize}
        />
      </SettingsRow>
    </SettingsSection>
  );
}
