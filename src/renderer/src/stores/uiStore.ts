import { create } from "zustand";
import { createJSONStorage, persist } from "zustand/middleware";
import { normalizeZoom } from "@/lib/zoom";
import { clearSectionTitle } from "@/lib/sectionTitleMemory";
import type { TrackerId } from "@shared/types";

export const useUiStorageStatus = create<{ pending: boolean }>(() => ({ pending: false }));
let pendingWrite: { key: string; value: string } | undefined;

function writeUiSettings(key: string, value: string): void {
  try {
    localStorage.setItem(key, value);
    pendingWrite = undefined;
  } catch {
    pendingWrite = { key, value };
  }
  useUiStorageStatus.setState({ pending: pendingWrite !== undefined });
}

export function retryUiSettingsSave(): void {
  if (pendingWrite) writeUiSettings(pendingWrite.key, pendingWrite.value);
}

// Poster grids (Home, Catalog, Library, Trackers): the row holds 4-8 cards on desktop. The
// setting counts the other way - it is a "poster size" level, so dragging it right must make the
// cards bigger, not smaller - hence the mirror mapping below. Six columns (the tracker list's own
// old size) is the default.
export const POSTER_SIZE_MIN = 4;
export const POSTER_SIZE_MAX = 8;
export const POSTER_SIZE_DEFAULT = 6;
export function clampPosterSize(size: number): number {
  if (!Number.isFinite(size)) return POSTER_SIZE_DEFAULT;
  return Math.round(Math.min(POSTER_SIZE_MAX, Math.max(POSTER_SIZE_MIN, size)));
}
/** The columns a poster-size level gives: 4 -> 8 columns ... 8 -> 4 columns. */
export function posterColumnsForSize(size: number): number {
  return POSTER_SIZE_MIN + POSTER_SIZE_MAX - clampPosterSize(size);
}

// Horizontal inset of page content on desktop, in px. Settings > Desktop can change it; every
// page-level padding reads it through --page-pad-x (globals.css holds the default before the
// stored value is applied).
export const PAGE_PADDING_MIN = 16;
export const PAGE_PADDING_MAX = 64;
export const PAGE_PADDING_DEFAULT = 32;
export function clampPagePadding(padding: number): number {
  if (!Number.isFinite(padding)) return PAGE_PADDING_DEFAULT;
  return Math.min(PAGE_PADDING_MAX, Math.max(PAGE_PADDING_MIN, Math.round(padding)));
}

/** How the desktop page scrollbar is drawn. "thin" is the app's own slim bar. */
export type ScrollbarMode = "hidden" | "thin" | "system";

