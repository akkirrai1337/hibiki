// Desktop Settings: a window over the app, the way Modrinth and Discord do it - the app's own
// sidebar is not beside it, so there is one navigation on screen, not two. A rail of grouped
// categories with a search, the category's settings beside it, and the version at the rail's foot.
import { useEffect, useMemo, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { AnimatePresence, motion } from "motion/react";
import { useRouterState } from "@tanstack/react-router";
import { ArrowDownToLine, Search, X } from "lucide-react";
import appIcon from "@/assets/app-icon.svg";
import { useAppUpdate } from "@/lib/appUpdate";
import { cn } from "@/lib/cn";
import { usePopoverTheme } from "@/lib/usePopoverTheme";
import { useSettingsModalStore } from "@/stores/settingsModalStore";
import { useSettingsIntentStore } from "@/stores/settingsIntentStore";
import { categoryTone, IconTile } from "./tone";
import { SETTINGS_GROUPS, SETTINGS_SEARCH_INDEX, SettingsCategoryContent, useSettingsCategories, type SettingsCategory, type SettingsCategoryId } from "./categories";
import { builtInSectionId } from "./BuiltInSourceSection";
import { useAppVersion } from "./AboutSection";

export function SettingsModal() {
  const open = useSettingsModalStore((s) => s.open);
  const close = useSettingsModalStore((s) => s.close);
  const openSettings = useSettingsModalStore((s) => s.openSettings);
  // "Sign in first" from elsewhere (a comment, a rating): open at that source's account.
  const accountOf = useSettingsIntentStore((s) => s.accountOf);
  useEffect(() => {
    if (accountOf) openSettings("tracking");
  }, [accountOf, openSettings]);

  // Going to another page from the sidebar closes it.
  const pathname = useRouterState({ select: (state) => state.location.pathname });
  // Not when stepping back from /settings itself: that way in opened it (routes/__root.tsx).
  const previousPath = useRef(pathname);
  useEffect(() => {
    if (previousPath.current !== pathname && previousPath.current !== "/settings" && pathname !== "/settings") close();
    previousPath.current = pathname;
  }, [pathname, close]);

  useEffect(() => {
    if (!open) return;
    const onKey = (event: KeyboardEvent) => {
      // A dropdown or picker inside the window closes itself first.
      if (event.key === "Escape" && !event.defaultPrevented) close();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [open, close]);

  return (
    <AnimatePresence>
      {open && (
        // Below the title bar and beside the sidebar: both stay as they are and usable (the gear
        // closes it again, any other entry leaves for its page).
        <div className="fixed bottom-0 left-(--sidebar-width,0px) right-0 top-10 z-50 flex items-center justify-center p-6">
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            transition={{ duration: 0.18 }}
            onClick={close}
            className="absolute inset-0 bg-black/55 backdrop-blur-[3px]"
          />
          <SettingsWindow onClose={close} />
        </div>
      )}
    </AnimatePresence>
  );
}

function SettingsWindow({ onClose }: { onClose: () => void }) {
  const { t } = useTranslation();
  const popoverTheme = usePopoverTheme();
  const categories = useSettingsCategories();
  const requested = useSettingsModalStore((s) => s.category);
  const [picked, setPicked] = useState<SettingsCategoryId>(() => (requested as SettingsCategoryId | null) ?? lastCategory);
  // A category can disappear while open (Home, once the last source is removed).
  const category = categories.find((c) => c.id === picked) ?? categories[0];
  const [query, setQuery] = useState("");
  const contentRef = useRef<HTMLDivElement>(null);
  const dialogRef = useRef<HTMLDivElement>(null);

  useEffect(() => { lastCategory = category.id; }, [category.id]);
  useEffect(() => {
    if (requested) setPicked(requested as SettingsCategoryId);
  }, [requested]);
  useEffect(() => {
    const previous = document.activeElement as HTMLElement | null;
    dialogRef.current?.focus();
    return () => previous?.focus?.();
  }, []);

  const accountOf = useSettingsIntentStore((s) => s.accountOf);
  const clearIntent = useSettingsIntentStore((s) => s.clear);
  useEffect(() => {
    if (!accountOf) return;
    setPicked("tracking");
    clearIntent();
    // Once the sections above it have their height.
    setTimeout(() => document.getElementById(builtInSectionId(accountOf))?.scrollIntoView({ block: "center", behavior: "smooth" }), 350);
  }, [accountOf, clearIntent]);

  const show = (id: SettingsCategoryId) => {
    setPicked(id);
    contentRef.current?.scrollTo({ top: 0 });
  };
  const showSetting = (id: SettingsCategoryId, title: string) => {
    show(id);
    // After the category has rendered: bring the setting into view and mark it for a moment.
    window.setTimeout(() => {
      const root = contentRef.current;
      if (!root) return;
      const match = [...root.querySelectorAll<HTMLElement>("p, span, h3, label, button")].find((el) => el.children.length === 0 && el.textContent?.trim() === title);
      if (!match) return;
      const target = match.closest<HTMLElement>(".settings-card > *, .settings-card") ?? match;
      target.scrollIntoView({ block: "center", behavior: "smooth" });
      target.classList.remove("settings-flash");
      void target.offsetWidth;
      target.classList.add("settings-flash");
    }, 80);
  };

  return (
    <motion.div
      ref={dialogRef}
      role="dialog"
      aria-modal="true"
      aria-label={t("nav.settings")}
      tabIndex={-1}
      initial={{ opacity: 0, scale: 0.97, y: 8 }}
      animate={{ opacity: 1, scale: 1, y: 0 }}
      exit={{ opacity: 0, scale: 0.98, y: 4 }}
      transition={{ duration: 0.2, ease: [0.2, 0.8, 0.2, 1] }}
      style={popoverTheme}
      className="relative flex h-full max-h-[880px] w-full max-w-[1200px] flex-col overflow-hidden rounded-2xl border border-border bg-app-popover shadow-2xl outline-hidden"
    >
      <header className="flex shrink-0 items-center justify-between border-b border-border px-7 py-4">
        <h1 className="text-xl font-bold tracking-tight text-text">{t("nav.settings")}</h1>
        <button
          type="button"
          onClick={onClose}
          aria-label={t("common.close")}
          title={`${t("common.close")} (Esc)`}
          className="flex h-9 w-9 items-center justify-center rounded-full border border-border text-muted transition-colors hover:bg-text/6 hover:text-text"
        >
          <X className="h-4 w-4" strokeWidth={2.25} />
        </button>
      </header>
      <div className="flex min-h-0 flex-1">
        <aside className="flex w-[260px] shrink-0 flex-col border-r border-border">
          <div className="px-3 pt-4">
            <label className="flex h-9 items-center gap-2.5 rounded-lg border border-border bg-text/3 px-3 text-muted focus-within:border-text/30">
              <Search className="h-4 w-4 shrink-0" strokeWidth={2} />
              <input
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === "Escape" && query) {
                    e.preventDefault();
                    setQuery("");
                  }
                }}
                placeholder={t("settings.search.placeholder")}
                className="min-w-0 flex-1 bg-transparent text-[13px] text-text outline-hidden placeholder:text-muted"
              />
              {query && (
                <button type="button" onClick={() => setQuery("")} aria-label={t("common.close")} className="text-muted hover:text-text">
                  <X className="h-3.5 w-3.5" strokeWidth={2.25} />
                </button>
              )}
            </label>
          </div>
          <nav className="no-scrollbar min-h-0 flex-1 overflow-y-auto px-3 pb-4 pt-1">
            {query.trim()
              ? <SearchResults query={query} categories={categories} onPick={(id, title) => { setQuery(""); if (title) showSetting(id, title); else show(id); }} />
              : SETTINGS_GROUPS.map((group) => {
                const items = categories.filter((c) => c.group === group);
                if (items.length === 0) return null;
                return (
                  <div key={group}>
                    <p className="px-3 pb-1.5 pt-4 text-xs font-medium text-muted">{t(`settings.groups.${group}`)}</p>
                    {items.map((c) => <RailItem key={c.id} category={c} active={c.id === category.id} onClick={() => show(c.id)} />)}
                  </div>
                );
              })}
          </nav>
          <VersionFooter active={category.id === "about"} onOpen={() => show("about")} />
        </aside>
        <div ref={contentRef} className="min-w-0 flex-1 overflow-y-auto">
          <div className="max-w-[780px] px-10 pb-10 pt-8">
            <CategoryHeader category={category} />
            <SettingsCategoryContent id={category.id} />
          </div>
        </div>
      </div>
    </motion.div>
  );
}

