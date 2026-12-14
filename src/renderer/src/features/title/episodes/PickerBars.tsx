import { createPortal } from "react-dom";
import { useTranslation } from "react-i18next";
import { motion } from "motion/react";
import { Download, X } from "lucide-react";
import type { Episode } from "@shared/types";
import type { useEpisodePicking } from "./useEpisodePicking";

type PickerBarProps = { picking: ReturnType<typeof useEpisodePicking>; orderedEpisodes: Episode[]; setDownloadEpisode: (episodes: Episode[]) => void };

/** Desktop: what is picked on the grid and the way to download it, floating under the page. */
export function DesktopPickerBar({ picking, orderedEpisodes, setDownloadEpisode }: PickerBarProps) {
  const { t } = useTranslation();
  const { selectedIds, setSelectedIds, lastToggled, stopSelecting, pickAll } = picking;
  return createPortal(
    // Centred under the page, not the window: the sidebar's width is left out.
    <div className="pointer-events-none fixed bottom-6 left-[var(--sidebar-width,0px)] right-0 z-40 flex justify-center">
    <motion.div
      initial={{ opacity: 0, y: 16 }}
      animate={{ opacity: 1, y: 0 }}
      transition={{ type: "spring", stiffness: 500, damping: 40 }}
      className="pointer-events-auto flex items-center gap-1.5 rounded-full border border-white/10 bg-zinc-900/85 p-1.5 pl-5 text-sm text-white shadow-[0_16px_40px_rgba(0,0,0,.55)] backdrop-blur-xl"
    >
      <span className="mr-2 whitespace-nowrap font-semibold tabular-nums">
        {selectedIds.size > 0 ? t("detail.downloadDialog.picked", { count: selectedIds.size }) : <span className="font-normal text-white/60">{t("detail.downloadDialog.pickHint")}</span>}
      </span>
      {([["all", false], ["unwatched", true]] as const).map(([key, onlyUnwatched]) => (
        <button key={key} onClick={() => pickAll(onlyUnwatched)} className="h-9 whitespace-nowrap rounded-full px-3.5 font-semibold text-white/75 transition-colors hover:bg-white/10 hover:text-white">
          {t(`detail.downloadDialog.${key}`)}
        </button>
      ))}
      {selectedIds.size > 0 && (
        <button onClick={() => { setSelectedIds(new Set()); lastToggled.current = null; }} className="h-9 whitespace-nowrap rounded-full px-3.5 font-semibold text-white/75 transition-colors hover:bg-white/10 hover:text-white">
          {t("detail.downloadDialog.clearPicked")}
        </button>
      )}
      <button onClick={stopSelecting} aria-label={t("common.cancel")} title={t("common.cancel")} className="flex h-9 w-9 items-center justify-center rounded-full text-white/75 transition-colors hover:bg-white/10 hover:text-white">
        <X className="h-4 w-4" strokeWidth={2.25} />
      </button>
      <button
        disabled={selectedIds.size === 0}
        onClick={() => setDownloadEpisode(orderedEpisodes.filter((e) => selectedIds.has(e.id)).sort((a, b) => a.number - b.number))}
        className="flex h-9 items-center gap-2 whitespace-nowrap rounded-full bg-white px-4 font-bold text-black transition-opacity hover:opacity-90 disabled:opacity-40"
      >
        <Download className="h-4 w-4" strokeWidth={2.25} />
        {t("detail.downloadDialog.downloadPicked")}
      </button>
    </motion.div>
    </div>,
    document.body,
  );
}

/** Phone: the same, in place of the pinned buttons at the bottom of the page. */
export function MobilePickerBar({ picking, orderedEpisodes, setDownloadEpisode }: PickerBarProps) {
  const { t } = useTranslation();
  const { selectedIds, stopSelecting, pickAll } = picking;
  return createPortal(
    // Picking episodes: the pinned buttons give way to what is picked and the way to download it.
    <motion.div
      initial={{ opacity: 0, y: 18 }}
      animate={{ opacity: 1, y: 0 }}
      transition={{ duration: 0.24, ease: [0.2, 0.8, 0.2, 1] }}
      className="fixed inset-x-3 z-40 rounded-[1.75rem] border border-white/10 bg-zinc-900/90 p-2 text-white shadow-[0_10px_30px_rgba(0,0,0,0.5)] backdrop-blur-xl"
      style={{ bottom: "calc(0.75rem + var(--safe-bottom))" }}
    >
      <div className="flex items-center gap-1 pl-3">
        <span className="min-w-0 flex-1 truncate text-sm font-semibold tabular-nums">
          {selectedIds.size > 0 ? t("detail.downloadDialog.picked", { count: selectedIds.size }) : <span className="font-normal text-white/60">{t("detail.downloadDialog.pickHintTouch")}</span>}
        </span>
        <button onClick={stopSelecting} aria-label={t("common.cancel")} className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full text-white/75 active:bg-white/10">
          <X className="h-[18px] w-[18px]" strokeWidth={2.25} />
        </button>
      </div>
      <div className="mt-1.5 flex items-center gap-1.5">
        {([["all", false], ["unwatched", true]] as const).map(([key, onlyUnwatched]) => (
          <button key={key} onClick={() => pickAll(onlyUnwatched)} className="h-11 shrink-0 rounded-full border border-white/15 bg-white/[.07] px-3.5 text-[13px] font-semibold text-white/85 active:bg-white/[.14]">
            {t(`detail.downloadDialog.${key}`)}
          </button>
        ))}
        <button
          disabled={selectedIds.size === 0}
          onClick={() => setDownloadEpisode(orderedEpisodes.filter((e) => selectedIds.has(e.id)).sort((a, b) => a.number - b.number))}
          className="flex h-11 min-w-0 flex-1 items-center justify-center gap-2 rounded-full bg-white px-4 text-[14px] font-bold text-black disabled:opacity-40"
        >
          <Download className="h-4 w-4 shrink-0" strokeWidth={2.25} />
          <span className="truncate">{t("detail.downloadDialog.downloadPicked")}</span>
        </button>
      </div>
    </motion.div>,
    document.body,
  );
}