interface UiState {
  theme: "light" | "dark";
  activeSourceId: string | null;
  sidebarWidth: number;
  // Desktop: the icon rail hidden entirely (Ctrl+B, or the title bar's own toggle), to give the
  // page the full window width. Persisted like the rest of this store.
  sidebarHidden: boolean;
  // Sidebar entries the user hid from its context menu, by route. Settings can never be in here: it is
  // the way back to everything else.
  hiddenNav: string[];
  // The phone's bottom bar, by route and in order; null is the default one. Read through lib/mobileTabs.ts.
  mobileTabs: string[] | null;
  // The service the trackers page was last left on.
  trackersTab: TrackerId | null;
  // That bar without the names under its icons.
  mobileTabIconsOnly: boolean;
  // The episode list on a title page: newest first instead of oldest first.
  episodesNewestFirst: boolean;
  // How the episodes are drawn: big tiles or a list of wide rows.
  episodesView: "tiles" | "list";
  // Defaults to on, so a fresh install shows what you're watching in Discord without having to
  // find the switch first - Settings is where you turn it *off*. Only affects new installs: an
  // existing one keeps whatever its persisted "hibiki-ui" value already says.
  discordRpcEnabled: boolean;
  // Keep a title from an NSFW-marked source out of Rich Presence by default. This is source-level
  // deliberately: a source may not expose reliable adult metadata for every individual title.
  discordIgnoreNsfwSources: boolean;
  // False only until the first-launch onboarding flow (see Onboarding.tsx) is finished once -
  // persisted so it never shows again after that, same as the rest of this store.
  onboardingCompleted: boolean;
  // The streak count the profile page's badge has already played its pop/burst animation for -
  // independent of the watch player's own toast (that one only ever needs a same-session ref,
  // since it only reacts to a change happening while it's already open). This one is separate and
  // persisted because the profile page is the "home" of this stat: arriving there sometime after
  // an increment that happened elsewhere (in the player) should still get to show the animation
  // once, not silently show the new number as if nothing happened. -1 is a sentinel for "never
  // recorded yet" (distinct from a real streak, which is always >= 0) - without it, a pre-existing
  // streak from before this field existed would read as one giant uncelebrated jump the first time
  // the updated app opens the profile page, and celebrate progress that isn't actually new.
  profileCelebratedStreak: number;
  // A user-picked accent color (hex, e.g. "#ec4899"), applied on top of --color-accent - see
  // applyAccentColor in lib/theme.ts. null means "use the app's default pink" rather than storing
  // that pink literally, so a future default change isn't silently masked by everyone's persisted
  // "custom" value happening to match today's default.
  accentColor: string | null;
  // A picked preset id from lib/theme.ts's BACKGROUND_THEME_PRESETS, `"custom"` for the
  // user-picked pair below, or null for no decorative gradient - see applyBackgroundTheme. Picking
  // one also makes the Sidebar/TitleBar (and each page's own background) translucent + blurred, so
  // the gradient actually shows through the chrome instead of being hidden behind it.
  backgroundTheme: string | null;
  // The two stops of the "custom" background gradient (see backgroundTheme above) - null until the
  // custom swatch is ever actually opened, same reasoning as accentColor's own null default: no
  // literal color pair is baked in as secretly meaning "hasn't been set yet".
  customBackgroundGradient: { from: string; to: string } | null;
  // Whether the catalog page fetches its next page itself once the "load more" sentinel scrolls
  // into view (see catalog.tsx), instead of waiting for an explicit button click. Defaults to on -
  // Settings just gives a way back to the manual button for anyone who'd rather not have pages
  // load automatically as they scroll.
  catalogAutoLoad: boolean;
  // Window zoom as a plain factor (1 = 100%), stepped with Ctrl +/- and reset with Ctrl+0 - see
  // lib/zoom.ts. Stored as the factor rather than Chromium's logarithmic zoom *level* because it
  // is the number a person would recognise, and because the ladder in lib/zoom.ts is defined in
  // those terms.
  zoomFactor: number;
  // The desktop quality-of-life switches, on by default except centeredLayout: on a 2K monitor its
  // 1400px column read as a cropped page. See Settings > Desktop.
  scrollbarMode: ScrollbarMode;
  pagePadding: number;
  desktopShortcuts: boolean;
  centeredLayout: boolean;
  trackerSearchSort: boolean;
  dubListSearch: boolean;
  // Poster size level in the poster grids (see POSTER_SIZE_MIN above).
  posterSize: number;
  setPosterSize: (size: number) => void;
  setScrollbarMode: (mode: ScrollbarMode) => void;
  setPagePadding: (padding: number) => void;
  setDesktopShortcuts: (enabled: boolean) => void;
  setCenteredLayout: (enabled: boolean) => void;
  setTrackerSearchSort: (enabled: boolean) => void;
  setDubListSearch: (enabled: boolean) => void;
  // Off by default: downloading a hundred-plus megabytes and restarting the app is not something
  // to start doing to someone who never asked for it. Settings is where you turn it *on*.
  autoUpdate: boolean;
  // Which of a source's own catalog sort orders (see SearchFilterCatalog.sortOptions) fills the home
  // page's hero and "popular" row, keyed by source id. Missing = "Auto" (see pickRelevanceSort) -
  // a source's sort ids aren't a fixed vocabulary the host can rely on, so this is the way to pick
  // something more specific than that per source.
  homeSortBySource: Record<string, string>;
  /** Whether the home page is built from what was watched and kept in the library (the hero, the
   * "for you" rows, the genre row) rather than the source's general picks only. */
  homePersonalized: boolean;
  setHomePersonalized: (value: boolean) => void;
  setTheme: (theme: "light" | "dark") => void;
  setActiveSourceId: (id: string | null) => void;
  setSidebarWidth: (width: number) => void;
  toggleSidebar: () => void;
  setNavHidden: (to: string, hidden: boolean) => void;
  setMobileTabs: (tabs: string[] | null) => void;
  setMobileTabIconsOnly: (iconsOnly: boolean) => void;
  setTrackersTab: (tracker: TrackerId) => void;
  setEpisodesNewestFirst: (newestFirst: boolean) => void;
  setEpisodesView: (view: "tiles" | "list") => void;
  setDiscordRpcEnabled: (enabled: boolean) => void;
  setDiscordIgnoreNsfwSources: (enabled: boolean) => void;
  setOnboardingCompleted: (completed: boolean) => void;
  setProfileCelebratedStreak: (streak: number) => void;
  setAccentColor: (color: string | null) => void;
  setBackgroundTheme: (id: string | null) => void;
  setCustomBackgroundGradient: (gradient: { from: string; to: string }) => void;
  setCatalogAutoLoad: (enabled: boolean) => void;
  setZoomFactor: (factor: number) => void;
  setAutoUpdate: (enabled: boolean) => void;
  setHomeSort: (sourceId: string, sortId: string | null) => void;
}

/** Version 3 turned centeredLayout off by default. It had been on, and so saved as on, for everyone. */
export function migrateUiState(persisted: unknown, version: number): UiState {
  const state = persisted as UiState;
  return version < 3 ? { ...state, centeredLayout: false } : state;
}

