import type { TFunction } from "i18next";
import type { Episode, PlaybackGroup, WatchProgress } from "@shared/types";

export interface ContinueTarget {
  episode: Episode;
  label: string;
}

/** Picks what the "Watch"/"Continue" button should point to, given saved progress. */
export function resolveContinue(group: PlaybackGroup | undefined, progressByEpisode: Map<string, WatchProgress>, t: TFunction): ContinueTarget | null {
  if (!group || group.episodes.length === 0) return null;
  const withProgress = group.episodes.map((ep) => ({ ep, progress: progressByEpisode.get(ep.id) }));

  const last = withProgress
    .filter((x) => x.progress)
    .sort((a, b) => b.progress!.updatedAt - a.progress!.updatedAt)[0];
  if (last?.progress?.watched) {
    const next = withProgress.slice(withProgress.indexOf(last) + 1).find((item) => !item.progress?.watched);
    if (next) return { episode: next.ep, label: t("detail.continueNext", { number: next.ep.number }) };
  }
  const inProgress = withProgress.filter((x) => x.progress && !x.progress.watched)
    .sort((a, b) => b.progress!.updatedAt - a.progress!.updatedAt)[0];
  if (inProgress?.progress) {
    return resumeTarget(inProgress.ep, inProgress.progress, t);
  }

  const anyWatched = withProgress.some((x) => x.progress?.watched);
  const nextUnwatched = withProgress.find((x) => !x.progress?.watched);
  if (nextUnwatched) return { episode: nextUnwatched.ep, label: anyWatched ? t("detail.continueNext", { number: nextUnwatched.ep.number }) : t("detail.watch") };

  return { episode: withProgress[0].ep, label: t("detail.rewatch") };
}

export function resumeTarget(episode: Episode, progress: WatchProgress, t: TFunction): ContinueTarget {
  const minutes = Math.round(Math.max(0, progress.durationMs - progress.positionMs) / 60_000);
  const remaining = minutes > 0 ? t("detail.continueRemaining", { minutes }) : t("detail.continueLessThanMinute");
  return { episode, label: `${t("detail.continueNext", { number: episode.number })} · ${remaining}` };
}

/** Mirrors Android's next-episode countdown on the title page: today/tomorrow/"in N days"/a date. */
export function formatNextEpisode(epochMs: number, t: TFunction, locale: string): string {
  // Calendar-day difference, not a raw ms/86400000 divide - a source only ever knows the *day* an
  // episode airs (not the hour), so comparing actual calendar dates is what keeps "today" reading
  // as "today" all day long instead of flipping to "tomorrow" once less than 24h of wall-clock
  // time happens to remain, or dropping out of the "future" check entirely once its clock ticks
  // past midnight on the day itself.
  const target = new Date(epochMs);
  const now = new Date();
  const days = Math.round(
    (Date.UTC(target.getFullYear(), target.getMonth(), target.getDate()) - Date.UTC(now.getFullYear(), now.getMonth(), now.getDate())) / 86_400_000,
  );
  if (days <= 0) return t("detail.nextEpisodeToday");
  if (days === 1) return t("detail.nextEpisodeTomorrow");
  if (days < 7) return t("detail.nextEpisodeInDays", { count: days });
  return t("detail.nextEpisodeOn", { date: target.toLocaleDateString(locale, { day: "numeric", month: "short" }) });
}

/** True unless `epochMs` is a calendar day strictly before today - i.e. "still worth showing". */
export function isUpcomingDay(epochMs: number): boolean {
  const target = new Date(epochMs);
  const now = new Date();
  return Date.UTC(target.getFullYear(), target.getMonth(), target.getDate()) >= Date.UTC(now.getFullYear(), now.getMonth(), now.getDate());
}
