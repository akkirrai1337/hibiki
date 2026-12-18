import { useMemo } from "react";
import { Bookmark, Clock, Download, Home, LayoutGrid, ListChecks, Radio, Search, Settings, User, type LucideIcon } from "lucide-react";
import { useUiStore } from "@/stores/uiStore";

export type MobileTabPath = "/" | "/catalog" | "/search" | "/library" | "/profile" | "/sources" | "/history" | "/downloads" | "/trackers" | "/settings";

/** Everything the phone's bottom bar can hold, in the order it is offered. */
export const MOBILE_TABS: Record<MobileTabPath, { labelKey: string; icon: LucideIcon }> = {
  "/": { labelKey: "nav.home", icon: Home },
  "/catalog": { labelKey: "nav.catalog", icon: LayoutGrid },
  "/search": { labelKey: "nav.search", icon: Search },
  "/library": { labelKey: "library.title", icon: Bookmark },
  "/profile": { labelKey: "nav.profile", icon: User },
  "/sources": { labelKey: "nav.sources", icon: Radio },
  "/history": { labelKey: "library.segments.history", icon: Clock },
  "/downloads": { labelKey: "library.segments.downloads", icon: Download },
  "/trackers": { labelKey: "library.segments.trackers", icon: ListChecks },
  "/settings": { labelKey: "nav.settings", icon: Settings },
};

export const DEFAULT_MOBILE_TABS: readonly MobileTabPath[] = ["/", "/catalog", "/search", "/library", "/profile"];
export const MIN_MOBILE_TABS = 3;
export const MAX_MOBILE_TABS = 5;

/** The way back to the bar's own settings: one of these always stays in it. */
const KEEPERS: readonly MobileTabPath[] = ["/profile", "/settings"];

/** Where a screen is reached from when it has no tab of its own. */
const PARENTS: Record<string, MobileTabPath> = {
  "/notifications": "/",
  "/history": "/library",
  "/downloads": "/library",
  "/trackers": "/library",
  "/": "/profile",
  "/catalog": "/profile",
  "/search": "/profile",
  "/library": "/profile",
  "/sources": "/profile",
  "/settings": "/profile",
  "/profile": "/settings",
};

/** The saved bar, or the default one when nothing usable was saved. */
export function readMobileTabs(saved: readonly string[] | null | undefined): readonly MobileTabPath[] {
  const tabs = [...new Set(saved ?? [])].filter((path): path is MobileTabPath => Object.hasOwn(MOBILE_TABS, path)).slice(0, MAX_MOBILE_TABS);
  return tabs.length >= MIN_MOBILE_TABS && tabs.some((tab) => KEEPERS.includes(tab)) ? tabs : DEFAULT_MOBILE_TABS;
}

export function canRemoveTab(tabs: readonly MobileTabPath[], tab: MobileTabPath): boolean {
  return tabs.length > MIN_MOBILE_TABS && tabs.some((other) => other !== tab && KEEPERS.includes(other));
}

/** The tab lit for a screen: its own, else the nearest it is reached from. Null for a screen of no tab (a title). */
export function tabFor(pathname: string, tabs: readonly MobileTabPath[]): MobileTabPath | null {
  let path: string | undefined = pathname;
  for (let step = 0; path && step < 4; step++) {
    if ((tabs as readonly string[]).includes(path)) return path as MobileTabPath;
    path = PARENTS[path];
  }
  return null;
}

export function useMobileTabs(): readonly MobileTabPath[] {
  const saved = useUiStore((s) => s.mobileTabs);
  return useMemo(() => readMobileTabs(saved), [saved]);
}
