import { create } from "zustand";
import { persist } from "zustand/middleware";

/**
 * The quality last picked for a download ("720p"), offered first next time. A source that has no
 * such quality for an episode gets its best one (useDownloadOptions).
 */
interface DownloadQualityState {
  quality: string | null;
  setQuality: (quality: string | null) => void;
}

export const useDownloadQualityStore = create<DownloadQualityState>()(
  persist((set) => ({ quality: null, setQuality: (quality) => set({ quality }) }), { name: "hibiki-download-quality" }),
);
