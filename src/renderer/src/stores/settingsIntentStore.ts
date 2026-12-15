import { create } from "zustand";

// A request to open the settings at a built-in source's account - "sign in first" from a comment or a
// rating. Left here by whoever asks; the settings page takes it (and clears it) when it is shown.
interface SettingsIntentState {
  accountOf: string | null;
  requestAccount: (sourceId: string) => void;
  clear: () => void;
}

export const useSettingsIntentStore = create<SettingsIntentState>((set) => ({
  accountOf: null,
  requestAccount: (sourceId) => set({ accountOf: sourceId }),
  clear: () => set({ accountOf: null }),
}));