// The category last open, so the window comes back where it was left.
let lastCategory: SettingsCategoryId = "appearance";

/** The open category's name over its settings, beside its icon in the category's colour. */
function CategoryHeader({ category }: { category: SettingsCategory }) {
  const Icon = category.icon;
  return (
    <div className="mb-7 flex items-center gap-3.5">
      <IconTile size="lg" tone={categoryTone(category.id)}><Icon className="h-[22px] w-[22px]" strokeWidth={2} /></IconTile>
      <h2 className="text-xl font-bold tracking-[-.01em] text-text">{category.label}</h2>
    </div>
  );
}

function RailItem({ category, active, onClick }: { category: SettingsCategory; active: boolean; onClick: () => void }) {
  const Icon = category.icon;
  return (
    <button
      type="button"
      onClick={onClick}
      aria-current={active ? "page" : undefined}
      className={cn(
        "flex h-9 w-full items-center gap-2.5 rounded-lg px-2 text-left text-[13.5px] font-medium transition-colors",
        active ? "bg-text/8 text-text" : "text-muted hover:bg-text/5 hover:text-text",
      )}
    >
      <IconTile tone={categoryTone(category.id)} className="h-[26px] w-[26px] rounded-[7px]"><Icon className="h-[15px] w-[15px]" strokeWidth={2} /></IconTile>
      <span className="truncate">{category.label}</span>
    </button>
  );
}

