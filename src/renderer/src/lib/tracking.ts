import { useEffect } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import type { TrackerId } from "@shared/types";
import { hibiki } from "@/lib/hibiki";

/** The second key is always the service that owns the query. */
export const TRACKING_KEY = "tracking";

/** Subscribe once in the root, even when several tracker views are mounted. */
export function useTrackingRefresh(): void {
  const queryClient = useQueryClient();
  useEffect(() => hibiki.tracking.onChanged((tracker) => void queryClient.invalidateQueries({ queryKey: [TRACKING_KEY, tracker] })), [queryClient]);
}

export function useTrackerAccount(tracker: TrackerId = "anilist") {
  return useQuery({ queryKey: [TRACKING_KEY, tracker, "account"], queryFn: () => hibiki.tracking.account(tracker) });
}

/** Signed in and the sign-in still good: tracking is live. */
export function isTracking(account: { user: unknown; needsSignIn: boolean } | undefined): boolean {
  return !!account?.user && !account.needsSignIn;
}
