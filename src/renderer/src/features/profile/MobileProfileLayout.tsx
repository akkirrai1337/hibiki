import { useEffect, useMemo, useState } from "react";
import { Link, useRouterState } from "@tanstack/react-router";
import { useTranslation } from "react-i18next";
import { ChevronRight, Film, Clock, LayoutGrid, Radar, Radio, Settings, Sparkles } from "lucide-react";
import { useAchievementsStore } from "@/stores/achievementsStore";
import { cn } from "@/lib/cn";
import { MOBILE_TABS, useMobileTabs } from "@/lib/mobileTabs";
import { useSourceUpdateCount } from "@/lib/sourceUpdates";
import { BottomSheet } from "@/components/BottomSheet";
import { AchievementGrid } from "@/components/AchievementCards";
import { type LevelProgress } from "@/lib/levelProgress";
import type { DailyActivity, LibraryEntry, XpEvent } from "@shared/types";
import { MOBILE_CORNER_BUTTON, BannerMedia, BannerActions } from "./banner";
import { LevelBar } from "./LevelBar";
import { RecentRow, XpHistoryRow, formatHours } from "./rows";
import { MobileActivityBars } from "./activity";

const MAIN_SCREENS = ["/", "/catalog", "/search", "/library"] as const;

/**
 * The phone's profile - its own layout, not the desktop page squeezed: a banner header with the
 * avatar over its edge and the level under the name; the three numbers that matter in one card;
 * the month's activity; achievements as a row of badges; and the rest (XP history, recently added,
 * settings, sources) as rows that open what they name.
 */
