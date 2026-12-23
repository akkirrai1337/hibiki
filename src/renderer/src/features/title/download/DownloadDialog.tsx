import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { useTranslation } from "react-i18next";
import { roughSize, streamSizeQuery } from "@/lib/streamSize";
import { Captions, Download } from "lucide-react";
import { CloudflareCheckButton, useCloudflareText } from "@/components/CloudflareCheck";
import { GroupDropdown } from "@/components/GroupDropdown";
import { SelectDropdown } from "@/components/SelectDropdown";
import { isGenericDubTitle } from "@/lib/dubTitle";
import { cn } from "@/lib/cn";
import { useNetworkPrefsStore } from "@/stores/networkPrefsStore";
import { isCellular } from "@/lib/connectionQuality";
import type { Episode, PlaybackGroup } from "@shared/types";
import { startDownloads, useDownloadOptions } from "./useDownloadOptions";
import { Modal } from "../Modal";
import { episodeRanges } from "./episodeRanges";

// Lets the user pick a translation/dub and quality before a download actually starts, instead of
// silently grabbing whatever selectPlayerLink (see main/ipc/downloads.ts) would've picked on its
// own - which was always "the best available", with no way to deliberately ask for something
// smaller/cheaper on a slow connection or limited disk space.
/**
 * One episode, or - with `episode` null - the whole title in the chosen dub (sites often list each
 * season as a title of its own, so a title is the season). The whole title is every episode not
 * yet downloaded, or only the unwatched ones, queued oldest first with the quality and player
 * picked here; the qualities offered are the first such episode's, and an episode without that
 * exact one falls back to its best (downloads.ts's selectPlayerLink).
 */
const PILL = "inline-flex h-9 items-center gap-1.5 rounded-full border px-4 text-sm font-semibold transition-colors";
const PILL_ON = "border-white bg-white text-black";
const PILL_OFF = "border-white/15 bg-white/[.07] text-white/80 hover:bg-white/[.14] hover:text-white";
const QUALITY_PILLS_MAX = 6;


