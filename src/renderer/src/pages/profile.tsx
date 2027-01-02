import { useEffect, useMemo, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useTranslation } from "react-i18next";
import { AnimatePresence } from "motion/react";
import { Film, Library, Clock, CheckCircle2, Gauge, Trash2 } from "lucide-react";
import { hibiki } from "@/lib/hibiki";
import { ContinueWatchingRow } from "@/components/ContinueWatchingRow";
import { useContinueWatching } from "@/lib/continueWatching";
import { useProfileStore } from "@/stores/profileStore";
import { useUiStore } from "@/stores/uiStore";
import { useAchievementsStore } from "@/stores/achievementsStore";
import { isMobile } from "@/lib/mobile";
import { AchievementGrid } from "@/components/AchievementCards";
import { computeLevelProgress, totalXpEarned } from "@/lib/levelProgress";
import { ACTIVITY_DAYS, LIFETIME_ACTIVITY_DAYS, buildActivitySeries, computeStreaks } from "@/components/StreakBadge";
import { WatchStyleCard } from "@/components/WatchStyle";
import type { DailyActivity, LibraryEntry } from "@shared/types";
import { computeWatchStats } from "@/lib/watchStats";
import { MobileProfileLayout } from "@/features/profile/MobileProfileLayout";
import { ClearXpHistoryDialog } from "@/features/profile/ClearXpHistoryDialog";
import { ProfileHeader } from "@/features/profile/ProfileHeader";
import { AvatarPicker } from "@/features/profile/avatar";
import { NameEditor } from "@/features/profile/NameEditor";
import { StatCard, RecentRow, XpHistoryRow, formatHours } from "@/features/profile/rows";
import { ActivityBars } from "@/features/profile/activity";

const RECENT_LIMIT = 5;
const CONTINUE_LIMIT = 4;
// Just needs to be well past any realistic account age - listDailyActivity's own "days" param is
// a plain cutoff (now - days), not a page size, so this is a cheap way to ask for "everything"
// without a dedicated lifetime-totals endpoint. Matches useAchievementUnlocks's own copy of this
// constant - same query key, so react-query serves both from one shared cache entry rather than
// fetching it twice.