export function MobileProfileLayout({
  header,
  bannerFilename,
  onBannerChange,
  levelProgress,
  watchedMs,
  episodes,
  titles,
  weeklyPace,
  librarySize,
  activitySeries,
  watchStyle,
  achievements,
  xpEvents,
  onClearXpHistory,
  recent,
}: {
  header: React.ReactNode;
  bannerFilename: string | null;
  onBannerChange: (filename: string | null) => void;
  levelProgress: LevelProgress;
  watchedMs: number;
  episodes: number;
  titles: number;
  weeklyPace: number;
  librarySize: number;
  activitySeries: DailyActivity[];
  watchStyle: React.ReactNode;
  achievements: ReturnType<typeof useAchievementsStore.getState>["achievements"];
  xpEvents: XpEvent[];
  onClearXpHistory: () => void;
  recent: LibraryEntry[];
}) {
  const { t, i18n } = useTranslation();
  const [sheet, setSheet] = useState<"achievements" | "xp" | "recent" | "style" | null>(null);
  const active = useRouterState({ select: (state) => state.location.pathname === "/profile" });
  useEffect(() => { if (!active) setSheet(null); }, [active]);
  // Nothing watched yet: one card that says where the numbers will come from, not a page of zeros.
  const fresh = watchedMs === 0 && episodes === 0;
  const unlocked = achievements.filter((a) => a.unlocked).length;
  const sourceUpdateCount = useSourceUpdateCount();
  // The main screens taken out of the bottom bar: nothing else leads to them.
  const tabs = useMobileTabs();
  const unpinned = MAIN_SCREENS.filter((path) => !tabs.includes(path));
  // Earned first, then the nearest to done - the same order as the full list.
  const badges = useMemo(() => [...achievements].sort((a, b) => Number(b.unlocked) - Number(a.unlocked) || b.current / b.target - a.current / a.target), [achievements]);

  return (
    <div className="min-h-full bg-app-bg pb-4">
      <div className="relative -mt-(--safe-top)">
        {/* Dissolves into whatever is behind the page - a mask, not a fade to the plain background
            colour, which against a background theme left a hard edge right under the name row. */}
        <div
          className="relative overflow-hidden bg-linear-to-br from-accent/25 via-text/4 to-transparent"
          style={{
            // Without a banner there is nothing to show up there: only the row of corner buttons.
            height: bannerFilename ? "calc(10rem + var(--safe-top))" : "calc(3.75rem + var(--safe-top))",
            maskImage: "linear-gradient(to bottom, #000 45%, transparent)",
            WebkitMaskImage: "linear-gradient(to bottom, #000 45%, transparent)",
          }}
        >
          <BannerMedia filename={bannerFilename} />
          {/* What a new user looks for first - settings, and where the anime comes from - up in the
              corner where an app keeps them, with the banner's own edit beside. */}
          <div className="absolute right-3 flex items-center gap-2" style={{ top: "calc(0.5rem + var(--safe-top))" }}>
            <BannerActions filename={bannerFilename} onChange={onBannerChange} inline />
            <Link to="/sources" aria-label={t("nav.sources")} className={cn(MOBILE_CORNER_BUTTON, "relative")}>
              <Radio className="h-[18px] w-[18px]" strokeWidth={2} />
              {sourceUpdateCount > 0 && <span className="absolute -right-1 -top-1 flex h-4 min-w-4 items-center justify-center rounded-full bg-rose-500 px-1 text-[10px] font-bold leading-none text-white">{sourceUpdateCount > 9 ? "9+" : sourceUpdateCount}</span>}
            </Link>
            <Link to="/settings" aria-label={t("nav.settings")} className={MOBILE_CORNER_BUTTON}>
              <Settings className="h-[18px] w-[18px]" strokeWidth={2} />
            </Link>
          </div>
        </div>
        <div className={cn("relative px-4", bannerFilename ? "-mt-14" : "mt-1")}>{header}</div>
      </div>

      <div className="space-y-3 px-4 pt-4">
        <div><LevelBar levelProgress={levelProgress} /></div>

        {fresh ? (
          <section className="rounded-2xl border border-border bg-text/3 px-5 py-6 text-center">
            <p className="text-[15px] font-bold text-text">{t("profile.freshTitle")}</p>
            <p className="mx-auto mt-1 max-w-xs text-sm leading-6 text-muted">{t("profile.freshHint")}</p>
            <Link to="/catalog" className="mx-auto mt-4 flex h-10 w-fit items-center gap-2 rounded-full bg-text px-4 text-sm font-bold text-bg active:opacity-80">
              <LayoutGrid className="h-4 w-4" strokeWidth={2} />
              {t("library.openCatalog")}
            </Link>
          </section>
        ) : (
          <>
            <div className="overflow-hidden rounded-2xl border border-border bg-text/3 text-center">
              <div className="grid grid-cols-3 divide-x divide-border py-3.5">
                <MobileStat value={t("profile.hours", { hours: formatHours(watchedMs) })} label={t("profile.statWatchTime")} />
                <MobileStat value={episodes} label={t("profile.episodesCompleted")} />
                <MobileStat value={titles} label={t("profile.statCompletedTitles")} />
              </div>
              <p className="border-t border-border px-3 py-2 text-xs text-muted">
                {t("profile.statPace")}: <span className="font-semibold text-text/80">{t("common.episodesShort", { count: weeklyPace })}</span>
                {" · "}{t("profile.statLibrarySize")}: <span className="font-semibold text-text/80">{librarySize}</span>
              </p>
            </div>

            <section className="rounded-2xl border border-border bg-text/3 p-3.5">
              <MobileActivityBars series={activitySeries} locale={i18n.language} />
            </section>
          </>
        )}

        <section className="pt-2">
          <button onClick={() => setSheet("achievements")} className="mb-2.5 flex w-full items-center justify-between">
            <h2 className="text-[15px] font-bold text-text">{t("profile.achievementsTitle")}</h2>
            <span className="flex items-center gap-0.5 text-xs font-semibold text-muted">{unlocked} / {achievements.length}<ChevronRight className="h-4 w-4" strokeWidth={2.25} /></span>
          </button>
          <div className="no-scrollbar -mx-4 flex gap-3 overflow-x-auto px-4">
            {badges.map((a) => (
              <button key={a.id} onClick={() => setSheet("achievements")} className="flex w-17 shrink-0 flex-col items-center gap-1.5">
                {/* A ring filled as far as the next tier is done - the same progress the full list shows. */}
                <span className="rounded-full p-[2px]" style={{ background: `conic-gradient(rgb(var(--color-accent)) ${Math.min(1, a.current / Math.max(1, a.target)) * 360}deg, rgb(var(--color-text) / 0.08) 0deg)` }}>
                  <span className={cn("flex h-[52px] w-[52px] items-center justify-center rounded-full bg-app-bg", a.unlocked ? "text-accent-text" : "text-muted/60")}>
                    <a.icon className="h-6 w-6" strokeWidth={1.9} />
                  </span>
                </span>
                <span className={cn("line-clamp-2 text-center text-[11px] leading-tight", a.unlocked ? "text-text/85" : "text-muted/60")}>{t(a.titleKey)}</span>
              </button>
            ))}
          </div>
        </section>

        {unpinned.length > 0 && (
          <div className="overflow-hidden rounded-2xl border border-border bg-text/3">
            {unpinned.map((path) => <MobileMenuRow key={path} icon={MOBILE_TABS[path].icon} label={t(MOBILE_TABS[path].labelKey)} to={path} />)}
          </div>
        )}

        <div className="overflow-hidden rounded-2xl border border-border bg-text/3">
          {!fresh && <MobileMenuRow icon={Radar} label={t("profile.style.title")} onClick={() => setSheet("style")} />}
          <MobileMenuRow icon={Sparkles} label={t("profile.xpHistoryTitle")} detail={xpEvents.length || undefined} onClick={() => setSheet("xp")} />
          <MobileMenuRow icon={Clock} label={t("profile.recentTitle")} detail={recent.length || undefined} onClick={() => setSheet("recent")} />
        </div>
      </div>

      <BottomSheet open={active && sheet === "achievements"} onClose={() => setSheet(null)} title={t("profile.achievementsTitle")}>
        <div className="px-2"><AchievementGrid achievements={achievements} /></div>
      </BottomSheet>
      <BottomSheet
        open={active && sheet === "xp"}
        onClose={() => setSheet(null)}
        title={t("profile.xpHistoryTitle")}
        footer={xpEvents.length > 0 ? <button onClick={onClearXpHistory} className="w-full rounded-full py-2.5 text-sm font-semibold text-rose-400 active:bg-text/6">{t("profile.xpHistoryClear")}</button> : undefined}
      >
        {xpEvents.length === 0 ? <p className="px-4 py-6 text-center text-sm text-muted">{t("profile.xpHistoryEmpty")}</p> : xpEvents.map((event) => <XpHistoryRow key={event.id} event={event} locale={i18n.language} />)}
      </BottomSheet>
      <BottomSheet open={active && sheet === "style"} onClose={() => setSheet(null)} title={t("profile.style.title")}>
        {watchStyle}
      </BottomSheet>
      <BottomSheet open={active && sheet === "recent"} onClose={() => setSheet(null)} title={t("profile.recentTitle")}>
        {recent.length === 0 ? <p className="px-4 py-6 text-center text-sm text-muted">{t("profile.recentEmpty")}</p> : recent.map((entry) => <RecentRow key={`${entry.sourceId}:${entry.animeId}`} entry={entry} locale={i18n.language} />)}
      </BottomSheet>
    </div>
  );
}

