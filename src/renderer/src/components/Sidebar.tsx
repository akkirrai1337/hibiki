import { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { Link, useNavigate, useRouterState } from "@tanstack/react-router";
import { useTranslation } from "react-i18next";
import { AnimatePresence, motion } from "motion/react";
import { Check, Home, LayoutGrid, Bookmark, Download, ListChecks, Radio, User, Settings } from "lucide-react";
import { usePopoverTheme } from "@/lib/usePopoverTheme";
import { useUiStore } from "@/stores/uiStore";
import { useSettingsModalStore } from "@/stores/settingsModalStore";
import { useSourceUpdateCount } from "@/lib/sourceUpdates";
import { cn } from "@/lib/cn";
import { AvatarNavIcon } from "@/components/AvatarNavIcon";
import { SidebarRecent } from "@/components/SidebarRecent";
import { clearSectionTitle, getSectionTitle, isRememberedTitlePath, type BrowseSection } from "@/lib/sectionTitleMemory";

// An icon-only rail: labels live in hover tooltips, and the room under the icons holds the last
// watched titles (see SidebarRecent).
const RAIL_WIDTH = 72;
const RAIL_ITEM_CLASS = "app-no-drag group relative flex h-11 w-11 items-center justify-center rounded-xl text-muted transition-colors hover:bg-text/6 hover:text-text";

const navigation = [
  { to: "/", labelKey: "nav.home", icon: Home },
  { to: "/catalog", labelKey: "nav.catalog", icon: LayoutGrid },
  { to: "/library", labelKey: "library.title", icon: Bookmark },
  { to: "/downloads", labelKey: "downloads.title", icon: Download },
  { to: "/trackers", labelKey: "trackers.title", icon: ListChecks },
  { to: "/sources", labelKey: "nav.sources", icon: Radio },
] as const;

const bottomNavigation = [
  { to: "/settings", labelKey: "nav.settings", icon: Settings },
  { to: "/profile", labelKey: "nav.profile", icon: User },
] as const;

// Settings is where the hidden entries are brought back from, so it is never offered for hiding.
const ALWAYS_SHOWN = "/settings";

export function Sidebar() {
  const { t } = useTranslation();
  const sourceUpdateCount = useSourceUpdateCount();
  const hiddenNav = useUiStore((s) => s.hiddenNav);
  const [menu, setMenu] = useState<{ x: number; y: number } | null>(null);

  // Exposed as a CSS var so pages that paint a full-viewport-width fixed background of their own
  // (the anime detail page's blurred-poster backdrop) can stop short of the sidebar instead of
  // running full bleed underneath a translucent one (the "app background" theme, see lib/theme.ts).
  useEffect(() => {
    document.documentElement.style.setProperty("--sidebar-width", `${RAIL_WIDTH}px`);
  }, []);

  return (
    <aside
      // The column must never push its two bottom buttons (settings, profile) out of the window:
      // the recent posters scroll in whatever room is left (see SidebarRecent), and on a window
      // too short for even the icons the rail scrolls - at that size a clipped hover tooltip is
      // the lesser evil.
      className="relative z-20 flex shrink-0 flex-col items-center border-r border-border bg-app-surface pb-4 pt-4 [@media(max-height:480px)]:no-scrollbar [@media(max-height:480px)]:overflow-y-auto"
      style={{ width: RAIL_WIDTH }}
      onContextMenu={(event) => {
        event.preventDefault();
        setMenu({ x: event.clientX, y: event.clientY });
      }}
    >
      <nav className="flex shrink-0 flex-col items-center gap-1">{navigation.filter((item) => !hiddenNav.includes(item.to)).map((item) => <NavLink key={item.to} to={item.to} label={t(item.labelKey)} icon={item.icon} badgeCount={item.to === "/sources" ? sourceUpdateCount : 0} />)}</nav>
      <SidebarRecent />
      <div className="mt-auto flex shrink-0 flex-col items-center gap-1 pt-3">
        {bottomNavigation.filter((item) => !hiddenNav.includes(item.to)).map((item) => item.to === "/settings"
          ? <SettingsNavButton key={item.to} label={t(item.labelKey)} icon={item.icon} />
          : <NavLink key={item.to} to={item.to} label={t(item.labelKey)} icon={item.icon} />)}
      </div>
      <AnimatePresence>{menu && <NavMenu at={menu} onClose={() => setMenu(null)} />}</AnimatePresence>
    </aside>
  );
}

/** Settings opens as a window over the app (SettingsModal), so it is a button, lit while that is open. */
function SettingsNavButton({ label, icon: Icon }: { label: string; icon: typeof Home }) {
  const open = useSettingsModalStore((s) => s.open);
  const openSettings = useSettingsModalStore((s) => s.openSettings);
  const close = useSettingsModalStore((s) => s.close);
  return (
    <button type="button" aria-label={label} aria-pressed={open} onClick={() => (open ? close() : openSettings())} className={cn(RAIL_ITEM_CLASS, open && "text-text!")}>
      <span className={cn("absolute left-[-14px] top-1/2 h-5 w-[3px] -translate-y-1/2 rounded-r-full bg-accent transition-opacity", open ? "opacity-100" : "opacity-0")} />
      {open && <span className="absolute inset-0 rounded-xl bg-text/9" />}
      <span className="relative z-10 shrink-0"><Icon className="h-[19px] w-[19px]" strokeWidth={2} /></span>
      <RailTooltip label={label} />
    </button>
  );
}

/** The rail's own label: a small pill to the right of the icon, shown on hover/focus. */
export function RailTooltip({ label }: { label: string }) {
  return (
    <span className="pointer-events-none absolute left-full top-1/2 z-30 ml-3 -translate-x-1 -translate-y-1/2 whitespace-nowrap rounded-lg border border-border bg-app-popover px-2.5 py-1 text-xs font-medium text-text opacity-0 shadow-lg transition-[opacity,translate] duration-150 group-hover:translate-x-0 group-hover:opacity-100 group-focus-visible:translate-x-0 group-focus-visible:opacity-100">
      {label}
    </span>
  );
}

function NavLink({
  to,
  label,
  icon: Icon,
  badgeCount = 0,
}: {
  to: "/" | "/catalog" | "/library" | "/downloads" | "/trackers" | "/sources" | "/settings" | "/profile";
  label: string;
  icon: typeof Home;
  badgeCount?: number;
}) {
  const navigate = useNavigate();
  const pathname = useRouterState({ select: (state) => (state.resolvedLocation ?? state.location).pathname });
  const section: BrowseSection | null = to === "/" ? "home" : to === "/catalog" ? "catalog" : null;
  return <Link to={to} aria-label={label} data-browse-section={section ?? undefined} onClick={(event) => {
    if (!section || event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
    // Clicking the section while already there, or while viewing its remembered title, returns
    // to the section itself. From any other page it opens that section's remembered title.
    if (pathname === to) return;
    const remembered = getSectionTitle(section);
    if (!remembered) return;
    if (isRememberedTitlePath(pathname, remembered)) {
      clearSectionTitle(section);
      return;
    }
    event.preventDefault();
    void navigate({ to: "/anime/$sourceId/$animeId", params: remembered });
  }} className={RAIL_ITEM_CLASS} activeProps={{ className: "text-text!" }}>
    {({ isActive }: { isActive: boolean }) => <>
      <span className={cn("absolute left-[-14px] top-1/2 h-5 w-[3px] -translate-y-1/2 rounded-r-full bg-accent transition-opacity", isActive ? "opacity-100" : "opacity-0")} />
      {isActive && <span className="absolute inset-0 rounded-xl bg-text/9" />}
      <span className="relative z-10 shrink-0">
        {to === "/profile" ? (
          <AvatarNavIcon active={isActive} className="h-[22px] w-[22px]" fallback={<Icon className="h-[19px] w-[19px]" strokeWidth={2} />} />
        ) : (
          <Icon className="h-[19px] w-[19px]" strokeWidth={2} />
        )}
        {badgeCount > 0 && <NavBadge count={badgeCount} />}
      </span>
      <RailTooltip label={label} />
    </>}
  </Link>;
}

/**
 * The count of installed sources with an update waiting, as a small red circle riding the corner
 * of the sidebar icon - the same shape and rule as the Android app's bottom-nav badge: a bare
 * number, or "9+" once double digits would no longer fit a circle this small.
 */
function NavBadge({ count }: { count: number }) {
  return (
    <span className="absolute -right-1.5 -top-1.5 flex h-[15px] min-w-[15px] items-center justify-center rounded-full bg-rose-500 px-[3px] text-[9px] font-bold leading-none text-white">
      {count > 9 ? "9+" : count}
    </span>
  );
}

/** Right-click on the sidebar: every entry with a check, to show or hide it. */
function NavMenu({ at, onClose }: { at: { x: number; y: number }; onClose: () => void }) {
  const { t } = useTranslation();
  const popoverTheme = usePopoverTheme();
  const hiddenNav = useUiStore((s) => s.hiddenNav);
  const setNavHidden = useUiStore((s) => s.setNavHidden);
  const root = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const onPointerDown = (event: PointerEvent) => {
      if (!root.current?.contains(event.target as Node)) onClose();
    };
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") onClose();
    };
    document.addEventListener("pointerdown", onPointerDown);
    document.addEventListener("keydown", onKeyDown);
    window.addEventListener("blur", onClose);
    return () => {
      document.removeEventListener("pointerdown", onPointerDown);
      document.removeEventListener("keydown", onKeyDown);
      window.removeEventListener("blur", onClose);
    };
  }, [onClose]);

  const items = [...navigation, ...bottomNavigation];
  // Kept inside the window: opened low on the screen it would otherwise hang off the bottom.
  const height = items.length * 36 + 44;
  const top = Math.min(at.y, window.innerHeight - height - 8);
  const left = Math.min(at.x, window.innerWidth - 232);

  return createPortal(
    <motion.div
      ref={root}
      initial={{ opacity: 0, scale: 0.97 }}
      animate={{ opacity: 1, scale: 1 }}
      exit={{ opacity: 0, scale: 0.97 }}
      transition={{ duration: 0.12 }}
      style={{ ...popoverTheme, top, left, transformOrigin: "top left" }}
      className="fixed z-50 w-56 overflow-hidden rounded-xl border border-border bg-app-popover py-1 shadow-2xl"
    >
      <p className="px-3.5 pb-1 pt-2 text-[11px] font-bold uppercase tracking-wide text-muted">{t("nav.customize")}</p>
      {items.map((item) => {
        const shown = !hiddenNav.includes(item.to);
        const locked = item.to === ALWAYS_SHOWN;
        return (
          <button
            key={item.to}
            disabled={locked}
            onClick={() => setNavHidden(item.to, shown)}
            className="flex w-full items-center gap-2.5 px-3.5 py-2 text-left text-sm text-text transition-colors hover:bg-text/6 disabled:opacity-50 disabled:hover:bg-transparent"
          >
            <item.icon className="h-4 w-4 text-muted" strokeWidth={2} />
            <span className="flex-1 truncate">{t(item.labelKey)}</span>
            {shown && <Check className="h-4 w-4 text-accent-text" strokeWidth={2.5} />}
          </button>
        );
      })}
    </motion.div>,
    document.body,
  );
}
