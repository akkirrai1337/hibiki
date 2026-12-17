import { useRef } from "react";
import { useNavigate, useRouterState } from "@tanstack/react-router";
import { useTranslation } from "react-i18next";
import { Bookmark, Home, LayoutGrid, Radio, Search, User } from "lucide-react";
import { mobileSearchMemory } from "@/lib/mobile";
import { useSourceUpdateCount } from "@/lib/sourceUpdates";
import { cn } from "@/lib/cn";
import { AvatarNavIcon } from "@/components/AvatarNavIcon";

// The phone's whole navigation: five places, each owning the screens reached from it. History and
// downloads live under the library, settings under the profile - the desktop sidebar's other
// entries, one level down. Sources are a tab of their own, one tap from anywhere: switching where the
// anime comes from used to be profile > settings > sources. Search is a tab too - an icon in the corner
// of two screens was hard to find - and opens with what was last searched.
const tabs = [
  { to: "/", labelKey: "nav.home", icon: Home, owns: ["/", "/notifications"] },
  { to: "/catalog", labelKey: "nav.catalog", icon: LayoutGrid, owns: ["/catalog"] },
  { to: "/search", labelKey: "nav.search", icon: Search, owns: ["/search"] },
  { to: "/sources", labelKey: "nav.sources", icon: Radio, owns: ["/sources"] },
  { to: "/library", labelKey: "library.title", icon: Bookmark, owns: ["/library", "/history", "/downloads", "/trackers"] },
  { to: "/profile", labelKey: "nav.profile", icon: User, owns: ["/profile", "/settings"] },
] as const;

type TabPath = (typeof tabs)[number]["to"];

function tabFor(pathname: string): TabPath | null {
  return tabs.find((tab) => (tab.owns as readonly string[]).includes(pathname))?.to ?? null;
}

/** Floating bar at the bottom of every screen except the player and a title page (it pins its watch button there). */
export function MobileTabBar({ hidden = false }: { hidden?: boolean }) {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const pathname = useRouterState({ select: (s) => (s.resolvedLocation ?? s.location).pathname });
  const sourceUpdateCount = useSourceUpdateCount();
  // A title page belongs to whichever tab it was opened from, so that tab stays lit under it.
  const lastTab = useRef<TabPath>("/");
  const owner = tabFor(pathname);
  if (owner) lastTab.current = owner;
  const active = owner ?? lastTab.current;

  return (
    <nav
      inert={hidden}
      aria-hidden={hidden || undefined}
      className={cn("mobile-tabbar fixed inset-x-3 z-40 flex h-14 items-stretch rounded-[1.75rem] border border-border bg-app-popover shadow-[0_8px_28px_rgba(0,0,0,0.45)]", hidden && "invisible")}
      style={{ bottom: "calc(0.625rem + var(--safe-bottom))" }}
    >
      {tabs.map((tab) => {
        const isActive = tab.to === active;
        return (
          <button
            key={tab.to}
            type="button"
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
            className={cn("flex flex-1 flex-col items-center justify-center gap-0.5 text-[10.5px] font-medium transition-colors", isActive ? "text-accent-text" : "text-muted active:text-text")}
          >
            <span className="relative">
              {tab.to === "/profile" ? (
                <AvatarNavIcon
                  active={isActive}
                  className="h-[21px] w-[21px]"
                  fallback={<tab.icon className="h-[21px] w-[21px]" strokeWidth={isActive ? 2.3 : 1.9} />}
                />
              ) : (
                <tab.icon className="h-[21px] w-[21px]" strokeWidth={isActive ? 2.3 : 1.9} />
              )}
              {tab.to === "/sources" && sourceUpdateCount > 0 && (
                <span className="absolute -right-2 -top-1 flex h-4 min-w-4 items-center justify-center rounded-full bg-rose-500 px-1 text-[10px] font-bold leading-none text-white">{sourceUpdateCount > 9 ? "9+" : sourceUpdateCount}</span>
              )}
            </span>
            <span className="leading-none">{t(tab.labelKey)}</span>
          </button>
        );
      })}
    </nav>
  );
}
