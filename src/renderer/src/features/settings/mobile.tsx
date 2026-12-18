// Phone-only parts of the settings page: the category list and the way into "About" under it.
import { useTranslation } from "react-i18next";
import { Link } from "@tanstack/react-router";
import { ChevronRight, Radio, User, type LucideIcon } from "lucide-react";
import appIcon from "@/assets/app-icon.svg";
import { cn } from "@/lib/cn";
import { motion } from "motion/react";
import { useAppUpdate, useUpdateFlow } from "@/lib/appUpdate";
import { useSourceUpdateCount } from "@/lib/sourceUpdates";
import { useAppVersion } from "./AboutSection";
import { useMobileTabs } from "@/lib/mobileTabs";
import { categoryTone, IconTile } from "./tone";
import type { SettingsCategoryId } from "./categories";

/** Phone: the settings sections as one card of rows, like a system settings screen, and "About" in a card of its own. */
export function MobileSettingsList<Id extends SettingsCategoryId>({ categories, onOpen }: {
  categories: Array<{ id: Id | "about"; label: string; icon: LucideIcon }>;
  onOpen: (id: Id | "about") => void;
}) {
  const { t } = useTranslation();
  const sourceUpdateCount = useSourceUpdateCount();
  const tabs = useMobileTabs();
  return (
    <motion.div initial={{ opacity: 0.6 }} animate={{ opacity: 1 }} transition={{ duration: 0.16 }} className="px-4 pb-6 pt-1">
      <div className="overflow-hidden rounded-2xl border border-border bg-text/3">
        {/* Taken out of the bottom bar, the profile is reached from here. */}
        {!tabs.includes("/profile") && (
          <Link to="/profile" className="flex w-full items-center gap-3.5 border-b border-border px-4 py-3.5 text-left active:bg-text/6">
            <IconTile size="md" tone={categoryTone("profile")}><User className="h-[18px] w-[18px]" strokeWidth={2} /></IconTile>
            <span className="min-w-0 flex-1 truncate text-[15px] font-medium text-text">{t("nav.profile")}</span>
            <ChevronRight className="h-5 w-5 shrink-0 text-muted" strokeWidth={2} />
          </Link>
        )}
        {/* A page of its own, also behind the button beside the profile's gear; looked for here as well. */}
        <Link to="/sources" className="flex w-full items-center gap-3.5 px-4 py-3.5 text-left active:bg-text/6">
          <IconTile size="md" tone={categoryTone("sources")}><Radio className="h-[18px] w-[18px]" strokeWidth={2} /></IconTile>
          <span className="min-w-0 flex-1 truncate text-[15px] font-medium text-text">{t("nav.sources")}</span>
          {sourceUpdateCount > 0 && <span className="flex h-5 min-w-5 shrink-0 items-center justify-center rounded-full bg-rose-500 px-1.5 text-[11px] font-bold leading-none text-white">{sourceUpdateCount > 9 ? "9+" : sourceUpdateCount}</span>}
          <ChevronRight className="h-5 w-5 shrink-0 text-muted" strokeWidth={2} />
        </Link>
        {categories.filter((category) => category.id !== "about").map(({ id, label, icon: Icon }) => (
          <button
            key={id}
            type="button"
            onClick={() => onOpen(id)}
            className="flex w-full items-center gap-3.5 border-t border-border px-4 py-3.5 text-left active:bg-text/6"
          >
            <IconTile size="md" tone={categoryTone(id)}><Icon className="h-[18px] w-[18px]" strokeWidth={2} /></IconTile>
            <span className="min-w-0 flex-1 truncate text-[15px] font-medium text-text">{label}</span>
            <ChevronRight className="h-5 w-5 shrink-0 text-muted" strokeWidth={2} />
          </button>
        ))}
      </div>
      <MobileAboutRow onOpen={() => onOpen("about")} />
    </motion.div>
  );
}

/** Opens "About"; says the version right here, and in green that a newer one is out. */
function MobileAboutRow({ onOpen }: { onOpen: () => void }) {
  const { t } = useTranslation();
  const update = useAppUpdate();
  const downloading = useUpdateFlow((s) => s.phase.kind === "downloading");
  const version = useAppVersion();
  return (
    <button type="button" onClick={onOpen} className="mt-3 flex w-full items-center gap-3.5 rounded-2xl border border-border bg-text/3 px-4 py-3.5 text-left active:bg-text/6">
      <img src={appIcon} alt="" className="h-9 w-9 shrink-0 rounded-[10px]" />
      <span className="min-w-0 flex-1">
        <span className="block truncate text-[15px] font-medium text-text">{t("settings.about.title")}</span>
        <span className={cn("block truncate text-[12.5px]", update ? "text-emerald-400" : "text-muted")}>
          {update
            ? t("update.settingsAvailable", { version: update.version })
            : version ? `${t("update.settingsVersion", { version })} · ${t("update.settingsLatest")}` : "hibiki"}
        </span>
      </span>
      {downloading && <span className="h-2 w-2 shrink-0 animate-pulse rounded-full bg-emerald-400" />}
      <ChevronRight className="h-5 w-5 shrink-0 text-muted" strokeWidth={2} />
    </button>
  );
}
