import { create } from "zustand";
import type { SearchFilters } from "@/lib/searchFilters";

interface SpotlightSearch {
  href: string;
  historyKey?: string;
  value: string;
  sourceId: string | undefined;
  filters: SearchFilters;
}

// Whether the quick-search overlay (components/SearchSpotlight.tsx) is showing, and - when a title was
// opened from it - what to bring back if the user returns to the page they searched from.
interface SpotlightState {
  open: boolean;
  /** Text to start the panel with (set when it is reopened on the way back). */
  initialValue: string;
  restoredSearch: SpotlightSearch | null;
  /** Where the panel was opened from and what was typed, once a result has been opened. */
  returnTo: SpotlightSearch | null;
  setOpen: (open: boolean) => void;
  toggle: () => void;
  setInitialValue: (value: string) => void;
  setRestoredSearch: (restoredSearch: SpotlightSearch | null) => void;
  setReturnTo: (returnTo: SpotlightSearch | null) => void;
}

export const useSpotlightStore = create<SpotlightState>()((set) => ({
  open: false,
  initialValue: "",
  restoredSearch: null,
  returnTo: null,
  setOpen: (open) => set({ open }),
  toggle: () => set((state) => ({ open: !state.open })),
  setInitialValue: (initialValue) => set({ initialValue }),
  setRestoredSearch: (restoredSearch) => set({ restoredSearch }),
  setReturnTo: (returnTo) => set({ returnTo }),
}));