export function ProfilePage() {
  const { t, i18n } = useTranslation();
  const ownName = useProfileStore((s) => s.name);
  const nickname = useProfileStore((s) => s.nickname);
  const name = ownName ?? t(`profile.nicknames.${nickname}`);
  const setName = useProfileStore((s) => s.setName);
  const avatarDataUrl = useProfileStore((s) => s.avatarDataUrl);
  const setAvatarDataUrl = useProfileStore((s) => s.setAvatarDataUrl);
  const bannerFilename = useProfileStore((s) => s.bannerFilename);
  const setBannerFilename = useProfileStore((s) => s.setBannerFilename);

  const libraryQuery = useQuery({ queryKey: ["library"], queryFn: () => hibiki.library.list() });
  const activityQuery = useQuery({ queryKey: ["dailyActivity", ACTIVITY_DAYS], queryFn: () => hibiki.progress.listDailyActivity(ACTIVITY_DAYS) });
  // Separate from the 30-day one above - the level bar's "XP from watching hours" component (see
  // levelProgress.ts) needs a real lifetime total, not just what the visible activity chart
  // covers. Same query key useAchievementUnlocks() itself fetches, in __root.tsx - one shared
  // cache entry, not a second live request just because this page also wants a piece of it.
  const lifetimeActivityQuery = useQuery({ queryKey: ["dailyActivity", LIFETIME_ACTIVITY_DAYS], queryFn: () => hibiki.progress.listDailyActivity(LIFETIME_ACTIVITY_DAYS) });

  const entries = libraryQuery.data ?? [];
  const completedTitlesCount = useMemo(() => entries.filter((e) => e.category === "completed").length, [entries]);

  const activitySeries = useMemo(() => buildActivitySeries(activityQuery.data ?? [], ACTIVITY_DAYS), [activityQuery.data]);
  const totalWatchedMs = useMemo(() => activitySeries.reduce((sum, d) => sum + d.watchedMs, 0), [activitySeries]);
  const totalCompleted = useMemo(() => activitySeries.reduce((sum, d) => sum + d.completedCount, 0), [activitySeries]);
  // Episodes/week over the same 30-day window the other cards already use - distinct from the raw
  // "episodes watched" total next to it (a rate vs. a count), and from the streak badge (which
  // only tracks whether a day had *any* activity, not how much).
  const weeklyPace = useMemo(() => Math.round((totalCompleted / (ACTIVITY_DAYS / 7)) * 10) / 10, [totalCompleted]);
  const { current: currentStreak, best: bestStreak, atRisk: streakAtRisk } = useMemo(
    () => computeStreaks(buildActivitySeries(lifetimeActivityQuery.data ?? [], LIFETIME_ACTIVITY_DAYS)), [lifetimeActivityQuery.data]);

  // Plays the badge's pop/burst animation once for an increment that happened elsewhere (the watch
  // player) while this page wasn't open to show its own version of it - see profileCelebratedStreak
  // for why this needs to be its own persisted value rather than reusing the player toast's. Read
  // directly during render (not via effect/state) because the value that matters is whatever it is
  // at the exact moment the badge's AnimatePresence groups first mount - by design that's the same
  // moment `currentStreak` first becomes > 0 (StreakBadge itself renders nothing before then), so
  // the query has necessarily already resolved by then and this can't race a stale default.
  const profileCelebratedStreak = useUiStore((s) => s.profileCelebratedStreak);
  const setProfileCelebratedStreak = useUiStore((s) => s.setProfileCelebratedStreak);
  const playStreakOnMount = profileCelebratedStreak !== -1 && currentStreak > profileCelebratedStreak;
  useEffect(() => {
    if (lifetimeActivityQuery.isSuccess && currentStreak !== profileCelebratedStreak) setProfileCelebratedStreak(currentStreak);
  }, [lifetimeActivityQuery.isSuccess, currentStreak, profileCelebratedStreak, setProfileCelebratedStreak]);

  const lifetimeRows = lifetimeActivityQuery.data ?? [];
  const lifetimeWatchedMs = useMemo(() => lifetimeRows.reduce((sum, d) => sum + d.watchedMs, 0), [lifetimeRows]);
  // Computed and kept fresh by useAchievementUnlocks (mounted once in __root.tsx, not here) - that
  // hook also owns detecting a newly-crossed tier and logging/toasting it, which has to keep
  // running regardless of whether this page happens to be open (most tiers actually clear from
  // the watch page, via "finisher"). Reading its output back out here just avoids recomputing the
  // same achievement list a second time.
  const achievements = useAchievementsStore((s) => s.achievements);

  const xpEventsQuery = useQuery({ queryKey: ["xpEvents"], queryFn: () => hibiki.xp.list() });
  const queryClient = useQueryClient();
  const [clearHistoryOpen, setClearHistoryOpen] = useState(false);
  const clearHistory = useMutation({
    mutationFn: () => hibiki.xp.clear(),
    onSuccess: () => {
      setClearHistoryOpen(false);
      return queryClient.invalidateQueries({ queryKey: ["xpEvents"] });
    },
  });
  const clearXpHistory = () => clearHistory.mutate();

  // Mostly watch time, with unlocking (not just accumulating) achievement tiers as the bigger,
  // occasional bumps - see levelProgress.ts for the exact weighting.
  const levelProgress = useMemo(
    () => computeLevelProgress(totalXpEarned(achievements, lifetimeWatchedMs)),
    [achievements, lifetimeWatchedMs],
  );

  const recent = useMemo(() => [...entries].sort((a, b) => b.addedAt - a.addedAt).slice(0, RECENT_LIMIT), [entries]);


  // Every number on this page (streak, level, stat cards, activity chart, XP history) depends on
  // one of these - rendering the real layout before they've resolved just showed a page full of
  // zeroes and empty sections that then visibly jumped to their real values a moment later, which
  // read as broken on the first visit.
  // The watch style card's own read is waited for here too, so the page appears whole, but only its
  // loading flag is watched: its data and updates render the card alone (ProfileWatchStyle).
  const statsEpisodesLoading = useQuery({ queryKey: ["statsEpisodes"], queryFn: () => hibiki.progress.listForStats(), staleTime: 0, notifyOnChangeProps: ["isLoading"] }).isLoading;
  const isLoading = libraryQuery.isLoading || activityQuery.isLoading || lifetimeActivityQuery.isLoading || xpEventsQuery.isLoading || statsEpisodesLoading;
  if (isLoading) return <ProfileSkeleton />;

  if (isMobile) {
    return (
      <>
        <MobileProfileLayout
          header={
            <div className="flex items-end gap-3.5">
              <AvatarPicker avatarDataUrl={avatarDataUrl} onChange={setAvatarDataUrl} />
              <div className="min-w-0 flex-1 pb-1.5"><NameEditor name={name} onChange={setName} streak={{ current: currentStreak, best: bestStreak, atRisk: streakAtRisk }} playStreakOnMount={playStreakOnMount} /></div>
            </div>
          }
          bannerFilename={bannerFilename}
          onBannerChange={setBannerFilename}
          levelProgress={levelProgress}
          watchedMs={totalWatchedMs}
          episodes={totalCompleted}
          titles={completedTitlesCount}
          weeklyPace={weeklyPace}
          librarySize={entries.length}
          activitySeries={activitySeries}
          watchStyle={<ProfileWatchStyle entries={entries} activity={lifetimeRows} bare />}
          achievements={achievements}
          xpEvents={xpEventsQuery.data ?? []}
          onClearXpHistory={() => setClearHistoryOpen(true)}
          recent={recent}
        />
        <AnimatePresence>
          {clearHistoryOpen && <ClearXpHistoryDialog onConfirm={clearXpHistory} onDismiss={() => setClearHistoryOpen(false)} />}
        </AnimatePresence>
      </>
    );
  }

  return (
    <div className="min-h-full bg-app-bg pb-16">
      <ProfileHeader
        name={name}
        onNameChange={setName}
        avatarDataUrl={avatarDataUrl}
        onAvatarChange={setAvatarDataUrl}
        bannerFilename={bannerFilename}
        onBannerChange={setBannerFilename}
        levelProgress={levelProgress}
        streak={{ current: currentStreak, best: bestStreak, atRisk: streakAtRisk }}
        playStreakOnMount={playStreakOnMount}
      />

      {/* A 4th column only kicks in once the window is wide enough to actually give it room
          (2xl, 1536px+) - below that, XP history just stacks under achievements inside their
          shared column instead of squeezing into its own sliver. */}
      <div className="mx-auto grid max-w-6xl grid-cols-1 gap-8 px-(--page-pad-x) pt-8 lg:grid-cols-3 2xl:max-w-[1600px] 2xl:grid-cols-4">
        <div className="space-y-8 lg:col-span-2">
          {/* The streak card moved up next to the name (see StreakBadge in ProfileHeader) - this
              slot now shows library size instead of just dropping to 3 cards. */}
          <div className="grid grid-cols-5 gap-4">
            <StatCard icon={Film} label={t("profile.statCompletedTitles")} value={completedTitlesCount} />
            <StatCard icon={Library} label={t("profile.statLibrarySize")} value={entries.length} />
            <StatCard icon={Clock} label={t("profile.statWatchTime")} value={t("profile.hours", { hours: formatHours(totalWatchedMs) })} />
            <StatCard icon={CheckCircle2} label={t("profile.episodesCompleted")} value={totalCompleted} />
            <StatCard icon={Gauge} label={t("profile.statPace")} value={t("common.episodesShort", { count: weeklyPace })} />
          </div>

          <ProfileWatchStyle entries={entries} activity={lifetimeRows} />

          <DesktopContinueWatching />

          <section>
            <h2 className="mb-4 text-sm font-bold text-text">{t("profile.activityTitle")}</h2>
            <ActivityBars series={activitySeries} locale={i18n.language} />
          </section>


          <section>
            <h2 className="mb-3 text-sm font-bold text-text">{t("profile.recentTitle")}</h2>
            {recent.length === 0 ? (
              <p className="text-sm text-muted">{t("profile.recentEmpty")}</p>
            ) : (
              <div className="flex flex-col gap-1">
                {recent.map((entry) => <RecentRow key={`${entry.sourceId}:${entry.animeId}`} entry={entry} locale={i18n.language} />)}
              </div>
            )}
          </section>
        </div>

        <div className="grid grid-cols-1 gap-8 lg:col-span-1 2xl:col-span-2 2xl:grid-cols-2">
          <section>
            <h2 className="mb-3 text-sm font-bold text-text">{t("profile.achievementsTitle")}</h2>
            <AchievementGrid achievements={achievements} />
          </section>

          <section>
            <div className="mb-3 flex items-center justify-between gap-2">
              <h2 className="text-sm font-bold text-text">{t("profile.xpHistoryTitle")}</h2>
              {(xpEventsQuery.data ?? []).length > 0 && (
                <button
                  onClick={() => setClearHistoryOpen(true)}
                  aria-label={t("profile.xpHistoryClear")}
                  title={t("profile.xpHistoryClear")}
                  className="flex h-7 w-7 items-center justify-center rounded-lg text-muted transition-colors hover:bg-text/6 hover:text-text"
                >
                  <Trash2 className="h-4 w-4" strokeWidth={2} />
                </button>
              )}
            </div>
            {(xpEventsQuery.data ?? []).length === 0 ? (
              <p className="text-sm text-muted">{t("profile.xpHistoryEmpty")}</p>
            ) : (
              <div className="flex flex-col gap-1">
                {(xpEventsQuery.data ?? []).map((event) => <XpHistoryRow key={event.id} event={event} locale={i18n.language} />)}
              </div>
            )}
          </section>
        </div>
      </div>
      <AnimatePresence>
        {clearHistoryOpen && <ClearXpHistoryDialog onConfirm={clearXpHistory} onDismiss={() => setClearHistoryOpen(false)} />}
      </AnimatePresence>
    </div>
  );
}

