import { useQueryClient } from "@tanstack/react-query";
import { useTranslation } from "react-i18next";
import { Download, Pause, Play, Trash2 } from "lucide-react";
import { GroupDropdown } from "@/components/GroupDropdown";
import { hibiki } from "@/lib/hibiki";
import type { DownloadProgress, PlaybackGroup } from "@shared/types";

/** In place of the episode list, for a film (see isSingleFilm): its dubs, when there is a choice, and its download. */
export function FilmBar({ sourceId, animeId, groups, activeGroup, setActiveGroupId, downloads, downloadedEpisodeIds, onDownload }: {
  sourceId: string;
  animeId: string;
  groups: PlaybackGroup[];
  activeGroup: PlaybackGroup;
  setActiveGroupId: (id: string) => void;
  downloads: Record<string, DownloadProgress>;
  downloadedEpisodeIds: ReadonlySet<string>;
  onDownload: () => void;
}) {
  const { t } = useTranslation();
  const queryClient = useQueryClient();
  const film = activeGroup.episodes[0];
  const download = film && downloads[film.id];
  const status = download?.status;

  const action = status === "downloading"
    ? { Icon: Pause, label: `${t("detail.episodeMenu.pauseDownload")} · ${download!.percent ?? 0}%`, run: () => hibiki.downloads.pause(sourceId, animeId, film.id) }
    : status === "paused"
      ? { Icon: Play, label: `${t("detail.episodeMenu.resumeDownload")} · ${download!.percent ?? 0}%`, run: () => hibiki.downloads.resume(sourceId, animeId, film.id) }
      : status === "queued"
        ? { Icon: Download, label: t("detail.episodeMenu.cancelDownload"), run: () => hibiki.downloads.cancel(sourceId, animeId, film.id) }
        : film && downloadedEpisodeIds.has(film.id)
          ? {
              Icon: Trash2,
              label: t("detail.episodeMenu.removeDownload"),
              run: async () => {
                await hibiki.downloads.remove(sourceId, animeId, film.id);
                queryClient.invalidateQueries({ queryKey: ["downloadedEpisodes"] });
              },
            }
          : { Icon: Download, label: t("detail.downloadDialog.downloadPicked"), run: onDownload };

  return (
    // `relative`, as the episode list is: painted after the header's layer, not under its dark wash.
    <div className="relative flex flex-wrap items-center gap-2 px-8 pt-6 mobile:px-4 mobile:pt-5">
      {groups.length > 1 && <GroupDropdown groups={groups} activeGroupId={activeGroup.id} onSelect={setActiveGroupId} align="left" />}
      {film && (
        <button type="button" onClick={action.run} className="flex items-center gap-2 rounded-lg bg-text/6 px-3.5 py-2 text-sm font-semibold text-muted transition-colors hover:bg-text/10 hover:text-text mobile:rounded-full mobile:px-3 mobile:py-1.5 mobile:text-[13px]">
          <action.Icon className="h-4 w-4" strokeWidth={2} />
          {action.label}
        </button>
      )}
    </div>
  );
}
