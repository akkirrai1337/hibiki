import { Clock, CheckCircle2, Eye, PauseCircle, RotateCcw, XCircle, type LucideIcon } from "lucide-react";
import type { TrackerId, TrackerStatus } from "@shared/types";
import { AniListLogo } from "@/components/AniListLogo";
import { cn } from "@/lib/cn";

/** The list sites, in the order the app shows them. */
export const TRACKERS: { id: TrackerId; name: string; site: string }[] = [
  { id: "anilist", name: "AniList", site: "anilist.co" },
  { id: "mal", name: "MyAnimeList", site: "myanimelist.net" },
  { id: "shikimori", name: "Shikimori", site: "shikimori.one" },
];

export function trackerName(id: TrackerId): string {
  return TRACKERS.find((tracker) => tracker.id === id)?.name ?? id;
}

/**
 * A tracker's mark, in the current text colour. AniList has its own logo; the others are shown by a
 * short wordmark rather than a redrawn copy of theirs.
 */
export function TrackerMark({ tracker, className }: { tracker: TrackerId; className?: string }) {
  if (tracker === "anilist") return <AniListLogo className={className} />;
  return (
    <span aria-hidden className={cn("flex items-center justify-center font-black leading-none tracking-[-.04em]", tracker === "mal" ? "text-[9px]" : "text-[13px]", className)}>
      {tracker === "mal" ? "MAL" : "Sh"}
    </span>
  );
}

/** The statuses a tracker entry can have, in the order the services list them. */
export const TRACKER_STATUSES: TrackerStatus[] = ["watching", "planned", "completed", "rewatching", "on_hold", "dropped"];

export const TRACKER_STATUS_ICONS: Record<TrackerStatus, LucideIcon> = {
  watching: Eye,
  planned: Clock,
  completed: CheckCircle2,
  rewatching: RotateCcw,
  on_hold: PauseCircle,
  dropped: XCircle,
};

export const TRACKER_STATUS_LABEL_KEYS: Record<TrackerStatus, string> = {
  watching: "trackers.status.watching",
  planned: "trackers.status.planned",
  completed: "trackers.status.completed",
  rewatching: "trackers.status.rewatching",
  on_hold: "trackers.status.on_hold",
  dropped: "trackers.status.dropped",
};

/** A score's colour, as the title page's own rating shows it. */
export function scoreTone(value: number): string {
  if (value <= 3) return "text-rose-400";
  if (value <= 6) return "text-amber-400";
  return "text-emerald-400";
}
