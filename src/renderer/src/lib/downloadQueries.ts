import type { QueryClient } from "@tanstack/react-query";

/** After an episode was downloaded or deleted: every list of what is on the disk, and the player's
 * look at the neighbouring episodes. The episode open in the player is left alone - a copy turning up
 * mid-episode must not swap the stream - and is read anew the next time it is opened. */
export function invalidateDownloads(queryClient: QueryClient): void {
  void queryClient.invalidateQueries({ queryKey: ["downloadedEpisodes"] });
  void queryClient.invalidateQueries({ queryKey: ["downloadedNeighbors"] });
}
