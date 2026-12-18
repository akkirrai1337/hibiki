// Settings on the phone: a list of sections, each opening as a screen of its own (Back returns to
// the list). On desktop Settings is a window over the app instead (features/settings/SettingsModal).
import { useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import { useRouter } from "@tanstack/react-router";
import { motion } from "motion/react";
import { isMobile, useBackHandler } from "@/lib/mobile";
import { MobilePageHeader } from "@/components/MobilePageHeader";
import { useSettingsIntentStore } from "@/stores/settingsIntentStore";
import { builtInSectionId } from "@/features/settings/BuiltInSourceSection";
import { useMobileTabs } from "@/lib/mobileTabs";
import { SettingsCategoryContent, useSettingsCategories, type SettingsCategoryId } from "@/features/settings/categories";
import { MobileSettingsList } from "@/features/settings/mobile";

// The phone's list keeps its own order; the desktop rail groups them instead.
const MOBILE_ORDER: SettingsCategoryId[] = ["appearance", "navbar", "general", "language", "player", "network", "tracking", "home", "data", "diagnostics", "about"];

export function SettingsPage() {
  const { t } = useTranslation();
  const categories = [...useSettingsCategories()].sort((a, b) => MOBILE_ORDER.indexOf(a.id) - MOBILE_ORDER.indexOf(b.id));
  const [mobileCategory, setMobileCategory] = useState<SettingsCategoryId | null>(null);
  const mobileOpen = categories.find((c) => c.id === mobileCategory) ?? null;
  const hasOwnTab = useMobileTabs().includes("/settings");
  const router = useRouter();
  // Sent here to sign in: Back leads to where that was asked, not to the list of sections.
  const [sentHere, setSentHere] = useState(false);
  const openMobileCategory = (id: SettingsCategoryId | null) => {
    setMobileCategory(id);
    // A section opens at its top, and the list comes back at its own.
    document.querySelector<HTMLElement>('[data-page-scroll="/settings"]')?.scrollTo({ top: 0 });
  };
  const leaveMobileCategory = () => {
    if (sentHere) router.history.back();
    setSentHere(false);
    openMobileCategory(mobileOpen?.parent ?? null);
  };
  useBackHandler(mobileOpen !== null, leaveMobileCategory);
  const accountOf = useSettingsIntentStore((s) => s.accountOf);
  const clearIntent = useSettingsIntentStore((s) => s.clear);
  useEffect(() => {
    if (!accountOf || !isMobile) return;
    setMobileCategory("tracking");
    setSentHere(true);
    clearIntent();
    // Once the sections above it have their height.
    setTimeout(() => document.getElementById(builtInSectionId(accountOf))?.scrollIntoView({ block: "center", behavior: "smooth" }), 350);
  }, [accountOf, clearIntent]);

  // Desktop never shows this page (the root layout opens the window instead).
  if (!isMobile) return null;

  return <div className="flex min-h-full flex-col bg-app-bg">
    <div className="px-4 pt-2">
      <MobilePageHeader title={mobileOpen?.label ?? t("nav.settings")} parent={hasOwnTab ? undefined : "/profile"} onBack={mobileOpen ? leaveMobileCategory : undefined} />
    </div>
    {!mobileOpen && <MobileSettingsList categories={categories.filter((category) => !category.parent)} onOpen={openMobileCategory} />}
    {mobileOpen && <motion.div
      // A section slides in over where the list was, as a screen of its own.
      key={mobileOpen.id}
      initial={{ opacity: 0.5, x: 28 }}
      animate={{ opacity: 1, x: 0 }}
      transition={{ duration: 0.22, ease: [0.2, 0.8, 0.2, 1] }}
      className="min-w-0 flex-1 px-4 pb-6 pt-1"
    >
      <SettingsCategoryContent id={mobileOpen.id} onOpen={openMobileCategory} />
    </motion.div>}
  </div>;
}