/** What the search found: categories by name, and settings by name with their category under them. */
function SearchResults({ query, categories, onPick }: { query: string; categories: SettingsCategory[]; onPick: (id: SettingsCategoryId, title?: string) => void }) {
  const { t } = useTranslation();
  const results = useMemo(() => {
    const needle = query.trim().toLocaleLowerCase();
    const found: Array<{ category: SettingsCategory; title?: string }> = [];
    for (const category of categories) {
      if (category.label.toLocaleLowerCase().includes(needle)) found.push({ category });
      const entry = SETTINGS_SEARCH_INDEX[category.id];
      const titles = entry.keys.map((key) => t(key)).filter((title) => title && title !== category.label);
      for (const title of titles) if (title.toLocaleLowerCase().includes(needle)) found.push({ category, title });
      // An untranslated name (a tracker, a service) leads to its category.
      if (entry.terms?.some((term) => term.toLocaleLowerCase().includes(needle)) && !found.some((f) => f.category.id === category.id)) found.push({ category });
    }
    return found;
  }, [query, categories, t]);
  if (results.length === 0) return <p className="px-3 pt-5 text-[13px] text-muted">{t("settings.search.empty")}</p>;
  return (
    <div className="pt-3">
      {results.map(({ category, title }) => {
        const Icon = category.icon;
        return (
          <button
            key={`${category.id}:${title ?? ""}`}
            type="button"
            onClick={() => onPick(category.id, title)}
            className="flex w-full items-start gap-3 rounded-lg px-3 py-2 text-left transition-colors hover:bg-text/5"
          >
            <IconTile tone={categoryTone(category.id)} className="h-7 w-7 rounded-[8px]"><Icon className="h-4 w-4" strokeWidth={2} /></IconTile>
            <span className="min-w-0">
              <span className="block truncate text-[13.5px] font-medium text-text">{title ?? category.label}</span>
              {title && <span className="block truncate text-xs text-muted">{category.label}</span>}
            </span>
          </button>
        );
      })}
    </div>
  );
}

/** The rail's foot: the app, its version and whether an update waits; opens "About". */
function VersionFooter({ active, onOpen }: { active: boolean; onOpen: () => void }) {
  const { t } = useTranslation();
  const version = useAppVersion();
  const update = useAppUpdate();
  const platform = platformName();
  return (
    <div className="shrink-0 border-t border-border p-2">
      <button
        type="button"
        onClick={onOpen}
        className={cn("flex w-full items-center gap-3 rounded-lg px-3 py-2.5 text-left transition-colors", active ? "bg-text/6" : "hover:bg-text/5")}
      >
        <img src={appIcon} alt="" className="h-9 w-9 shrink-0 rounded-[10px]" />
        <span className="min-w-0 flex-1">
          <span className="block truncate text-[13px] font-semibold text-text">
            hibiki <span className="font-medium tabular-nums text-muted">{version ?? ""}</span>
          </span>
          <span className={cn("block truncate text-xs", update ? "text-emerald-400" : "text-muted")}>
            {update ? t("update.settingsAvailable", { version: update.version }) : [t("update.settingsLatest"), platform].filter(Boolean).join(" · ")}
          </span>
        </span>
        {update && <ArrowDownToLine className="h-4 w-4 shrink-0 text-emerald-400" strokeWidth={2} />}
      </button>
    </div>
  );
}

function platformName(): string | null {
  const platform = (navigator as Navigator & { userAgentData?: { platform?: string } }).userAgentData?.platform || navigator.platform || "";
  if (/win/i.test(platform)) return "Windows";
  if (/mac/i.test(platform)) return "macOS";
  if (/linux/i.test(platform)) return "Linux";
  return platform || null;
}
