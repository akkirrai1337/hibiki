import { expect, it } from "vitest";
import { bestActivityStreak, buildActivitySeries, computeStreaks } from "./StreakBadge";

it("matches the gap-filled achievement streak over sparse, unordered local calendar days", () => {
  const days = buildActivitySeries([], 3652);
  const active = [0, 1, 2, 4, 6, 9, 10, 350, 351, 700, 701, 703, 1300, 3600, 3649, 3651]
    .map(i => ({ ...days[i], completedCount: i % 2, watchedMs: (i + 1) % 2 }));
  const rows = [...active, days[5], { ...days[0], date: "2999-01-01", watchedMs: 1 }].reverse();
  for (const count of [1, 3, 30, 365, 3650]) {
    expect(bestActivityStreak(rows, count)).toBe(computeStreaks(buildActivitySeries(rows, count)).best);
  }
  expect(bestActivityStreak([], 3650)).toBe(0);
});
