import { useQueryClient } from "@tanstack/react-query";
import { useTranslation } from "react-i18next";
import { Download, Pause, Play, Trash2 } from "lucide-react";
import { cn } from "@/lib/cn";
import { hibiki } from "@/lib/hibiki";
import { invalidateDownloads } from "@/lib/downloadQueries";
import { isMobile } from "@/lib/mobile";
import type { DownloadProgress, Episode } from "@shared/types";

/**
 * A film's download, a round button beside Watch and the library's: there is no episode list to start it
 * from. While it runs or waits paused, the percent stands beside the icon.
 */
export function FilmDownloadButton({ sourceId, animeId, film, download, downloaded, onDownload }: {
  sourceId: string;
  animeId: string;
  film: Episode;
  download: DownloadProgress | undefined;
  downloaded: boolean;
  onDownload: () => void;
}) {
  const { t } = useTranslation();
  const queryClient = useQueryClient();
  const status = download?.status;
  const percent = status === "downloading" || status === "paused" ? `${download!.percent ?? 0}%` : null;

  const action = status === "downloading"
    ? { Icon: Pause, label: t("detail.episodeMenu.pauseDownload"), run: () => hibiki.downloads.pause(sourceId, animeId, film.id) }
    : status === "paused"
      ? { Icon: Play, label: t("detail.episodeMenu.resumeDownload"), run: () => hibiki.downloads.resume(sourceId, animeId, film.id) }
      : status === "queued"
        ? { Icon: Download, label: t("detail.episodeMenu.cancelDownload"), run: () => hibiki.downloads.cancel(sourceId, animeId, film.id) }
        : downloaded
          ? {
              Icon: Trash2,
              label: t("detail.episodeMenu.removeDownload"),
              run: async () => {
                await hibiki.downloads.remove(sourceId, animeId, film.id);
                invalidateDownloads(queryClient);
              },
            }
          : { Icon: Download, label: t("detail.downloadDialog.downloadPicked"), run: onDownload };
  const label = percent ? `${action.label} · ${percent}` : action.label;
  // Already going (or waiting its turn): lit, as the library's button is once the title is in it.
  const active = percent !== null || status === "queued";

  return (
    <button
      type="button"
      onClick={action.run}
      title={label}
      aria-label={label}
      className={cn(
        "inline-flex shrink-0 items-center justify-center gap-2 rounded-full border text-sm font-semibold tabular-nums",
        isMobile ? "h-13 shadow-[0_10px_30px_rgba(0,0,0,0.5)] active:scale-95" : "h-12 backdrop-blur-md transition-colors",
        percent ? "px-4" : isMobile ? "w-13" : "w-12",
        active
          ? cn("border-accent/40 text-accent-text", isMobile ? "bg-[rgb(var(--color-accent)/0.22)]" : "bg-accent/20")
          : isMobile ? "border-border bg-app-popover text-text" : "border-text/15 bg-text/[.07] text-text/85 hover:bg-text/[.14] hover:text-text",
      )}
    >
      <action.Icon className={isMobile ? "h-5 w-5" : "h-[18px] w-[18px]"} strokeWidth={2} />
      {percent}
    </button>
  );
}
