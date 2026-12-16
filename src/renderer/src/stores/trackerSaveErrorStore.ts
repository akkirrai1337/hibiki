import { create } from "zustand";
import type { TrackerId } from "@shared/types";

export interface TrackerSaveError {
  id: number;
  tracker: TrackerId;
  message: string;
}

// Saves of an entry that failed after its card or dialog was closed - nothing on screen would tell
// otherwise. Shown one at a time by TrackerSaveErrorToast (rendered once, in __root.tsx).
interface TrackerSaveErrorState {
  queue: TrackerSaveError[];
  report: (tracker: TrackerId, message: string) => void;
  dismiss: () => void;
}

let nextId = 1;

export const useTrackerSaveErrorStore = create<TrackerSaveErrorState>((set) => ({
  queue: [],
  // One per service at a time: a burst of failed saves to the same service is one problem.
  report: (tracker, message) => set((s) => (s.queue.some((item) => item.tracker === tracker) ? s : { queue: [...s.queue, { id: nextId++, tracker, message }] })),
  dismiss: () => set((s) => ({ queue: s.queue.slice(1) })),
}));
