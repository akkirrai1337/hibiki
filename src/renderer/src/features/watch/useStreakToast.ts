import { useEffect, useMemo, useRef, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { hibiki } from "@/lib/hibiki";
import { LIFETIME_ACTIVITY_DAYS, buildActivitySeries, computeStreaks } from "@/components/StreakBadge";

// How long to hold the toast visible before clearing it back to null - matches StreakToast's own
// enter (480ms) + the 2s hold the user asked for. Clearing the state doesn't cut its exit
// animation short: AnimatePresence in VideoPlayer keeps it mounted through the exit variant on its
// own, so this only needs to cover enter+hold, not the full round trip.
const STREAK_TOAST_HOLD_MS = 2000;

/** The streak toast: set for a moment when the day-streak goes up while watching. */
export function useStreakToast() {
  // Same query key as the profile page's own activity query - watching here and then checking the
  // profile page reads from (and refetches into) the same cache entry instead of two independent
  // copies drifting apart.
  const activityQuery = useQuery({ queryKey: ["dailyActivity", LIFETIME_ACTIVITY_DAYS], queryFn: () => hibiki.progress.listDailyActivity(LIFETIME_ACTIVITY_DAYS) });
  const streak = useMemo(() => computeStreaks(buildActivitySeries(activityQuery.data ?? [], LIFETIME_ACTIVITY_DAYS)), [activityQuery.data]);

  // Announces the moment the streak count itself goes up while an episode is playing - not just
  // "you watched something", the actual day-over-day increment (today flipping from inactive to
  // active, extending the run). `prevStreakRef` starts unset so the very first successful load
  // (whatever the streak already was before this session) never fires the toast on its own; only a
  // later increase, caused by watching just now, does.
  const [streakToast, setStreakToast] = useState<{ current: number; best: number } | null>(null);
  const prevStreakRef = useRef<number | null>(null);
  useEffect(() => {
    if (!activityQuery.isSuccess) return;
    const prev = prevStreakRef.current;
    prevStreakRef.current = streak.current;
    if (prev === null || streak.current <= prev) return;
    setStreakToast({ current: streak.current, best: streak.best });
    const timer = setTimeout(() => setStreakToast(null), STREAK_TOAST_HOLD_MS);
    return () => clearTimeout(timer);
  }, [streak.current, streak.best, activityQuery.isSuccess]);
  return streakToast;
}