function MobileStat({ value, label }: { value: string | number; label: string }) {
  return (
    <div className="min-w-0 px-2">
      <p className="truncate text-[19px] font-bold tabular-nums text-text">{value}</p>
      <p className="mt-0.5 line-clamp-2 text-[11px] leading-tight text-muted">{label}</p>
    </div>
  );
}

function MobileMenuRow({ icon: Icon, label, detail, badge, to, onClick }: { icon: typeof Film; label: string; detail?: number; badge?: number; to?: (typeof MAIN_SCREENS)[number]; onClick?: () => void }) {
  const body = (
    <>
      <Icon className="h-[19px] w-[19px] shrink-0 text-accent-text" strokeWidth={2} />
      <span className="min-w-0 flex-1 truncate text-[15px] text-text">{label}</span>
      {badge ? <span className="flex h-5 min-w-5 items-center justify-center rounded-full bg-rose-500 px-1.5 text-[11px] font-bold text-white">{badge > 9 ? "9+" : badge}</span> : null}
      {detail ? <span className="text-sm tabular-nums text-muted">{detail}</span> : null}
      <ChevronRight className="h-4 w-4 shrink-0 text-muted" strokeWidth={2.25} />
    </>
  );
  const className = "flex min-h-13 w-full items-center gap-3.5 border-t border-border px-4 text-left first:border-t-0 active:bg-text/6";
  return to ? <Link to={to} className={className}>{body}</Link> : <button type="button" onClick={onClick} className={className}>{body}</button>;
}
