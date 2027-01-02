import { useTranslation } from "react-i18next";
import { retryUiSettingsSave, useUiStorageStatus } from "@/stores/uiStore";

export function UiSettingsSaveWarning() {
  const { t } = useTranslation();
  const pending = useUiStorageStatus((state) => state.pending);
  if (!pending) return null;
  return (
    <div role="alert" className="flex flex-wrap items-center justify-between gap-2 border-b border-border px-4 py-3 text-sm text-text">
      <span>{t("settings.uiSaveFailed")}</span>
      <button type="button" className="rounded-lg bg-text/10 px-3 py-1.5 font-semibold hover:bg-text/15" onClick={retryUiSettingsSave}>
        {t("common.retry")}
      </button>
    </div>
  );
}
