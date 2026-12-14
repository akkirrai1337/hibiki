// Phone-only parts of the settings page: the category list, its version row and the language picker.
import { useState } from "react";
import { useTranslation } from "react-i18next";
import { useQuery } from "@tanstack/react-query";
import { ArrowDownToLine, ChevronRight, Info, Languages, Sun } from "lucide-react";
import { cn } from "@/lib/cn";
import { motion } from "motion/react";
import { BottomSheet, SheetOption } from "@/components/BottomSheet";
import { SUPPORTED_LOCALES, setLocale } from "@/lib/i18n";
import { hibiki } from "@/lib/hibiki";
import { useAppUpdate, useUpdateFlow } from "@/lib/appUpdate";
import { SettingsRow } from "./primitives";

/**
 * Phone: the language as a row showing the current one, opening the list in a sheet - a row of
 * one chip per language read as a fixed set, and stops fitting as languages are added.
 */
export function MobileLanguagePicker() {
  const { t, i18n } = useTranslation();
  const [open, setOpen] = useState(false);
  return (
    <>
      <button type="button" onClick={() => setOpen(true)} className="block w-full rounded-2xl text-left active:opacity-80">
        <SettingsRow icon={<Languages className="h-[18px] w-[18px]" strokeWidth={2} />}>
          <div className="flex min-h-9 items-center justify-between gap-3">
            <span className="text-sm font-semibold text-text">{t("settings.language")}</span>
            <span className="flex items-center gap-1 text-sm text-muted">
              {t(`settings.languageNames.${i18n.language}`)}
              <ChevronRight className="h-4 w-4" strokeWidth={2} />
            </span>
          </div>
        </SettingsRow>
      </button>
      <BottomSheet open={open} onClose={() => setOpen(false)} title={t("settings.language")}>
        {SUPPORTED_LOCALES.map((locale) => (
          <SheetOption
            key={locale}
            label={t(`settings.languageNames.${locale}`)}
            selected={i18n.language === locale}
            onClick={() => { setLocale(locale); setOpen(false); }}
          />
        ))}
      </BottomSheet>
    </>
  );
}

/** Phone: the settings sections as one card of rows, like a system settings screen. */
export function MobileSettingsList({ categories, onOpen }: {
  categories: Array<{ id: "appearance" | "general" | "player" | "network" | "tracking" | "home" | "data" | "diagnostics"; label: string; icon: typeof Sun }>;
  onOpen: (id: "appearance" | "general" | "player" | "network" | "tracking" | "home" | "data" | "diagnostics") => void;
}) {
  return (
    <motion.div initial={{ opacity: 0.6 }} animate={{ opacity: 1 }} transition={{ duration: 0.16 }} className="px-4 pb-6 pt-1">
      <div className="overflow-hidden rounded-2xl border border-border bg-text/[.03]">
        {categories.map(({ id, label, icon: Icon }, index) => (
          <button
            key={id}
            type="button"
            onClick={() => onOpen(id)}
            className={cn("flex w-full items-center gap-3.5 px-4 py-3.5 text-left active:bg-text/[.06]", index > 0 && "border-t border-border")}
          >
            <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-text/[.07] text-text"><Icon className="h-[18px] w-[18px]" strokeWidth={2} /></span>
            <span className="min-w-0 flex-1 truncate text-[15px] font-medium text-text">{label}</span>
            <ChevronRight className="h-5 w-5 shrink-0 text-muted" strokeWidth={2} />
          </button>
        ))}
      </div>
      <MobileVersionRow />
    </motion.div>
  );
}

/** The app's own version under the list; when a newer one is out, the way back to its sheet. */
function MobileVersionRow() {
  const { t } = useTranslation();
  const update = useAppUpdate();
  const openSheet = useUpdateFlow((s) => s.openSheet);
  const downloading = useUpdateFlow((s) => s.phase.kind === "downloading");
  const version = useQuery({ queryKey: ["appVersion"], queryFn: () => hibiki.app.getVersion(), staleTime: Infinity }).data;
  if (!version) return null;
  const content = <>
    <span className={cn("flex h-9 w-9 shrink-0 items-center justify-center rounded-xl", update ? "bg-emerald-500/15 text-emerald-400" : "bg-text/[.07] text-text")}>
      {update ? <ArrowDownToLine className="h-[18px] w-[18px]" strokeWidth={2} /> : <Info className="h-[18px] w-[18px]" strokeWidth={2} />}
    </span>
    <span className="min-w-0 flex-1">
      <span className="block truncate text-[15px] font-medium text-text">{t("update.settingsVersion", { version })}</span>
      <span className={cn("block truncate text-[12.5px]", update ? "text-emerald-400" : "text-muted")}>
        {update ? t("update.settingsAvailable", { version: update.version }) : t("update.settingsLatest")}
      </span>
    </span>
    {update && (downloading
      ? <span className="h-2 w-2 shrink-0 animate-pulse rounded-full bg-emerald-400" />
      : <ChevronRight className="h-5 w-5 shrink-0 text-muted" strokeWidth={2} />)}
  </>;
  const shell = "mt-3 flex w-full items-center gap-3.5 rounded-2xl border border-border bg-text/[.03] px-4 py-3.5 text-left";
  return update
    ? <button type="button" onClick={openSheet} className={cn(shell, "active:bg-text/[.06]")}>{content}</button>
    : <div className={shell}>{content}</div>;
}
