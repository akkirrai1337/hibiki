import { useEffect } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import type { TrackerId } from "@shared/types";
import { hibiki } from "@/lib/hibiki";

/** Root of every tracking query: one event can refresh exactly one tracker's slice. */
export const TRACKING_KEY = "tracking";

/** Remote lists change on the services' own sites too; a few minutes is fresh enough, and an
 * event refreshes them right after a local write. */
export const TRACKER_LIST_STALE_MS = 5 * 60_000;
export const TRACKER_ACCOUNT_STALE_MS = 30_000;

/**
 * Every tracking query key in one place - account, list, media details, and the per-title link and
 * search. Built around the tracker id, so an event for one service never refetches another's.
 */
export const trackingKeys = {
  root: [TRACKING_KEY] as const,
  all: (tracker: TrackerId) => [TRACKING_KEY, tracker] as const,
  account: (tracker: TrackerId) => [TRACKING_KEY, tracker, "account"] as const,
  list: (tracker: TrackerId) => [TRACKING_KEY, tracker, "list"] as const,
  media: (tracker: TrackerId, mediaId: number) => [TRACKING_KEY, tracker, "media", mediaId] as const,
  link: (tracker: TrackerId, sourceId: string, animeId: string) => [TRACKING_KEY, tracker, "link", sourceId, animeId] as const,
  search: (tracker: TrackerId, query: string) => [TRACKING_KEY, tracker, "search", query] as const,
};

/**
 * Keeps tracking queries current: a sign-in finishing in the browser, a link made in the
 * background, a push that moved a title's progress there. The backend says which tracker changed,
 * so only that tracker's queries read again.
 *
 * Mounted once, in the root layout: subscribing per account hook (as before) meant every tracker
 * card and title chip had its own listener invalidating the same cache.
 */
export function useTrackingRefresh(): void {
  const queryClient = useQueryClient();
  useEffect(
    () => hibiki.tracking.onChanged((tracker) => {
      void queryClient.invalidateQueries({ queryKey: trackingKeys.all(tracker) });
    }),
    [queryClient],
  );
}

export function useTrackerAccount(tracker: TrackerId = "anilist") {
  return useQuery({
    queryKey: trackingKeys.account(tracker),
    queryFn: () => hibiki.tracking.account(tracker),
    staleTime: TRACKER_ACCOUNT_STALE_MS,
  });
}

/** Signed in and the sign-in still good: tracking is live. */
export function isTracking(account: { user: unknown; needsSignIn: boolean } | undefined): boolean {
  return !!account?.user && !account.needsSignIn;
}