// Matches ProfilePage's own layout proportions (same header/stat-row/two-column grid shape) so
// flipping over to the real content doesn't visibly reflow - same reasoning as AnimeCard's own
// SkeletonCard.
function ProfileSkeleton() {
  return (
    <div className="min-h-full animate-pulse bg-app-bg pb-16">
      <div className="border-b border-border px-(--page-pad-x) pb-8 pt-10 mobile:px-4">
        <div className="flex items-center gap-5">
          <div className="h-20 w-20 shrink-0 rounded-full bg-text/6" />
          <div className="min-w-0 flex-1">
            <div className="h-7 w-48 rounded-sm bg-text/8" />
            <div className="mt-3 h-1.5 w-full max-w-xs rounded-full bg-text/6" />
          </div>
        </div>
      </div>
      <div className="mx-auto grid max-w-6xl grid-cols-1 gap-8 px-(--page-pad-x) pt-8 lg:grid-cols-3 2xl:max-w-[1600px] 2xl:grid-cols-4 mobile:px-4">
        <div className="space-y-8 lg:col-span-2">
          <div className="grid grid-cols-5 gap-4 mobile:grid-cols-3">
            {Array.from({ length: 5 }).map((_, i) => (
              <div key={i} className="rounded-2xl border border-border bg-text/3 p-4">
                <div className="h-5 w-5 rounded-sm bg-text/8" />
                <div className="mt-3 h-6 w-10 rounded-sm bg-text/8" />
                <div className="mt-2 h-3 w-16 rounded-sm bg-text/6" />
              </div>
            ))}
          </div>
          <div>
            <div className="mb-4 h-4 w-32 rounded-sm bg-text/8" />
            <div className="flex h-36 items-end gap-1.5">
              {Array.from({ length: ACTIVITY_DAYS }).map((_, i) => (
                <div key={i} className="flex-1 rounded-xs bg-text/6" style={{ height: `${8 + ((i * 37) % 80)}%` }} />
              ))}
            </div>
          </div>
          <div>
            <div className="mb-3 h-4 w-28 rounded-sm bg-text/8" />
            <div className="flex flex-col gap-1">
              {Array.from({ length: RECENT_LIMIT }).map((_, i) => (
                <div key={i} className="flex items-center gap-3 p-2">
                  <div className="h-14 w-10 shrink-0 rounded-lg bg-text/6" />
                  <div className="min-w-0 flex-1"><div className="h-4 w-2/3 rounded-sm bg-text/6" /></div>
                </div>
              ))}
            </div>
          </div>
        </div>
        <div className="grid grid-cols-1 gap-8 lg:col-span-1 2xl:col-span-2 2xl:grid-cols-2">
          <div>
            <div className="mb-3 h-4 w-32 rounded-sm bg-text/8" />
            <div className="space-y-2">
              {Array.from({ length: 4 }).map((_, i) => (
                <div key={i} className="h-[70px] rounded-xl border border-border bg-text/2" />
              ))}
            </div>
          </div>
          <div>
            <div className="mb-3 h-4 w-24 rounded-sm bg-text/8" />
            <div className="flex flex-col gap-1">
              {Array.from({ length: 4 }).map((_, i) => (
                <div key={i} className="flex items-center gap-3 p-2">
                  <div className="h-9 w-9 shrink-0 rounded-lg bg-text/6" />
                  <div className="min-w-0 flex-1"><div className="h-4 w-1/2 rounded-sm bg-text/6" /></div>
                </div>
              ))}
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}

// The phone has no continue-watching shelf in the profile.
function DesktopContinueWatching() {
  const { t } = useTranslation();
  const { hasHistory, slots } = useContinueWatching();
  const sources = useQuery({ queryKey: ["sources"], queryFn: () => hibiki.sources.list() });
  const sourceById = useMemo(() => new Map((sources.data ?? []).map(s => [s.id, s])), [sources.data]);
  if (!hasHistory) return null;
  return (
    <section>
      <h2 className="mb-3 text-sm font-bold text-text">{t("profile.continueWatchingTitle")}</h2>
      <ContinueWatchingRow slots={slots} limit={CONTINUE_LIMIT} sourceById={sourceById} />
    </section>
  );
}

// Keep the history read and its updates local to the only card that uses them.
function ProfileWatchStyle({ entries, activity, bare }: { entries: LibraryEntry[]; activity: DailyActivity[]; bare?: boolean }) {
  // Read fresh on every visit: both change from the player and the title page, which don't tell
  // these queries so.
  // The page has just read it (ProfilePage waits for it): no second read as the card mounts.
  const statsEpisodesQuery = useQuery({ queryKey: ["statsEpisodes"], queryFn: () => hibiki.progress.listForStats(), staleTime: 0, refetchOnMount: false });
  const ratingsQuery = useQuery({ queryKey: ["ratings", "all"], queryFn: () => hibiki.ratings.list(), staleTime: 0 });
  // Ratings fill in when they come, as before; the page itself waited for the episodes.
  const pending = statsEpisodesQuery.isLoading;
  const watchStats = useMemo(
    () => pending ? null : computeWatchStats({ library: entries, episodes: statsEpisodesQuery.data ?? [], ratings: ratingsQuery.data ?? [], activity }),
    [pending, entries, statsEpisodesQuery.data, ratingsQuery.data, activity],
  );
  if (!watchStats) return <div data-watch-style-loading="" className="h-80 rounded-2xl bg-text/3 mobile:h-112" />;
  return <WatchStyleCard stats={watchStats} compact={isMobile} bare={bare} />;
}
