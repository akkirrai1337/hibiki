import { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { useTranslation } from "react-i18next";
import { AnimatePresence, motion } from "motion/react";
import { Check, ChevronUp, Download, Loader2, TriangleAlert, X } from "lucide-react";
import { CloudflareCheckButton, useCloudflareText } from "@/components/CloudflareCheck";
import { cn } from "@/lib/cn";
import { startDownloads, useDownloadOptions, useVariantSizes, type DownloadVariant } from "../download/useDownloadOptions";
import type { Episode } from "@shared/types";
import type { useEpisodePicking } from "./useEpisodePicking";

type PickerBarProps = { picking: ReturnType<typeof useEpisodePicking>; orderedEpisodes: Episode[]; setDownloadEpisode: (episodes: Episode[]) => void };

type DesktopPickerBarProps = {
  picking: ReturnType<typeof useEpisodePicking>;
  orderedEpisodes: Episode[];
  sourceId: string; animeId: string; groupId: string; animeTitle: string; posterUrl: string | null;
};

const BAR_BUTTON = "h-9 whitespace-nowrap rounded-full px-3.5 font-semibold text-white/75 transition-colors hover:bg-white/10 hover:text-white";

/**
 * Desktop: what is picked on the grid, its quality and the way to download it, floating under the
 * page. Download starts at once, no dialog: the quality is chosen right here and remembered.
 */
export function DesktopPickerBar({ picking, orderedEpisodes, sourceId, animeId, groupId, animeTitle, posterUrl }: DesktopPickerBarProps) {
  const { t } = useTranslation();
  const { selectedIds, setSelectedIds, lastToggled, stopSelecting, pickAll, canPick } = picking;
  const picked = orderedEpisodes.filter((e) => selectedIds.has(e.id)).sort((a, b) => a.number - b.number);
  // The qualities of the first picked episode, or of the first one that could be, before any is.
  const probe = picked[0] ?? [...orderedEpisodes].sort((a, b) => a.number - b.number).find(canPick) ?? null;
  const { linksQuery, variants, preferred, unsupported } = useDownloadOptions({ sourceId, animeId, groupId, probe });
  const [variantId, setVariantId] = useState<string | null>(null);
  const variant = variants.find((v) => v.id === variantId) ?? preferred;
  const ready = linksQuery.isSuccess && !unsupported;

  return createPortal(
    // Centred under the page, not the window: the sidebar's width is left out.
    <div className="pointer-events-none fixed bottom-6 left-(--sidebar-width,0px) right-0 z-40 flex justify-center">
    <motion.div
      initial={{ opacity: 0, y: 16 }}
      animate={{ opacity: 1, y: 0 }}
      transition={{ type: "spring", stiffness: 500, damping: 40 }}
      className="pointer-events-auto flex items-center gap-1 rounded-full border border-white/10 bg-zinc-900/85 p-1.5 pl-5 text-sm text-white shadow-[0_16px_40px_rgba(0,0,0,.55)] backdrop-blur-xl"
    >
      <span className="mr-2 whitespace-nowrap font-semibold tabular-nums">
        {picked.length > 0 ? t("detail.downloadDialog.picked", { count: picked.length }) : <span className="font-normal text-white/60">{t("detail.downloadDialog.pickHint")}</span>}
      </span>
      {([["all", false], ["unwatched", true]] as const).map(([key, onlyUnwatched]) => (
        <button key={key} onClick={() => pickAll(onlyUnwatched)} className={BAR_BUTTON}>{t(`detail.downloadDialog.${key}`)}</button>
      ))}
      {picked.length > 0 && (
        <button onClick={() => { setSelectedIds(new Set()); lastToggled.current = null; }} className={BAR_BUTTON}>{t("detail.downloadDialog.clearPicked")}</button>
      )}
      <button onClick={stopSelecting} aria-label={t("common.cancel")} title={t("common.cancel")} className="flex h-9 w-9 items-center justify-center rounded-full text-white/75 transition-colors hover:bg-white/10 hover:text-white">
        <X className="h-4 w-4" strokeWidth={2.25} />
      </button>
      <span className="mx-1 h-5 w-px bg-white/10" />
      <QualityPicker query={linksQuery} unsupported={unsupported} variants={variants} value={variant?.id ?? null} onChange={setVariantId} />
      <button
        disabled={picked.length === 0 || !ready}
        onClick={(event) => {
          startDownloads({ sourceId, animeId, groupId, animeTitle, posterUrl, episodes: picked, variant, from: event.currentTarget.getBoundingClientRect(), t });
          stopSelecting();
        }}
        className="flex h-9 items-center gap-2 whitespace-nowrap rounded-full bg-white px-4 font-bold text-black transition-opacity hover:opacity-90 disabled:opacity-40"
      >
        <Download className="h-4 w-4" strokeWidth={2.25} />
        {picked.length > 0 ? t("detail.downloadDialog.downloadCount", { count: picked.length }) : t("detail.downloadDialog.downloadPicked")}
      </button>
    </motion.div>
    </div>,
    document.body,
  );
}

/** The bar's quality: a button that opens the list upwards, or what went wrong getting it. */
function QualityPicker({ query, unsupported, variants, value, onChange }: {
  query: ReturnType<typeof useDownloadOptions>["linksQuery"]; unsupported: boolean; variants: DownloadVariant[]; value: string | null; onChange: (id: string) => void;
}) {
  const { t } = useTranslation();
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  const cloudflareText = useCloudflareText(query.error);
  const sizes = useVariantSizes(variants, open);
  useEffect(() => {
    if (!open) return;
    const onDown = (e: MouseEvent) => { if (!ref.current?.contains(e.target as Node)) setOpen(false); };
    const onKey = (e: KeyboardEvent) => { if (e.key === "Escape") { e.stopPropagation(); setOpen(false); } };
    window.addEventListener("mousedown", onDown);
    window.addEventListener("keydown", onKey, true);
    return () => { window.removeEventListener("mousedown", onDown); window.removeEventListener("keydown", onKey, true); };
  }, [open]);

  if (query.isLoading) return <span className="flex h-9 items-center px-3 text-white/50"><Loader2 className="h-4 w-4 animate-spin" strokeWidth={2.25} /></span>;
  if (query.isError) return (
    <span className="flex h-9 items-center gap-2 px-3 text-rose-300" title={cloudflareText ?? (query.error as Error).message}>
      <TriangleAlert className="h-4 w-4" strokeWidth={2.25} />
      <CloudflareCheckButton error={query.error} className="font-semibold underline underline-offset-2" />
      {!cloudflareText && t("detail.downloadDialog.qualityFailed")}
    </span>
  );
  if (unsupported) return <span className="flex h-9 items-center px-3 text-rose-300">{t("detail.episodeMenu.downloadUnsupported")}</span>;
  if (variants.length === 0) return null;
  const current = variants.find((v) => v.id === value) ?? variants[0];
  return (
    <div ref={ref} className="relative">
      <button
        onClick={() => setOpen((o) => !o)}
        aria-haspopup="listbox"
        aria-expanded={open}
        title={t("detail.downloadDialog.quality")}
        className={cn("flex h-9 items-center gap-1.5 rounded-full px-3.5 font-semibold tabular-nums transition-colors", open ? "bg-white/10 text-white" : "text-white/85 hover:bg-white/10 hover:text-white")}
      >
        {current.label}
        {current.badge && <span className="text-[11px] font-medium text-white/50">{current.badge}</span>}
        <ChevronUp className={cn("h-3.5 w-3.5 text-white/50 transition-transform", !open && "rotate-180")} strokeWidth={2.5} />
      </button>
      <AnimatePresence>
        {open && (
          <motion.div
            role="listbox"
            initial={{ opacity: 0, y: 6 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: 6 }}
            transition={{ type: "spring", stiffness: 520, damping: 40 }}
            className="absolute bottom-full left-1/2 mb-3 max-h-72 min-w-44 -translate-x-1/2 overflow-y-auto rounded-2xl border border-white/10 bg-zinc-900/95 p-1.5 shadow-[0_16px_40px_rgba(0,0,0,.55)] backdrop-blur-xl"
          >
            <p className="px-3 pb-1.5 pt-1 text-xs font-medium text-white/45">{t("detail.downloadDialog.quality")}</p>
            {variants.map((v, index) => (
              <button
                key={v.id}
                role="option"
                aria-selected={v.id === current.id}
                onClick={() => { onChange(v.id); setOpen(false); }}
                className="flex w-full items-center gap-2 rounded-xl px-3 py-2 text-left text-sm font-semibold text-white/85 transition-colors hover:bg-white/10 hover:text-white"
              >
                <span className="flex-1 tabular-nums">{v.label}</span>
                {v.badge && <span className="text-[11px] font-medium text-white/45">{v.badge}</span>}
                {sizes[index] && <span className="whitespace-nowrap text-[11px] font-medium tabular-nums text-white/45">{sizes[index]}</span>}
                <Check className={cn("h-4 w-4", v.id === current.id ? "text-white" : "invisible")} strokeWidth={2.5} />
              </button>
            ))}
          </motion.div>
        )}
      </AnimatePresence>
    </div>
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
