import { useEffect, useMemo, useRef, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { useTranslation } from "react-i18next";
import { useRouter } from "@tanstack/react-router";
import { ChevronLeft, ChevronRight, RotateCw, Minus, Square, Copy, X, Search, PanelLeft } from "lucide-react";
import { hibiki } from "@/lib/hibiki";
import { useUiStore } from "@/stores/uiStore";
import { useSpotlightStore } from "@/stores/spotlightStore";
import { UpdateButton } from "@/components/UpdateButton";
import { DownloadsButton } from "@/components/DownloadsIndicator";
import { NotificationsButton } from "@/components/NotificationsButton";
import { LIFETIME_ACTIVITY_DAYS, buildActivitySeries, computeStreaks, StreakBadge } from "@/components/StreakBadge";
import { cn } from "@/lib/cn";
import appIcon from "@/assets/app-icon-small.svg";

// Windows/Linux: the native title bar is hidden entirely (see main/index.ts's titleBarStyle:
// "hidden") and this draws everything, minimize/maximize/close included (see WindowControls below)
// - not Electron's titleBarOverlay (Window Controls Overlay), which technically also works but
// always paints a solid, opaque rectangle behind the OS-drawn buttons that a gradient "background
// theme" (see lib/theme.ts) couldn't follow. Plain page content follows app theming exactly like
// everything else. macOS has no system title bar either, but keeps its own traffic lights: real
// ones, floated over the left end of this bar (see MAC_TRAFFIC_LIGHTS in main/index.ts), so the bar
// leaves them room and WindowControls, which would be a second set, only renders on other platforms.
// The system also moves the window when this bar is dragged and zooms it on a double-click.

/** Room for the macOS traffic lights at the bar's left end: they end about 66px in (see main/index.ts). */
const MAC_LIGHTS_INSET = "pl-[78px]";

/** Whether the window is in the system's full screen - macOS hides its traffic lights there. */
function useFullScreen(): boolean {
  const [fullScreen, setFullScreen] = useState(false);
  useEffect(() => {
    hibiki.window.isFullScreen().then(setFullScreen);
    return hibiki.window.onFullScreenChanged(setFullScreen);
  }, []);
  return fullScreen;
}

export function TitleBar() {
  const router = useRouter();
  const [canGoBack, setCanGoBack] = useState(router.history.canGoBack());

  // The router's history can say whether there is somewhere to go back to, but not forward - the
  // browser deliberately hides that. Its own entry index is enough to work it out: a push discards
  // everything ahead of it (so the newest index is the furthest one), going back leaves the furthest
  // index where it was, and there is something ahead whenever the current entry is short of it.
  const [canGoForward, setCanGoForward] = useState(false);
  const furthestIndex = useRef(router.history.location.state.__TSR_index ?? 0);
  useEffect(() => router.history.subscribe(({ location, action }) => {
    const index = location.state.__TSR_index ?? 0;
    furthestIndex.current = action.type === "PUSH" ? index : Math.max(furthestIndex.current, index);
    setCanGoBack(router.history.canGoBack());
    setCanGoForward(index < furthestIndex.current);
  }), [router]);

  // There's nothing yet to search, and nowhere else to jump "home" to, while onboarding still owns
  // the whole screen (see __root.tsx) - both would just be dead chrome floating over it.
  const onboardingCompleted = useUiStore((s) => s.onboardingCompleted);

  // Quick search over whatever is on screen (see SearchSpotlight): Ctrl/Cmd+K anywhere, or "/" when the
  // cursor is not already in a field. The button next to it is the way to the Search page itself.
  useEffect(() => {
    if (!onboardingCompleted) return;
    const onKeyDown = (event: KeyboardEvent) => {
      const target = event.target as HTMLElement | null;
      const typing = !!target && (target.tagName === "INPUT" || target.tagName === "TEXTAREA" || target.tagName === "SELECT" || target.isContentEditable);
      // By the physical key (`code`), not the character (`key`): on a Russian or Ukrainian layout the K key
      // types "л" / "л" and the slash key types ".", so matching characters worked on English only.
      const plain = !event.ctrlKey && !event.metaKey && !event.altKey && !event.shiftKey;
      const shortcut = ((event.ctrlKey || event.metaKey) && !event.altKey && event.code === "KeyK") || (event.code === "Slash" && plain && !typing);
      if (!shortcut) return;
      event.preventDefault();
      useSpotlightStore.getState().toggle();
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [onboardingCompleted]);

  // `-webkit-app-region: drag` correctly detects the drag region even while maximized, but Windows
  // never actually engages the "unmaximize and follow the cursor" behavior a real titlebar gives
  // for free - nothing happens at all. Unmaximizing ourselves first (synchronously, before
  // Chromium's own drag-intent handling for this same mousedown can decide "maximized, nothing to
  // do") fixes that specific case; a genuinely empty click on the bar itself is the only thing that
  // should trigger it, not a click that landed on the search box or a button (those already work
  // fine and shouldn't unmaximize as a side effect).
  // On macOS the system moves and zooms the window from this bar's drag region itself, and the
  // traffic lights sit over its left end.
  const mac = hibiki.platform === "darwin";
  const fullScreen = useFullScreen();
  const onBarMouseDown = (e: React.MouseEvent) => {
    if (!mac && e.target === e.currentTarget) hibiki.window.unmaximizeForDrag(e.screenX);
  };
  // A real OS title bar toggles maximize/restore on a double-click anywhere on the bar itself -
  // free with a native frame, but a fully custom one (see the comment up top for why this isn't
  // titleBarOverlay) gets none of that automatically, so it's wired up by hand here (macOS does it
  // itself). Same `e.target === e.currentTarget` guard as the drag handler above, so double-clicking
  // the search box or a nav button doesn't also toggle the window.
  const onBarDoubleClick = (e: React.MouseEvent) => {
    if (!mac && e.target === e.currentTarget) hibiki.window.toggleMaximize();
  };

  return (
    <div className={cn("app-drag relative flex h-10 shrink-0 items-center bg-app-surface", mac && !fullScreen ? MAC_LIGHTS_INSET : "pl-3")} onMouseDown={onBarMouseDown} onDoubleClick={onBarDoubleClick}>
      <div className="flex shrink-0 items-center gap-1">
        <img src={appIcon} alt="" className="mr-1.5 h-6 w-6 rounded-[7px]" />
        <SidebarToggle />
        <button
          onClick={() => router.history.back()}
          disabled={!canGoBack}
          aria-label="Back"
          className={cn("app-no-drag flex h-6 w-6 items-center justify-center rounded-full transition-colors", canGoBack ? "text-muted hover:bg-text/10 hover:text-text" : "cursor-default text-muted/50")}
        >
          <ChevronLeft className="h-4 w-4" strokeWidth={2.5} />
        </button>
        <button
          onClick={() => router.history.forward()}
          disabled={!canGoForward}
          aria-label="Forward"
          className={cn("app-no-drag flex h-6 w-6 items-center justify-center rounded-full transition-colors", canGoForward ? "text-muted hover:bg-text/10 hover:text-text" : "cursor-default text-muted/50")}
        >
          <ChevronRight className="h-4 w-4" strokeWidth={2.5} />
        </button>
        <button
          onClick={() => window.location.reload()}
          aria-label="Reload"
          title="Reload (Ctrl+R)"
          className="app-no-drag flex h-6 w-6 items-center justify-center rounded-full text-muted transition-colors hover:bg-text/10 hover:text-text"
        >
          <RotateCw className="h-[15px] w-[15px]" strokeWidth={2.25} />
        </button>
      </div>

      {/* One right-aligned cluster, not two independently right-aligned items. Flexbox splits the
          free space *equally* between every auto margin in the row, so giving both this and
          WindowControls their own `ml-auto` parked the update pill halfway across the bar, on top
          of the centred search box. UpdateButton renders nothing at all unless there is actually
          a newer release, in which case this collapses to just the window controls. */}
      {onboardingCompleted && <TitleBarSearch />}

      <div className="ml-auto flex h-full shrink-0 items-center">
        {onboardingCompleted && <TitleBarStreak />}
        <DownloadsButton variant="titlebar" className="mr-2" />
        {onboardingCompleted && <NotificationsButton variant="titlebar" className="mr-2" />}
        <UpdateButton />
        <WindowControls />
      </div>
    </div>
  );
}

/**
 * Shows/hides the icon rail (same action as Ctrl+B). Kept in the title bar so the rail can still be
 * brought back with the mouse after it is hidden - the shortcut alone would be the only way out.
 */
function SidebarToggle() {
  const { t } = useTranslation();
  const shortcuts = useUiStore((s) => s.desktopShortcuts);
  const hidden = useUiStore((s) => s.sidebarHidden);
  const toggle = useUiStore((s) => s.toggleSidebar);
  return (
    <button
      onClick={toggle}
      aria-label={t("nav.toggleSidebar")}
      aria-pressed={!hidden}
      title={shortcuts ? `${t("nav.toggleSidebar")} (Ctrl+B)` : t("nav.toggleSidebar")}
      className={cn("app-no-drag flex h-6 w-6 items-center justify-center rounded-full transition-colors", hidden ? "text-muted/50 hover:bg-text/10 hover:text-text" : "text-muted hover:bg-text/10 hover:text-text")}
    >
      <PanelLeft className="h-4 w-4" strokeWidth={2.25} />
    </button>
  );
}

/**
 * The search box in the middle of the bar, the one way to quick search (SearchSpotlight) besides
 * Ctrl+K (the rail no longer has a search icon). Centred on the whole window, not on the free space between the
 * bar's two ends, so it stays put whatever the right end is showing.
 */
function TitleBarSearch() {
  const { t } = useTranslation();
  return (
    <button
      onClick={() => useSpotlightStore.getState().toggle()}
      className="app-no-drag absolute left-1/2 top-1/2 flex h-7 w-[min(360px,36vw)] -translate-x-1/2 -translate-y-1/2 items-center gap-2 rounded-lg border border-border bg-text/5 px-3 text-xs text-muted transition-colors hover:border-text/20 hover:bg-text/8 hover:text-text"
    >
      <Search className="h-3.5 w-3.5 shrink-0" strokeWidth={2.25} />
      <span className="truncate">{t("catalog.searchPlaceholder")}</span>
      <kbd className="ml-auto shrink-0 rounded-sm bg-text/8 px-1.5 py-0.5 font-sans text-[10px] font-semibold text-muted">{hibiki.platform === "darwin" ? "⌘K" : "Ctrl K"}</kbd>
    </button>
  );
}

/** The watch streak, as the profile shows it (StreakBadge), from the same query. Nothing before a first streak day. */
function TitleBarStreak() {
  const activity = useQuery({ queryKey: ["dailyActivity", LIFETIME_ACTIVITY_DAYS], queryFn: () => hibiki.progress.listDailyActivity(LIFETIME_ACTIVITY_DAYS) });
  const streak = useMemo(() => computeStreaks(buildActivitySeries(activity.data ?? [], LIFETIME_ACTIVITY_DAYS)), [activity.data]);
  if (streak.current <= 0) return null;
  return (
    <div className="app-no-drag mr-2 origin-right scale-[.85]">
      <StreakBadge current={streak.current} best={streak.best} atRisk={streak.atRisk} />
    </div>
  );
}

// Custom minimize/maximize/close - see the comment at the top of this file for why these exist
// instead of Electron's own titleBarOverlay buttons. `ml-auto` (not relying on `justify-between`
// on the parent) so this sits flush against the right edge regardless of whether the search box
// next to it is hidden (it's absolutely positioned and centers on the whole window either way, so
// it never actually pushes this over via normal flex layout). UpdateButton carries an `ml-auto`
// too: whichever of the two renders first absorbs the free space, so they stay adjacent at the
// right whether or not there's an update to show.
function WindowControls() {
  const [maximized, setMaximized] = useState(false);
  useEffect(() => {
    hibiki.window.isMaximized().then(setMaximized);
    return hibiki.window.onMaximizedChanged(setMaximized);
  }, []);

  // Only Windows/Linux - macOS has its own traffic lights floated over the bar's left end (see
  // MAC_TRAFFIC_LIGHTS in main/index.ts), which would collide with a second set drawn here.
  if (hibiki.platform === "darwin") return null;

  return (
    <div className="app-no-drag ml-auto flex h-full shrink-0 items-stretch">
      <button
        onClick={() => hibiki.window.minimize()}
        aria-label="Minimize"
        className="flex w-11 items-center justify-center text-muted transition-colors hover:bg-text/8 hover:text-text"
      >
        <Minus className="h-4 w-4" strokeWidth={2} />
      </button>
      <button
        onClick={() => hibiki.window.toggleMaximize()}
        aria-label={maximized ? "Restore" : "Maximize"}
        className="flex w-11 items-center justify-center text-muted transition-colors hover:bg-text/8 hover:text-text"
      >
        {maximized ? <Copy className="h-[13px] w-[13px] -scale-x-100" strokeWidth={2} /> : <Square className="h-[13px] w-[13px]" strokeWidth={2} />}
      </button>
      <button
        onClick={() => hibiki.window.close()}
        aria-label="Close"
        className="flex w-11 items-center justify-center text-muted transition-colors hover:bg-rose-500 hover:text-white"
      >
        <X className="h-[18px] w-[18px]" strokeWidth={2} />
      </button>
    </div>
  );
}