export function DownloadDialog({
  sourceId, animeId, animeTitle, posterUrl, episode, picked, groups, defaultGroupId, downloadedIds, watchedIds, onClose, onStarted,
}: {
  sourceId: string; animeId: string; animeTitle: string; posterUrl: string | null; episode: Episode | null;
  // The episodes picked on the grid: of the dub on screen, so there is no dub to choose here.
  picked: Episode[] | null;
  groups: PlaybackGroup[]; defaultGroupId: string;
  downloadedIds: ReadonlySet<string>; watchedIds: ReadonlySet<string>; onClose: () => void; onStarted: () => void;
}) {
  const { t } = useTranslation();
  const [groupId, setGroupId] = useState(defaultGroupId);
  const [variantId, setVariantId] = useState<string | null>(null);
  const [onlyUnwatched, setOnlyUnwatched] = useState(true);

  const missing = episode || picked ? [] : [...(groups.find((group) => group.id === groupId)?.episodes ?? [])].filter((ep) => !downloadedIds.has(ep.id)).sort((a, b) => a.number - b.number);
  const unwatched = missing.filter((ep) => !watchedIds.has(ep.id));
  // A choice only when it changes something: some of what is left watched, some not.
  const offerUnwatched = unwatched.length > 0 && unwatched.length < missing.length;
  const targets = episode ? [episode] : picked ? picked : offerUnwatched && onlyUnwatched ? unwatched : missing;
  const probe = targets[0] ?? null;

  const { linksQuery, variants, preferred, fallbackLink, unsupported } = useDownloadOptions({ sourceId, animeId, groupId, probe });
  const linkCheckText = useCloudflareText(linksQuery.error);
  const variantOptions = variants.map(({ id, label, badge }) => ({ id, label, badge }));
  const selected = variants.find((variant) => variant.id === variantId) ?? preferred;
  const selectedLink = selected?.link ?? fallbackLink;
  const subtitleNames = Array.from(new Set((selectedLink?.subtitles ?? []).map((track) => track.label ?? track.language ?? "?")));
  const labelOf = (ep: Episode) => ep.title || t("detail.episodeFallback", { number: ep.number });

  const size = useQuery(streamSizeQuery(linksQuery.isSuccess ? selectedLink : null)).data;
  const sizeText = size ? [
    roughSize(size),
    ...(targets.length > 1 ? [t("detail.downloadDialog.sizeAll", { size: roughSize(size * targets.length), count: targets.length })] : []),
  ].join(" · ") : null;

  // "Downloads only on Wi-Fi" (Settings > Network): on mobile data they wait for it, unless started
  // right away with the button beside.
  const onMobileData = useNetworkPrefsStore((s) => s.wifiOnlyDownloads) && isCellular();
  const askNetwork = onMobileData && probe !== null;

  const onConfirm = (event: React.MouseEvent<HTMLButtonElement>, anyNetwork = false) => {
    startDownloads({ sourceId, animeId, groupId, animeTitle, posterUrl, episodes: targets, variant: selected, from: event.currentTarget.getBoundingClientRect(), anyNetwork, t });
    onStarted();
    onClose();
  };

  return (
    <Modal onDismiss={onClose} className="dark max-w-md border-white/10 bg-zinc-900/90 p-6 text-text backdrop-blur-xl">
      {/* Like the header: the poster, the title, and what is about to be saved. */}
      <div className="flex gap-4 pr-6">
        {posterUrl && <img src={posterUrl} alt="" className="aspect-2/3 w-16 shrink-0 rounded-lg object-cover shadow-[0_8px_24px_rgba(0,0,0,.5)]" />}
        <div className="flex min-w-0 flex-col justify-center">
          <p className="text-[11px] font-semibold uppercase tracking-[.14em] text-text/55">{t("detail.downloadDialog.eyebrow")}</p>
          <h2 className="mt-1 line-clamp-2 text-lg font-bold leading-snug tracking-[-.01em] text-text">{animeTitle}</h2>
          {probe && <p className="mt-1 truncate text-sm text-text/70">
            {[
              targets.length === 1 ? labelOf(probe) : t("detail.downloadDialog.episodeSummary", { list: episodeRanges(targets) }),
              groups.length > 1 || !isGenericDubTitle(groups.find((group) => group.id === groupId)?.title ?? "") ? groups.find((group) => group.id === groupId)?.title : null,
            ].filter(Boolean).join(" · ")}
          </p>}
        </div>
      </div>

      {groups.length > 1 && !picked && (
        <div className="mt-5">
          <p className="mb-2 text-[11px] font-semibold uppercase tracking-[.14em] text-text/55">{t("detail.downloadDialog.translation")}</p>
          <GroupDropdown groups={groups} activeGroupId={groupId} onSelect={(id) => { setGroupId(id); setVariantId(null); }} />
        </div>
      )}

      {!episode && offerUnwatched && (
        <div className="mt-5">
          <p className="mb-2 text-[11px] font-semibold uppercase tracking-[.14em] text-text/55">{t("detail.downloadDialog.episodes")}</p>
          <div className="flex flex-wrap gap-2">
            {([[true, unwatched.length, "unwatched"], [false, missing.length, "all"]] as const).map(([value, count, key]) => (
              <button key={key} onClick={() => { setOnlyUnwatched(value); setVariantId(null); }} className={cn(PILL, onlyUnwatched === value ? PILL_ON : PILL_OFF)}>
                {t(`detail.downloadDialog.${key}`)} <span className="tabular-nums opacity-60">{count}</span>
              </button>
            ))}
          </div>
        </div>
      )}

      {!probe ? (
        <p className="mt-5 text-sm text-muted">{t("detail.downloadDialog.allDownloaded")}</p>
      ) : <div className="mt-5">
        <p className="mb-2 text-[11px] font-semibold uppercase tracking-[.14em] text-text/55">{t("detail.downloadDialog.quality")}</p>
        {linksQuery.isLoading ? (
          <div className="flex gap-2">{[0, 1, 2].map((i) => <span key={i} className="h-9 w-20 animate-pulse rounded-full bg-white/[.07]" />)}</div>
        ) : linksQuery.isError ? (
          <div className="text-sm text-rose-400">
            <p>{linkCheckText ?? t("common.loadFailed", { message: (linksQuery.error as Error).message })}</p>
            <CloudflareCheckButton error={linksQuery.error} className="mt-1.5 font-semibold underline underline-offset-2" />
          </div>
        ) : unsupported ? (
          <p className="text-sm text-rose-400">{t("detail.episodeMenu.downloadUnsupported")}</p>
        ) : variants.length === 0 ? (
          <p className="text-sm text-muted">{t("detail.downloadDialog.qualityUnknown")}</p>
        ) : variants.length <= QUALITY_PILLS_MAX ? (
          // A handful fit as buttons, one press each; more (a dub in every quality) go in a list.
          <div className="flex flex-wrap gap-2">
            {variantOptions.map((option) => (
              <button key={option.id} onClick={() => setVariantId(option.id)} className={cn(PILL, (selected?.id ?? "") === option.id ? PILL_ON : PILL_OFF)}>
                {option.label}
                {option.badge && <span className="text-[11px] font-medium opacity-60">{option.badge}</span>}
              </button>
            ))}
          </div>
        ) : (
          <SelectDropdown options={variantOptions} value={selected?.id ?? ""} onChange={setVariantId} placeholder={t("detail.downloadDialog.quality")} />
        )}
        {sizeText && <p className="mt-3 text-xs tabular-nums text-muted">{sizeText}</p>}
        {linksQuery.isSuccess && !unsupported && subtitleNames.length > 0 && (
          <p className="mt-3 flex items-start gap-1.5 text-xs leading-relaxed text-muted">
            <Captions className="mt-px h-3.5 w-3.5 shrink-0" strokeWidth={2} />
            {t("detail.downloadDialog.subtitles", { list: subtitleNames.join(", ") })}
          </p>
        )}
      </div>}

      {askNetwork && (
        <p className="mt-5 rounded-xl bg-white/5 px-3.5 py-2.5 text-xs leading-relaxed text-muted">{t("detail.downloadDialog.mobileData")}</p>
      )}

      <div className="mt-6 flex flex-wrap justify-end gap-2">
        {/* On mobile data the choice is between the two downloads, half the row each (one under the
            other where a language's words do not fit); the window's own cross is the way out. */}
        {!askNetwork && <button onClick={onClose} className="h-11 rounded-full border border-white/15 bg-white/[.07] px-5 text-sm font-semibold text-white/85 transition-colors hover:bg-white/[.14] hover:text-white">{t("common.cancel")}</button>}
        {askNetwork && <button
          onClick={(event) => onConfirm(event, true)}
          disabled={!linksQuery.isSuccess || unsupported}
          className="h-11 min-w-max flex-1 whitespace-nowrap rounded-full border border-white/15 bg-white/[.07] px-4 text-sm font-semibold text-white/85 transition-colors hover:bg-white/[.14] hover:text-white disabled:opacity-40"
        >
          {t("detail.downloadDialog.downloadNow")}
        </button>}
        {probe && <button
          onClick={(event) => onConfirm(event)}
          disabled={!linksQuery.isSuccess || unsupported}
          className={cn("flex h-11 items-center justify-center gap-2 whitespace-nowrap rounded-full bg-white text-sm font-bold text-black transition-opacity hover:opacity-90 disabled:opacity-40", askNetwork ? "min-w-max flex-1 px-4" : "px-6")}
        >
          {!askNetwork && <Download className="h-4 w-4" strokeWidth={2.25} />}
          {askNetwork ? t("detail.downloadDialog.waitForWifi") : episode ? t("detail.episodeMenu.download") : t("detail.downloadDialog.downloadCount", { count: targets.length })}
        </button>}
      </div>
    </Modal>
  );
}
