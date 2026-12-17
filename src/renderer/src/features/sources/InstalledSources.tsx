// The installed sources, as one panel of rows: picking a row makes it the source the app browses,
// an update waits at the row's end, and the gear opens everything else about it.
import { useTranslation } from "react-i18next";
import { Check, Loader2, RefreshCw, Settings2 } from "lucide-react";
import { cn } from "@/lib/cn";
import type { MarketplaceExtension } from "@shared/types";
import { sourceLanguageText } from "./language";
import { SectionHeader, SourceIcon } from "./parts";

export function InstalledSources({
  sources,
  updateIds,
  installedVersions,
  builtInIds,
  installingIds,
  installErrors,
  activeSourceId,
  emptyText,
  onSelect,
  onManage,
  onUpdate,
  onUpdateAll,
  updateAllInProgress,
}: {
  /** Those with an update first. */
  sources: MarketplaceExtension[];
  updateIds: Set<string>;
  installedVersions: Map<string, string>;
  builtInIds: Set<string>;
  installingIds: Set<string>;
  installErrors: Record<string, string>;
  activeSourceId: string | null;
  /** Said in place of the panel when there are no rows. */
  emptyText: string;
  onSelect: (id: string) => void;
  onManage: (id: string) => void;
  onUpdate: (extension: MarketplaceExtension) => void;
  onUpdateAll: () => void;
  updateAllInProgress: boolean;
}) {
  const { t } = useTranslation();
  return (
    <section>
      <SectionHeader
        title={t("sources.installedSection", { count: sources.length })}
        action={updateIds.size > 1 && (
          <button
            onClick={onUpdateAll}
            disabled={updateAllInProgress}
            className="flex h-8 items-center gap-1.5 rounded-lg px-2.5 text-xs font-bold text-accent-text transition-colors hover:bg-accent/10 disabled:cursor-wait disabled:opacity-60"
          >
            <RefreshCw className={cn("h-3.5 w-3.5", updateAllInProgress && "animate-spin")} strokeWidth={2} />
            {t("sources.updateAll")}
          </button>
        )}
      />
      {sources.length === 0 ? (
        <p className="rounded-xl border border-dashed border-border px-4 py-8 text-center text-sm text-muted">{emptyText}</p>
      ) : (
        <div className="divide-y divide-text/6 overflow-hidden rounded-xl border border-border bg-text/2.5">
          {sources.map((extension) => (
            <InstalledRow
              key={extension.id}
              extension={extension}
              installedVersion={installedVersions.get(extension.id) ?? ""}
              update={updateIds.has(extension.id)}
              builtIn={builtInIds.has(extension.id)}
              installing={installingIds.has(extension.id)}
              error={installErrors[extension.id]}
              active={extension.id === activeSourceId}
              onSelect={() => onSelect(extension.id)}
              onManage={() => onManage(extension.id)}
              onUpdate={() => onUpdate(extension)}
            />
          ))}
        </div>
      )}
    </section>
  );
}

function InstalledRow({ extension, installedVersion, update, builtIn, installing, error, active, onSelect, onManage, onUpdate }: {
  extension: MarketplaceExtension;
  installedVersion: string;
  update: boolean;
  builtIn: boolean;
  installing: boolean;
  error?: string;
  active: boolean;
  onSelect: () => void;
  onManage: () => void;
  onUpdate: () => void;
}) {
  const { t } = useTranslation();
  const language = sourceLanguageText(t, extension.lang);
  // A built-in source is updated with the app, so it has no version of its own to show.
  const version = builtIn ? t("onboarding.sources.builtIn") : installedVersion;
  return (
    <div className={cn("flex items-center gap-3 px-4 py-3 transition-colors mobile:px-3", active ? "bg-accent/6" : "hover:bg-text/3")}>
      <button
        onClick={onSelect}
        disabled={installing}
        aria-pressed={active}
        className="flex min-w-0 flex-1 items-center gap-3 text-left"
      >
        <SourceIcon url={extension.iconUrl} />
        <span className="min-w-0 flex-1">
          <span className="flex items-center gap-1.5">
            <span className="select-text truncate text-sm font-bold text-text">{extension.name}</span>
            {active && <Check aria-hidden className="h-4 w-4 shrink-0 text-accent-text" strokeWidth={2.5} />}
          </span>
          <span className="mt-0.5 block truncate text-xs text-muted">
            {[language, version].filter(Boolean).join(" · ")}
            {update && <span className="font-semibold text-accent-text"> → {extension.version}</span>}
            {extension.isNsfw && <span className="font-bold text-rose-400"> · {t("sources.nsfwBadge")}</span>}
          </span>
          {error && !installing && <span title={error} className="mt-0.5 block truncate text-xs text-rose-400">{t("onboarding.sources.installFailed")}</span>}
        </span>
      </button>
      {update && (
        <button
          onClick={onUpdate}
          disabled={installing}
          className="flex h-8 shrink-0 items-center gap-1.5 rounded-lg bg-text/[.07] px-3 text-xs font-bold text-text transition-colors hover:bg-text/13 disabled:opacity-60"
        >
          {installing && <Loader2 aria-hidden className="h-3.5 w-3.5 animate-spin" />}
          {t("sources.update")}
        </button>
      )}
      <button
        onClick={onManage}
        disabled={installing}
        aria-label={t("sources.manage")}
        title={t("sources.manage")}
        className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg text-muted transition-colors hover:bg-text/6 hover:text-text disabled:opacity-50"
      >
        <Settings2 className="h-4 w-4" strokeWidth={2} />
      </button>
    </div>
  );
}
