import { create } from "zustand";
import { EMPTY_SEARCH_FILTERS, type SearchFilters } from "@/lib/searchFilters";
import { useUiStore } from "./uiStore";

// Not persisted on purpose - filters are tied to one source's id space, and the source can change
// between sessions (or within one, via the sources picker), so starting fresh each time is safer
// than restoring aliases that may no longer mean anything.
interface SearchFiltersState {
  filters: SearchFilters;
  sourceId: string | null;
  setFilters: (filters: SearchFilters, sourceId?: string | null) => void;
  resetFilters: () => void;
}

export const useSearchFiltersStore = create<SearchFiltersState>()((set) => ({
  filters: EMPTY_SEARCH_FILTERS,
  sourceId: null,
  setFilters: (filters, sourceId = useUiStore.getState().activeSourceId) => set({ filters, sourceId }),
  resetFilters: () => set({ filters: EMPTY_SEARCH_FILTERS, sourceId: null }),
}));
