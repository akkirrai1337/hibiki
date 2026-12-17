// The profile's stat cards and its recent-title and XP-history lines.
import { Link } from "@tanstack/react-router";
import { useTranslation } from "react-i18next";
import type { TFunction } from "i18next";
import { Film, Sparkles } from "lucide-react";
import { PosterImage } from "@/components/PosterImage";
import { animeTitle } from "@/components/AnimeCard";
import { cn } from "@/lib/cn";
import { LIBRARY_CATEGORY_ICONS, LIBRARY_CATEGORY_LABEL_KEYS } from "@/lib/libraryCategories";
import { ACHIEVEMENT_TIER_BY_ID } from "@/lib/achievements";
import type { LibraryEntry, XpEvent } from "@shared/types";
import { formatDate } from "@/lib/dateFormat";

function relativeDate(epochMs: number, t: TFunction, locale: string): string {
  const days = Math.floor((Date.now() - epochMs) / 86_400_000);
  if (days <= 0) return t("profile.today");
  if (days === 1) return t("profile.yesterday");
  if (days < 7) return t("profile.daysAgo", { count: days });
  return formatDate(epochMs, locale, { day: "numeric", month: "short" });
}

export function StatCard({ icon: Icon, label, value, sub }: { icon: typeof Film; label: string; value: string | number; sub?: string }) {
  // A short number ("12", "3.2 ч") reads fine at text-2xl, but a longer value with a unit
  // ("0.5 эп./нед.") wraps onto two lines at that size and ends up looking oversized/cramped -
  // five narrower columns (since the pace card joined the row) made this a lot more likely to bite.
  const isLong = String(value).length > 6;
  return (
    <div className="rounded-2xl border border-border bg-text/3 p-4">
      <Icon className="h-5 w-5 text-accent-text" strokeWidth={2} />
      <p className={cn("mt-3 truncate font-bold text-text", isLong ? "text-lg" : "text-2xl")}>{value}</p>
      <p className="mt-0.5 text-xs text-muted">{label}</p>
      {sub && <p className="mt-1 text-[11px] text-muted/70">{sub}</p>}
    </div>
  );
}

export function RecentRow({ entry, locale }: { entry: LibraryEntry; locale: string }) {
  const { t } = useTranslation();
  const title = animeTitle(entry.anime);
  const Icon = LIBRARY_CATEGORY_ICONS[entry.category];
  return (
    <Link to="/anime/$sourceId/$animeId" params={{ sourceId: entry.sourceId, animeId: entry.animeId }} className="flex items-center gap-3 rounded-xl p-2 transition-colors hover:bg-text/5">
      <div className="h-14 w-10 shrink-0 overflow-hidden rounded-lg bg-surface ring-1 ring-border">
        {entry.anime.posterUrl && <PosterImage lazy src={entry.anime.posterUrl} alt="" className="h-full w-full object-cover" />}
      </div>
      <div className="min-w-0 flex-1">
        <p className="select-text truncate text-sm font-semibold text-text">{title}</p>
        <div className="mt-0.5 flex items-center gap-1.5 text-xs text-muted">
          <Icon className="h-3 w-3 shrink-0" strokeWidth={2} />
          <span>{t(LIBRARY_CATEGORY_LABEL_KEYS[entry.category])}</span>
        </div>
      </div>
      <span className="shrink-0 text-xs text-muted/70">{relativeDate(entry.addedAt, t, locale)}</span>
    </Link>
  );
}

export function XpHistoryRow({ event, locale }: { event: XpEvent; locale: string }) {
  const { t } = useTranslation();
  const tier = ACHIEVEMENT_TIER_BY_ID[event.kind];
  const Icon = tier?.icon ?? Sparkles;
  return (
    <div className="flex items-center gap-3 rounded-xl p-2">
      <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-text/6 text-muted">
        <Icon className="h-4 w-4" strokeWidth={2} />
      </span>
      <div className="min-w-0 flex-1">
        <p className="truncate text-sm font-semibold text-text">{tier ? t(`profile.achievements.${tier.id}.title`) : event.kind}</p>
        <span className="text-xs text-muted/70">{relativeDate(event.createdAt, t, locale)}</span>
      </div>
      <span className="shrink-0 text-[11px] font-semibold text-accent-text/80">+{event.xp} {t("profile.xp")}</span>
    </div>
  );
}

/** Hours watched as the stat shows them: one decimal, but a plain 0 before anything is watched. */
export function formatHours(ms: number): string {
  return ms === 0 ? "0" : (ms / 3_600_000).toFixed(1);
}
