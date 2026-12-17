// Every source the repositories offer that is not installed yet, one flat list narrowed by the
// language and search above it, each with its own Install button.
import { useCallback, useEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { Loader2, RefreshCw } from "lucide-react";
import { isMobile } from "@/lib/mobile";
import type { MarketplaceExtension } from "@shared/types";
import { sourceLanguageText } from "./language";
import { SectionHeader, SourceIcon } from "./parts";

const ROW_STYLE: React.CSSProperties = { contentVisibility: "auto", containIntrinsicSize: "auto 66px" };

export function AvailableSources({ sources, loading, failedRepositories, installingIds, installErrors, onInstall, onRetry }: {
  sources: MarketplaceExtension[];
  loading: boolean;
  failedRepositories: number;
  installingIds: Set<string>;
  installErrors: Record<string, string>;
  onInstall: (extension: MarketplaceExtension) => void;
  onRetry: () => void;
}) {
  const { t } = useTranslation();
  const { shown, sentinel } = useProgressiveList(sources.length);
  return (
    <section>
      <SectionHeader title={t("sources.availableSection", { count: sources.length })} />
      {loading && sources.length === 0 ? (
        <div role="status" className="flex items-center justify-center gap-2 rounded-xl border border-border px-4 py-10 text-sm text-muted">
          <Loader2 className="h-4 w-4 animate-spin" strokeWidth={2} />
          {t("onboarding.sources.loading")}
        </div>
      ) : sources.length === 0 ? (
        <p role="status" className="rounded-xl border border-dashed border-border px-4 py-8 text-center text-sm text-muted">{t("onboarding.sources.nothing")}</p>
      ) : (
        <div className="grid grid-cols-1 gap-2 lg:grid-cols-2">
          {sources.slice(0, shown).map((extension) => (
            <AvailableRow
              key={extension.id}
              extension={extension}
              installing={installingIds.has(extension.id)}
              error={installErrors[extension.id]}
              onInstall={() => onInstall(extension)}
            />
          ))}
        </div>
      )}
      {/* Keyed by the count: a fresh node is observed afresh, so a sentinel still in view asks again. */}
      {shown < sources.length && <div key={shown} ref={sentinel} className="h-24" />}
      {failedRepositories > 0 && !loading && (
        <button onClick={onRetry} className="mt-3 flex items-center gap-1.5 text-xs font-semibold text-muted transition-colors hover:text-text">
          <RefreshCw className="h-3.5 w-3.5" strokeWidth={2} />
          {t("onboarding.sources.someFailed")}
        </button>
      )}
    </section>
  );
}

function AvailableRow({ extension, installing, error, onInstall }: {
  extension: MarketplaceExtension;
  installing: boolean;
  error?: string;
  onInstall: () => void;
}) {
  const { t } = useTranslation();
  return (
    <article style={ROW_STYLE} className="min-w-0 rounded-xl border border-border bg-text/2.5 px-3 py-2.5">
      <div className="flex items-center gap-3">
        <SourceIcon url={extension.iconUrl} />
        <div className="min-w-0 flex-1">
          <h3 className="select-text truncate text-sm font-bold leading-tight text-text">{extension.name}</h3>
          <p className="mt-0.5 truncate text-xs text-muted">
            {sourceLanguageText(t, extension.lang)}
            {extension.isNsfw && <span className="font-bold text-rose-400"> · {t("sources.nsfwBadge")}</span>}
          </p>
        </div>
        <button
          onClick={onInstall}
          disabled={installing}
          className="flex h-8 shrink-0 items-center gap-1.5 rounded-lg bg-text/[.07] px-3 text-xs font-bold text-text transition-colors hover:bg-text/13 disabled:opacity-50 mobile:rounded-full"
        >
          {installing && <Loader2 aria-hidden className="h-3.5 w-3.5 shrink-0 animate-spin" />}
          {installing ? t("onboarding.sources.installing") : error ? t("onboarding.sources.retry") : t("sources.install")}
        </button>
      </div>
      {/* The reason in plain words; the exception itself stays one hover away for a bug report. */}
      {error && !installing && <p role="alert" title={error} className="mt-1.5 pl-[52px] text-xs text-rose-400">{t("onboarding.sources.installFailed")}</p>}
    </article>
  );
}

const PROGRESSIVE_CHUNK = 24;

/**
 * On the phone, how many of a long list to render: a first screenful, then another chunk each time the
 * sentinel under them comes near the viewport. Rendering every source of every repository at once
 * (hundreds of rows) held up entering the page by a sixth of a second. Desktop renders all.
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