export const useUiStore = create<UiState>()(
  persist(
    (set) => ({
      theme: "dark",
      activeSourceId: null,
      sidebarWidth: 236,
      sidebarHidden: false,
      hiddenNav: [],
      mobileTabs: null,
      trackersTab: null,
      mobileTabIconsOnly: false,
      episodesNewestFirst: false,
      // A fresh install only - zustand's persist middleware only ever falls back to this default
      // for a key that was never actually written to localStorage, so anyone with an existing
      // profile keeps whichever view they already have (even one that only ever got there by way
      // of the old default) rather than being silently switched over.
      episodesView: "list",
      discordRpcEnabled: true,
      discordIgnoreNsfwSources: true,
      onboardingCompleted: false,
      profileCelebratedStreak: -1,
      accentColor: null,
      backgroundTheme: null,
      customBackgroundGradient: null,
      catalogAutoLoad: true,
      zoomFactor: 1,
      scrollbarMode: "thin",
      pagePadding: PAGE_PADDING_DEFAULT,
      desktopShortcuts: true,
      centeredLayout: false,
      trackerSearchSort: true,
      dubListSearch: true,
      posterSize: POSTER_SIZE_DEFAULT,
      autoUpdate: false,
      homeSortBySource: {},
      homePersonalized: true,
      setHomePersonalized: (homePersonalized) => set({ homePersonalized }),
      setTheme: (theme) => set({ theme }),
      setActiveSourceId: (activeSourceId) =>
        set((state) => {
          if (state.activeSourceId === activeSourceId) return state;
          // A remembered "last title opened from Home/Catalog" (see sectionTitleMemory.ts) belongs
          // to whichever source's Home/Catalog it was actually opened from - switching sources
          // makes it stale, and the sidebar's own toggle-back behavior would otherwise send you
          // straight into a title that isn't even from the source you're now browsing.
          clearSectionTitle("home");
          clearSectionTitle("catalog");
          return { activeSourceId };
        }),
      setSidebarWidth: (sidebarWidth) => set({ sidebarWidth }),
      toggleSidebar: () => set((state) => ({ sidebarHidden: !state.sidebarHidden })),
      setMobileTabs: (mobileTabs) => set({ mobileTabs }),
      setTrackersTab: (trackersTab) => set({ trackersTab }),
      setMobileTabIconsOnly: (mobileTabIconsOnly) => set({ mobileTabIconsOnly }),
      setEpisodesNewestFirst: (episodesNewestFirst) => set({ episodesNewestFirst }),
      setEpisodesView: (episodesView) => set({ episodesView }),
      setNavHidden: (to, hidden) =>
        set((state) => ({ hiddenNav: hidden ? [...new Set([...state.hiddenNav, to])] : state.hiddenNav.filter((item) => item !== to) })),
      setDiscordRpcEnabled: (discordRpcEnabled) => set({ discordRpcEnabled }),
      setDiscordIgnoreNsfwSources: (discordIgnoreNsfwSources) => set({ discordIgnoreNsfwSources }),
      setOnboardingCompleted: (onboardingCompleted) => set({ onboardingCompleted }),
      setProfileCelebratedStreak: (profileCelebratedStreak) => set({ profileCelebratedStreak }),
      setAccentColor: (accentColor) => set({ accentColor }),
      setBackgroundTheme: (backgroundTheme) => set({ backgroundTheme }),
      setCustomBackgroundGradient: (customBackgroundGradient) => set({ customBackgroundGradient }),
      setCatalogAutoLoad: (catalogAutoLoad) => set({ catalogAutoLoad }),
      setZoomFactor: (zoomFactor) => set({ zoomFactor: normalizeZoom(zoomFactor) }),
      setScrollbarMode: (scrollbarMode) => set({ scrollbarMode }),
      setPagePadding: (pagePadding) => set({ pagePadding: clampPagePadding(pagePadding) }),
      setDesktopShortcuts: (desktopShortcuts) => set({ desktopShortcuts }),
      setCenteredLayout: (centeredLayout) => set({ centeredLayout }),
      setTrackerSearchSort: (trackerSearchSort) => set({ trackerSearchSort }),
      setDubListSearch: (dubListSearch) => set({ dubListSearch }),
      setPosterSize: (posterSize) => set({ posterSize: clampPosterSize(posterSize) }),
      setAutoUpdate: (autoUpdate) => set({ autoUpdate }),
      setHomeSort: (sourceId, sortId) =>
        set((state) => {
          const homeSortBySource = { ...state.homeSortBySource };
          if (sortId) homeSortBySource[sourceId] = sortId;
          else delete homeSortBySource[sourceId];
          return { homeSortBySource };
        }),
    }),
    {
      name: "hibiki-ui",
      version: 3,
      migrate: migrateUiState,
      storage: createJSONStorage(() => ({
        getItem: (key) => localStorage.getItem(key),
        setItem: writeUiSettings,
        removeItem: (key) => localStorage.removeItem(key),
      })),
      // Version 2 removed the aggregator browsing preference, and the aggregator metadata settings went
      // with the feature itself. Persisted profiles may retain those keys safely; nothing reads them.
    },
  ),
);
