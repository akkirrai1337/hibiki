import { useTranslation } from "react-i18next";

/** "just now", "5 min ago", a date once it is over a day - for when something was last synced. */
export function useRelativeTime() {
  const { t } = useTranslation();
  return (at: number | null) => {
    if (!at) return t("deviceSync.never");
    const minutes = Math.round((Date.now() - at) / 60_000);
    if (minutes < 1) return t("deviceSync.justNow");
    if (minutes < 60) return t("deviceSync.minutesAgo", { count: minutes });
    const hours = Math.round(minutes / 60);
    if (hours < 24) return t("deviceSync.hoursAgo", { count: hours });
    return new Date(at).toLocaleDateString();
  };
}
