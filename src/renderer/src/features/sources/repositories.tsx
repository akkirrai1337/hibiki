// The sources page's repositories window and its add/remove dialogs.
import { useState } from "react";
import { useTranslation } from "react-i18next";
import type { TFunction } from "i18next";
import { Check, Globe, Copy, ExternalLink, Package, Plus, Trash2 } from "lucide-react";
import { cn } from "@/lib/cn";
import { Modal } from "@/components/Modal";
import { DialogObjectCard, DialogTitle } from "@/components/dialogParts";
import type { RepositoryFetchResult } from "@shared/types";
import { BUILT_IN_REPOSITORY, builtInRepository } from "@shared/builtInSources";

export function repositoryDisplayName(url: string): string {
  const match = url.match(/^https?:\/\/raw\.githubusercontent\.com\/([^/]+)\/([^/]+)\//);
  return match ? `${match[1]}/${match[2]}` : url;
}

/** A repository's name on screen, the built-in sources' one included. */
export function repositoryTitle(t: TFunction, url: string): string {
  return url === BUILT_IN_REPOSITORY ? t("sources.builtInRepository") : repositoryDisplayName(url);
}

/**
 * The repositories the sources come from, in a window: the built-in one, then those added, each with
 * how many sources it lists. Their sources are all in the list on the screen itself; this is only
 * where repositories are added and removed.
 */
export function RepositoriesDialog({ urls, resultByUrl, onAdd, onRemove, onClose }: {
  urls: string[];
  resultByUrl: Map<string, RepositoryFetchResult>;
  onAdd: () => void;
  onRemove: (url: string) => void;
  onClose: () => void;
}) {
  const { t } = useTranslation();
  return (
    <Modal onDismiss={onClose} wide>
      <h2 className="text-base font-bold text-text">{t("sources.repositoriesTitle")}</h2>
      <div className="mt-4 divide-y divide-text/6 overflow-hidden rounded-xl border border-border bg-text/2.5">
        <RepositoryRow icon={Package} title={repositoryTitle(t, BUILT_IN_REPOSITORY)} status={repositoryStatusText(t, builtInRepository)} />
        {urls.map((url) => {
          const result = resultByUrl.get(url);
          return (
            <RepositoryRow
              key={url}
              icon={Globe}
              title={repositoryDisplayName(url)}
              status={repositoryStatusText(t, result)}
              failed={!!result && !result.ok}
              actions={<RepositoryActions url={url} onRemove={() => onRemove(url)} />}
            />
          );
        })}
      </div>
      <div className="mt-5 flex justify-end">
        <button onClick={onAdd} className="flex items-center gap-1.5 rounded-lg bg-text px-3.5 py-2 text-sm font-bold text-bg transition-opacity hover:opacity-90">
          <Plus className="h-4 w-4" strokeWidth={2.25} />
          {t("sources.repositoriesAdd")}
        </button>
      </div>
    </Modal>
  );
}

/** The repository's one-line status: still loading, how many sources it lists, or why it failed. */
function repositoryStatusText(t: TFunction, result: RepositoryFetchResult | undefined): string {
  return !result
    ? t("sources.repositoryLoading")
    : result.ok
      ? t("sources.repositoriesExtensionCount", { count: result.extensions.filter((e) => e.type === "source").length })
      : result.error;
}

function RepositoryRow({ icon: Icon, title, status, failed, actions }: { icon: typeof Globe; title: string; status: string; failed?: boolean; actions?: React.ReactNode }) {
  return (
    <div className="flex items-center gap-3 px-4 py-3 mobile:px-3">
      <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-text/6">
        <Icon className="h-4 w-4 text-muted" strokeWidth={1.75} />
      </div>
      <div className="min-w-0 flex-1">
        <p className="select-text truncate text-sm font-bold text-text">{title}</p>
        <p title={status} className={cn("mt-0.5 truncate text-xs", failed ? "text-rose-400" : "text-muted")}>{status}</p>
      </div>
      {actions}
    </div>
  );
}

function RepositoryActions({ url, onRemove }: { url: string; onRemove: () => void }) {
  const { t } = useTranslation();
  const [copied, setCopied] = useState(false);
  const button = "flex h-8 w-8 items-center justify-center rounded-lg text-muted transition-colors hover:bg-text/6 hover:text-text";
  return (
    <div className="flex shrink-0 items-center">
      <a href={url} target="_blank" rel="noreferrer" title={t("sources.openInBrowser")} aria-label={t("sources.openInBrowser")} className={button}>
        <ExternalLink className="h-4 w-4" strokeWidth={2} />
      </a>
      <button
        onClick={() => { void navigator.clipboard.writeText(url); setCopied(true); setTimeout(() => setCopied(false), 1500); }}
        title={t("sources.copyUrl")}
        aria-label={t("sources.copyUrl")}
        className={button}
      >
        {copied ? <Check className="h-4 w-4 text-accent-text" strokeWidth={2} /> : <Copy className="h-4 w-4" strokeWidth={2} />}
      </button>
      <button onClick={onRemove} title={t("sources.repositoriesRemove")} aria-label={t("sources.repositoriesRemove")} className={cn(button, "hover:bg-rose-400/10 hover:text-rose-400")}>
        <Trash2 className="h-4 w-4" strokeWidth={2} />
      </button>
    </div>
  );
}

export function AddRepositoryDialog({ onAdd, onClose }: { onAdd: (url: string) => Promise<string | null>; onClose: () => void }) {
  const { t } = useTranslation();
  const [url, setUrl] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [validating, setValidating] = useState(false);
  // A repository's sources run inside the app with everything the app can reach - its data, the
  // sign-ins of other sources, on the phone native code (APK sources) - so adding one is a decision
  // about trust, asked as one before anything is fetched from it.
  const [confirming, setConfirming] = useState(false);

  const submit = async () => {
    const trimmed = url.trim();
    if (!trimmed) return;
    if (!confirming) {
      setConfirming(true);
      return;
    }
    setValidating(true);
    const validationError = await onAdd(trimmed);
    setValidating(false);
    if (validationError) {
      setError(validationError);
      setConfirming(false);
    } else onClose();
  };

  if (confirming) {
    return (
      <Modal onDismiss={onClose}>
        <h2 className="text-base font-bold text-text">{t("sources.repositoriesTrustTitle")}</h2>
        <p className="mt-2 select-text break-all text-sm font-semibold text-text/80">{repositoryDisplayName(url.trim())}</p>
        <p className="mt-2 text-sm leading-relaxed text-muted">{t("sources.repositoriesTrustMessage")}</p>
        <div className="mt-5 flex justify-end gap-2">
          <button onClick={() => setConfirming(false)} disabled={validating} className="rounded-lg px-3.5 py-2 text-sm font-semibold text-muted transition-colors hover:bg-text/6 disabled:opacity-50">{t("common.cancel")}</button>
          <button onClick={submit} disabled={validating} className="rounded-lg bg-text px-3.5 py-2 text-sm font-bold text-bg transition-opacity hover:opacity-90 disabled:opacity-50">{t("sources.repositoriesTrustConfirm")}</button>
        </div>
      </Modal>
    );
  }

  return (
    <Modal onDismiss={onClose}>
      <h2 className="text-base font-bold text-text">{t("sources.repositoriesAdd")}</h2>
      <input
        autoFocus
        value={url}
        onChange={(e) => { setUrl(e.target.value); setError(null); }}
        placeholder={t("sources.repositoriesAddHint")}
        disabled={validating}
        onKeyDown={(e) => e.key === "Enter" && submit()}
        className="mt-4 h-10 w-full rounded-lg bg-text/6 px-3 text-sm text-text placeholder:text-muted outline-hidden ring-1 ring-transparent focus:ring-accent/50 disabled:opacity-50"
      />
      {error && <p className="mt-2 select-text text-xs text-rose-400">{error}</p>}
      <div className="mt-5 flex justify-end gap-2">
        <button onClick={onClose} disabled={validating} className="rounded-lg px-3.5 py-2 text-sm font-semibold text-muted transition-colors hover:bg-text/6 disabled:opacity-50">{t("common.cancel")}</button>
        <button onClick={submit} disabled={validating || !url.trim()} className="rounded-lg bg-text px-3.5 py-2 text-sm font-bold text-bg transition-opacity hover:opacity-90 disabled:opacity-50">{t("common.save")}</button>
      </div>
    </Modal>
  );
}

export function RemoveRepositoryDialog({ url, result, onConfirm, onDismiss }: { url: string; result: RepositoryFetchResult | undefined; onConfirm: () => void; onDismiss: () => void }) {
  const { t } = useTranslation();
  return (
    <Modal onDismiss={onDismiss}>
      <DialogTitle icon={Trash2} tone="danger">{t("sources.repositoriesRemoveConfirmTitle")}</DialogTitle>
      <DialogObjectCard icon={Globe} title={repositoryDisplayName(url)} subtitle={repositoryStatusText(t, result)} className="mt-4" />
      <p className="mt-3 select-text text-sm leading-relaxed text-muted">{t("sources.repositoriesRemoveConfirmNote")}</p>
      <div className="mt-5 flex justify-end gap-2">
        <button onClick={onDismiss} className="rounded-lg px-3.5 py-2 text-sm font-semibold text-muted transition-colors hover:bg-text/6">{t("common.cancel")}</button>
        <button onClick={onConfirm} className="rounded-lg bg-rose-500 px-3.5 py-2 text-sm font-bold text-text transition-opacity hover:opacity-90">{t("sources.repositoriesRemove")}</button>
      </div>
    </Modal>
  );
}
