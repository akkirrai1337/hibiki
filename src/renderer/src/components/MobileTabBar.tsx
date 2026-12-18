import { useRef } from "react";
import { useNavigate, useRouterState } from "@tanstack/react-router";
import { useTranslation } from "react-i18next";
import { mobileSearchMemory } from "@/lib/mobile";
import { MOBILE_TABS, tabFor, useMobileTabs, type MobileTabPath } from "@/lib/mobileTabs";
import { useSourceUpdateCount } from "@/lib/sourceUpdates";
import { cn } from "@/lib/cn";
import { useUiStore } from "@/stores/uiStore";
import { AvatarNavIcon } from "@/components/AvatarNavIcon";

// The phone's whole navigation: up to five places, picked and ordered in Settings > Appearance (see
// lib/mobileTabs.ts). A screen without a tab of its own lights the one it is reached from: history and
// downloads the library, settings and sources the profile. Search opens with what was last searched.
/** Floating bar at the bottom of every screen except the player and a title page (it pins its watch button there). */
export function MobileTabBar({ hidden = false }: { hidden?: boolean }) {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const pathname = useRouterState({ select: (s) => (s.resolvedLocation ?? s.location).pathname });
  const sourceUpdateCount = useSourceUpdateCount();
  // A title page belongs to whichever tab it was opened from, so that tab stays lit under it.
  const tabs = useMobileTabs();
  const iconsOnly = useUiStore((s) => s.mobileTabIconsOnly);
  const iconSize = iconsOnly ? "h-6 w-6" : "h-[21px] w-[21px]";
  const lastTab = useRef<MobileTabPath>("/");
  const owner = tabFor(pathname, tabs);
  if (owner) lastTab.current = owner;
  const active = owner ?? tabFor(lastTab.current, tabs);
  // Source updates are told on the sources' own tab, else on the one they are behind.
  const updatesTab = tabFor("/sources", tabs);

  return (
    <nav
      inert={hidden}
      aria-hidden={hidden || undefined}
      className={cn("mobile-tabbar fixed inset-x-3 z-40 flex h-14 items-stretch rounded-[1.75rem] border border-border bg-app-popover shadow-[0_8px_28px_rgba(0,0,0,0.45)]", hidden && "invisible")}
      style={{ bottom: "calc(0.625rem + var(--safe-bottom))" }}
    >
      {tabs.map((to) => {
        const tab = { to, ...MOBILE_TABS[to] };
        const isActive = to === active;
        return (
          <button
            key={tab.to}
            type="button"
            aria-label={iconsOnly ? t(tab.labelKey) : undefined}
            aria-current={isActive ? "page" : undefined}
            onClick={() => {
              if (pathname === tab.to) {
                // Already there: back to the top, the way a tab bar does it.
                document.querySelector<HTMLElement>(`[data-page-scroll="${tab.to}"]`)?.scrollTo({ top: 0, behavior: "smooth" });
                return;
              }
              if (tab.to === "/search") void navigate({ to: "/search", search: { q: mobileSearchMemory.query } });
              else void navigate({ to: tab.to });
            }}
            className={cn("flex min-w-0 flex-1 flex-col items-center justify-center gap-0.5 text-[10.5px] font-medium transition-colors", isActive ? "text-accent-text" : "text-muted active:text-text")}
          >
            <span className="relative">
              {tab.to === "/profile" ? (
                <AvatarNavIcon
                  active={isActive}
                  className={iconSize}
                  fallback={<tab.icon className={iconSize} strokeWidth={isActive ? 2.3 : 1.9} />}
                />
              ) : (
                <tab.icon className={iconSize} strokeWidth={isActive ? 2.3 : 1.9} />
              )}
              {to === updatesTab && sourceUpdateCount > 0 && (
                <span className="absolute -right-2 -top-1 flex h-4 min-w-4 items-center justify-center rounded-full bg-rose-500 px-1 text-[10px] font-bold leading-none text-white">{sourceUpdateCount > 9 ? "9+" : sourceUpdateCount}</span>
              )}
            </span>
            {!iconsOnly && <span className="max-w-full truncate px-0.5 leading-tight">{t(tab.labelKey)}</span>}
          </button>
        );
      })}
    </nav>
  );
}
