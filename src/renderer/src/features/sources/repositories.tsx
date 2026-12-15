// The sources page's Repositories tab and its add/remove dialogs.
import { useState } from "react";
import { useTranslation } from "react-i18next";
import type { TFunction } from "i18next";
import { AnimatePresence, motion } from "motion/react";
import { Check, Globe, Copy, Package, Trash2, ChevronRight } from "lucide-react";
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

export function RepositoriesTab({
  urls,
  resultByUrl,
  onOpen,
  onRemove,
}: {
  urls: string[];
  resultByUrl: Map<string, RepositoryFetchResult>;
  onOpen: (url: string) => void;
  onRemove: (url: string) => void;
}) {
  return (
    <div className="flex max-w-2xl flex-col gap-2">
      <BuiltInRepositoryCard onOpen={() => onOpen(BUILT_IN_REPOSITORY)} />
      <AnimatePresence initial={false}>
        {urls.map((url) => (
          <RepositoryCard key={url} url={url} result={resultByUrl.get(url)} onOpen={() => onOpen(url)} onRemove={() => onRemove(url)} />
        ))}
      </AnimatePresence>
    </div>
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

/** The sources that come with the app: opened like any repository, with no address to copy and nothing to remove. */
function BuiltInRepositoryCard({ onOpen }: { onOpen: () => void }) {
  const { t } = useTranslation();
  return (
    <button onClick={onOpen} className="flex items-start gap-3 rounded-2xl border border-border bg-text/[.03] p-4 text-left transition-colors hover:border-accent/40 hover:bg-text/[.05]">
      <Package className="mt-0.5 h-5 w-5 shrink-0 text-muted" strokeWidth={1.75} />
      <div className="min-w-0 flex-1">
        <p className="truncate text-sm font-bold text-text">{repositoryTitle(t, BUILT_IN_REPOSITORY)}</p>
        <p className="mt-0.5 text-xs text-muted">{repositoryStatusText(t, builtInRepository)}</p>
      </div>
      <ChevronRight className="mt-0.5 h-5 w-5 shrink-0 text-muted" strokeWidth={1.75} />
    </button>
  );
}

function RepositoryCard({ url, result, onOpen, onRemove }: { url: string; result: RepositoryFetchResult | undefined; onOpen: () => void; onRemove: () => void }) {
  const { t } = useTranslation();
  const [copied, setCopied] = useState(false);
  const statusText = repositoryStatusText(t, result);

  return (
    <motion.div
      layout
      initial={{ opacity: 0, height: 0, scale: 0.98 }}
      animate={{ opacity: 1, height: "auto", scale: 1 }}
      exit={{ opacity: 0, height: 0, scale: 0.98 }}
      transition={{ duration: 0.2, ease: "easeOut" }}
      onClick={onOpen}
      className="cursor-pointer overflow-hidden rounded-2xl border border-border bg-text/[.03] p-4 transition-colors hover:border-accent/40 hover:bg-text/[.05]"
    >
      <div className="flex items-start gap-3">
        <Globe className="mt-0.5 h-5 w-5 shrink-0 text-muted" strokeWidth={1.75} />
        <div className="min-w-0 flex-1">
          <p className="truncate text-sm font-bold text-text">{repositoryDisplayName(url)}</p>
          <p className={cn("mt-0.5 text-xs", result && !result.ok ? "text-rose-400" : "text-muted")}>{statusText}</p>
        </div>
        <ChevronRight className="mt-0.5 h-5 w-5 shrink-0 text-muted" strokeWidth={1.75} />
      </div>
      <div onClick={(e) => e.stopPropagation()} className="mt-3 flex items-center justify-end gap-1">
        <a href={url} target="_blank" rel="noreferrer" title={t("sources.openInBrowser")} className="flex h-8 w-8 items-center justify-center rounded-lg text-muted transition-colors hover:bg-text/[.06] hover:text-text">
          <Globe className="h-4 w-4" strokeWidth={2} />
        </a>
        <button
          onClick={() => { navigator.clipboard.writeText(url); setCopied(true); setTimeout(() => setCopied(false), 1500); }}
          title={t("sources.copyUrl")}
          className="flex h-8 w-8 items-center justify-center rounded-lg text-muted transition-colors hover:bg-text/[.06] hover:text-text"
        >
          {copied ? <Check className="h-4 w-4 text-accent-text" strokeWidth={2} /> : <Copy className="h-4 w-4" strokeWidth={2} />}
        </button>
        <button onClick={onRemove} title={t("sources.repositoriesRemove")} className="flex h-8 w-8 items-center justify-center rounded-lg text-muted transition-colors hover:bg-rose-400/10 hover:text-rose-400">
          <Trash2 className="h-4 w-4" strokeWidth={2} />
        </button>
      </div>
    </motion.div>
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
          <button onClick={() => setConfirming(false)} disabled={validating} className="rounded-lg px-3.5 py-2 text-sm font-semibold text-muted transition-colors hover:bg-text/[.06] disabled:opacity-50">{t("common.cancel")}</button>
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
        className="mt-4 h-10 w-full rounded-lg bg-text/[.06] px-3 text-sm text-text placeholder:text-muted outline-none ring-1 ring-transparent focus:ring-accent/50 disabled:opacity-50"
      />
      {error && <p className="mt-2 select-text text-xs text-rose-400">{error}</p>}
      <div className="mt-5 flex justify-end gap-2">
        <button onClick={onClose} disabled={validating} className="rounded-lg px-3.5 py-2 text-sm font-semibold text-muted transition-colors hover:bg-text/[.06] disabled:opacity-50">{t("common.cancel")}</button>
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
        <button onClick={onDismiss} className="rounded-lg px-3.5 py-2 text-sm font-semibold text-muted transition-colors hover:bg-text/[.06]">{t("common.cancel")}</button>
        <button onClick={onConfirm} className="rounded-lg bg-rose-500 px-3.5 py-2 text-sm font-bold text-text transition-opacity hover:opacity-90">{t("sources.repositoriesRemove")}</button>
      </div>
    </Modal>
  );
}
