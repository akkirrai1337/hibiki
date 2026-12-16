import { create } from "zustand";

// Desktop: Settings is a window over the app (features/settings/SettingsModal.tsx), not a page, so
// whatever was on screen is still there once it closes. The phone keeps Settings as a page.
interface SettingsModalState {
  open: boolean;
  /** The category to show when it opens; null keeps the last one. */
  category: string | null;
  openSettings: (category?: string) => void;
  close: () => void;
}

export const useSettingsModalStore = create<SettingsModalState>((set) => ({
  open: false,
  category: null,
  openSettings: (category) => set({ open: true, category: category ?? null }),
  close: () => set({ open: false }),
}));
