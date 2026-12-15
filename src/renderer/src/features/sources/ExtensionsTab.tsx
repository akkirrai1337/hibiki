// The sources page's Extensions tab: installed and available sources, listed a chunk at a time.
import { useCallback, useEffect, useRef, useState } from "react";
import { isMobile } from "@/lib/mobile";
import { useTranslation } from "react-i18next";
import { AnimatePresence } from "motion/react";
import { RefreshCw } from "lucide-react";
import { cn } from "@/lib/cn";
import type { MarketplaceExtension } from "@shared/types";
import { ExtensionCard } from "./ExtensionCard";
import { CenteredMessage } from "./parts";

function SectionHeader({ title, action }: { title: string; action?: React.ReactNode }) {
  return (
    <div className="mb-2 mt-6 flex items-center justify-between first:mt-0">
      <h2 className="text-sm font-bold text-text">{title}</h2>
      {action}
    </div>
  );
}

export function ExtensionsTab({
  state,
  errorMessage,
  onRetry,
  updateAvailable,
  upToDate,
  available,
  isEmpty,
  emptyText,
  installedVersions,
  installingIds,
  installErrors,
  activeSourceId,
  onInstall,
  onOpenSettings,
  sourcesWithSettings,
  onUpdateAll,
  updateAllInProgress,
  onUninstall,
  onSelect,
}: {
  state: "loading" | "error" | "loaded";
  errorMessage: string;
  onRetry: () => void;
  updateAvailable: MarketplaceExtension[];
  upToDate: MarketplaceExtension[];
  available: MarketplaceExtension[];
  isEmpty: boolean;
  /** What to say when there is nothing to list at all, rather than nothing matching the search. */
  emptyText?: string;
  installedVersions: Map<string, string>;
  installingIds: Set<string>;
  installErrors: Record<string, string>;
  activeSourceId: string | null;
  onInstall: (extension: MarketplaceExtension) => void;
  onUpdateAll: () => void;
  updateAllInProgress: boolean;
  onUninstall: (id: string) => void;
  onOpenSettings: (id: string) => void;
  /** Ids whose installed manifest declares any settings - the marketplace entries these cards are
   * built from carry no settings of their own. */
  sourcesWithSettings: Set<string>;
  onSelect: (id: string) => void;
}) {
  const { t } = useTranslation();
  const { shown: availableShown, sentinel } = useProgressiveList(available.length);
  if (state === "loading") return <CenteredMessage text={t("sources.repositoryLoading")} />;
  if (state === "error") return <CenteredMessage text={t("sources.repositoryError")} detail={errorMessage} onRetry={onRetry} />;
  if (isEmpty) return <CenteredMessage text={emptyText ?? t("sources.noResults")} />;

  return (
    <div className="max-w-[1400px]">
      {updateAvailable.length > 0 && (
        <>
          <SectionHeader
            title={t("sources.updatesSection")}
            action={<button onClick={onUpdateAll} disabled={updateAllInProgress} className={cn("flex items-center gap-1.5 rounded-lg border border-border px-3 py-1.5 text-xs font-semibold text-text/80 transition-colors", updateAllInProgress ? "cursor-wait opacity-60" : "hover:bg-text/[.06]")}><RefreshCw className={cn("h-3.5 w-3.5", updateAllInProgress && "animate-spin")} strokeWidth={2} />{t("sources.updateAll")}</button>}
          />
          <div className="grid grid-cols-[repeat(auto-fit,minmax(320px,1fr))] gap-3">
            <AnimatePresence initial={false}>
              {updateAvailable.map((extension) => (
                <ExtensionCard key={extension.id} extension={extension} installedVersion={installedVersions.get(extension.id) ?? null} updateAvailable installing={installingIds.has(extension.id)} errorMessage={installErrors[extension.id]} selected={extension.id === activeSourceId} onInstall={() => onInstall(extension)} onUninstall={() => onUninstall(extension.id)} onOpenSettings={() => onOpenSettings(extension.id)} hasSettings={sourcesWithSettings.has(extension.id)} onSelect={() => onSelect(extension.id)} />
              ))}
            </AnimatePresence>
          </div>
        </>
      )}
      {upToDate.length > 0 && (
        <>
          <SectionHeader title={t("sources.installedSection", { count: upToDate.length })} />
          <div className="grid grid-cols-[repeat(auto-fit,minmax(320px,1fr))] gap-3">
            <AnimatePresence initial={false}>
              {upToDate.map((extension) => (
                <ExtensionCard key={extension.id} extension={extension} installedVersion={installedVersions.get(extension.id) ?? null} updateAvailable={false} installing={installingIds.has(extension.id)} errorMessage={installErrors[extension.id]} selected={extension.id === activeSourceId} onInstall={() => onInstall(extension)} onUninstall={() => onUninstall(extension.id)} onOpenSettings={() => onOpenSettings(extension.id)} hasSettings={sourcesWithSettings.has(extension.id)} onSelect={() => onSelect(extension.id)} />
              ))}
            </AnimatePresence>
          </div>
        </>
      )}
      {available.length > 0 && (
        <>
          <SectionHeader title={t("sources.availableSection", { count: available.length })} />
          <div className="grid grid-cols-[repeat(auto-fit,minmax(320px,1fr))] gap-3">
            <AnimatePresence initial={false}>
              {available.slice(0, availableShown).map((extension) => (
                <ExtensionCard key={extension.id} extension={extension} installedVersion={null} installing={installingIds.has(extension.id)} errorMessage={installErrors[extension.id]} selected={false} onInstall={() => onInstall(extension)} onUninstall={() => onUninstall(extension.id)} onOpenSettings={() => onOpenSettings(extension.id)} hasSettings={sourcesWithSettings.has(extension.id)} onSelect={() => onSelect(extension.id)} />
              ))}
            </AnimatePresence>
          </div>
          {/* Keyed by the count: a fresh node is observed afresh, so a sentinel still in view asks again. */}
          {availableShown < available.length && <div key={availableShown} ref={sentinel} className="h-24" />}
        </>
      )}
    </div>
  );
}

const PROGRESSIVE_CHUNK = 24;

/**
 * On the phone, how many of a long list to render: a first screenful, then another chunk each time the
 * sentinel under them comes near the viewport. Rendering every source of every repository at once
 * (hundreds of cards) held up entering the page by a sixth of a second. Desktop renders all.
 */
function useProgressiveList(total: number): { shown: number; sentinel: (node: HTMLDivElement | null) => void } {
  const [shown, setShown] = useState(isMobile ? PROGRESSIVE_CHUNK : Infinity);
  const observer = useRef<IntersectionObserver | null>(null);
  const sentinel = useCallback((node: HTMLDivElement | null) => {
    observer.current?.disconnect();
    if (!node) return;
    observer.current = new IntersectionObserver(
      (entries) => {
        if (entries.some((entry) => entry.isIntersecting)) setShown((count) => count + PROGRESSIVE_CHUNK);
      },
      { rootMargin: "800px 0px" },
    );
    observer.current.observe(node);
  }, []);
  useEffect(() => () => observer.current?.disconnect(), []);
  return { shown: Math.min(shown, total), sentinel };
}
