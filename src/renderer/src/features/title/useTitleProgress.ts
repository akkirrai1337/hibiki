import { useQuery, useQueryClient } from "@tanstack/react-query";
import { hibiki } from "@/lib/hibiki";

/** This title's saved progress, by episode, and the way to refresh every screen that shows it. */
export function useTitleProgress(sourceId: string, animeId: string) {
  const queryClient = useQueryClient();
  const progressQuery = useQuery({ queryKey: ["progress-all", sourceId, animeId], queryFn: () => hibiki.progress.listForAnime(sourceId, animeId) });
  const progressByEpisode = new Map((progressQuery.data ?? []).map((p) => [p.episodeId, p]));
  const watchedEpisodeIds = new Set((progressQuery.data ?? []).filter((p) => p.watched).map((p) => p.episodeId));
  // Every screen that reads this episode's progress: this page's own grid, the watch route's
  // resume position, and the "continue watching" rows the home and profile pages share.
  const invalidateProgress = (episodeId: string) => {
    queryClient.invalidateQueries({ queryKey: ["progress-all", sourceId, animeId] });
    queryClient.invalidateQueries({ queryKey: ["progress", sourceId, animeId, episodeId] });
    queryClient.invalidateQueries({ queryKey: ["recent-progress"] });
  };
  return { progressQuery, progressByEpisode, watchedEpisodeIds, invalidateProgress };
}
