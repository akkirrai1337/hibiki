// Sources, made plain: every source on offer in one list, already narrowed to the interface's language,
// each with its own Install button. No tabs and no repositories to open first; adding a repository of
// one's own is a link at the end. Everything else about sources stays on the Sources screen.
import { useEffect, useMemo, useState } from "react";
import { AnimatePresence } from "motion/react";
import { useTranslation } from "react-i18next";
import { useQueryClient } from "@tanstack/react-query";
import { Check, Loader2, Plus, Radio, RefreshCw, Search } from "lucide-react";
import { cn } from "@/lib/cn";
import { hibiki } from "@/lib/hibiki";
import { supportsHostApi } from "@shared/hostApi";
import { BUILT_IN_SOURCES } from "@shared/builtInSources";
import { isRepositoryAlreadyAdded } from "@shared/repositoryErrors";
import type { MarketplaceExtension } from "@shared/types";
import { AddRepositoryDialog } from "@/features/sources/repositories";
import { languageBadge, languageLabel } from "@/features/sources/language";
import { useSourceCatalog } from "./useSourceCatalog";
import { StepHeading } from "./parts";

const ALL = "";
// Sources in many languages at once ("all" in Aniyomi's terms) get a chip of their own.
const MULTI = new Set(["all", "multi", "mul"]);
const MULTI_KEY = "all";
const BUILT_IN_IDS = new Set(BUILT_IN_SOURCES.map((source) => source.id));
const CARD_STYLE: React.CSSProperties = { contentVisibility: "auto", containIntrinsicSize: "auto 64px" };

export function SourcesStep() {
  const { t, i18n } = useTranslation();
  const queryClient = useQueryClient();
  const catalog = useSourceCatalog();
  const [query, setQuery] = useState("");
  const [addRepositoryOpen, setAddRepositoryOpen] = useState(false);

  const languages = useMemo(() => {
    const counts = new Map<string, number>();
    for (const extension of catalog.extensions) {
      const lang = (extension.lang ?? "").toLowerCase();
      if (lang) counts.set(MULTI.has(lang) ? MULTI_KEY : lang, (counts.get(MULTI.has(lang) ? MULTI_KEY : lang) ?? 0) + 1);
    }
    // The interface's language leads, sources in many languages close the row, the rest by how much they offer.
    const rank = (lang: string) => (lang === i18n.language ? -1 : lang === MULTI_KEY ? 1 : 0);
    return [...counts.entries()].sort((a, b) => rank(a[0]) - rank(b[0]) || b[1] - a[1]).map(([lang]) => lang);
  }, [catalog.extensions, i18n.language]);

  // Starts on the interface's language once the list knows it has any; a pick of one's own is kept.
  const [picked, setPicked] = useState<string | null>(null);
  const language = picked ?? (languages.includes(i18n.language) ? i18n.language : ALL);
  useEffect(() => setPicked(null), [i18n.language]);

  const trimmed = query.trim().toLowerCase();
  const visible = catalog.extensions.filter((extension) => {
    const lang = (extension.lang ?? "").toLowerCase();
    if (language !== ALL && (MULTI.has(lang) ? MULTI_KEY : lang) !== language) return false;
    return !trimmed || extension.name.toLowerCase().includes(trimmed) || extension.id.toLowerCase().includes(trimmed);
  });

  async function addRepository(url: string): Promise<string | null> {
    try {
      queryClient.setQueryData(["repositories"], await hibiki.sources.repositories.add(url));
      return null;
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      return isRepositoryAlreadyAdded(message) ? t("sources.repositoriesAlreadyAdded") : message;
    }
  }

  return (
    <div>
      <StepHeading title={t("onboarding.sources.title")} description={t("onboarding.sources.description")} />

      <div className="mt-6 flex flex-col gap-3">
        <div className="relative max-w-sm mobile:max-w-none">
          <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted" strokeWidth={2} />
          <input
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder={t("sources.searchPlaceholder")}
            className="select-text h-10 w-full rounded-xl bg-text/[.06] pl-9 pr-3 text-sm text-text outline-none ring-1 ring-transparent placeholder:text-muted focus:ring-accent/50"
          />
        </div>
        {languages.length > 1 && (
          <div className="-mx-1 flex gap-1.5 overflow-x-auto px-1 pb-1 [scrollbar-width:none]">
            <LanguageChip active={language === ALL} onClick={() => setPicked(ALL)}>{t("onboarding.sources.allLanguages")}</LanguageChip>
            {languages.map((lang) => (
              <LanguageChip key={lang} active={language === lang} onClick={() => setPicked(lang)}>{lang === MULTI_KEY ? t("onboarding.sources.multiLanguage") : languageLabel(lang).native}</LanguageChip>
            ))}
          </div>
        )}
      </div>

      <div className="mt-4">
        {catalog.loading && catalog.extensions.length <= 1 ? (
          <div className="flex items-center gap-2 py-8 text-sm text-muted">
            <Loader2 className="h-4 w-4 animate-spin" strokeWidth={2} />
            {t("onboarding.sources.loading")}
          </div>
        ) : visible.length === 0 ? (
          <p className="py-8 text-sm text-muted">{t("onboarding.sources.nothing")}</p>
        ) : (
          <div className="grid grid-cols-2 gap-2 mobile:grid-cols-1">
            {visible.map((extension) => (
              <SourceRow
                key={extension.id}
                extension={extension}
                installed={catalog.installedIds.has(extension.id)}
                installing={catalog.installingIds.has(extension.id)}
                error={catalog.errors[extension.id]}
                onInstall={() => void catalog.install(extension)}
              />
            ))}
          </div>
        )}
        {catalog.failedRepositories > 0 && !catalog.loading && (
          <button type="button" onClick={catalog.retry} className="mt-3 flex items-center gap-1.5 text-xs font-semibold text-muted transition-colors hover:text-text">
            <RefreshCw className="h-3.5 w-3.5" strokeWidth={2} />
            {t("onboarding.sources.someFailed")}
          </button>
        )}
      </div>

      <button
        type="button"
        onClick={() => setAddRepositoryOpen(true)}
        className="mt-5 flex items-center gap-1.5 text-[13px] font-semibold text-muted transition-colors hover:text-text"
      >
        <Plus className="h-4 w-4" strokeWidth={2} />
        {t("onboarding.sources.addRepository")}
      </button>

      <AnimatePresence>
        {addRepositoryOpen && <AddRepositoryDialog onAdd={addRepository} onClose={() => setAddRepositoryOpen(false)} />}
      </AnimatePresence>
    </div>
  );
}

function LanguageChip({ active, onClick, children }: { active: boolean; onClick: () => void; children: React.ReactNode }) {
  return (
    <button
      type="button"
      onClick={onClick}
      className={cn(
        "shrink-0 rounded-full px-3.5 py-1.5 text-[13px] font-semibold transition-colors",
        active ? "bg-text text-bg" : "bg-text/[.07] text-muted hover:bg-text/[.12] hover:text-text",
      )}
    >
      {children}
    </button>
  );
}

function SourceRow({ extension, installed, installing, error, onInstall }: {
  extension: MarketplaceExtension;
  installed: boolean;
  installing: boolean;
  error?: string;
  onInstall: () => void;
}) {
  const { t } = useTranslation();
  const needsNewerApp = !supportsHostApi(extension);
  return (
    <div
      style={CARD_STYLE}
      className={cn(
        "rounded-xl border p-3 backdrop-blur-sm transition-colors",
        installed ? "border-accent/40 bg-accent/[.07]" : "border-border bg-app-bg/60",
      )}
    >
      <div className="flex items-center gap-3">
        <div className="flex h-10 w-10 shrink-0 items-center justify-center overflow-hidden rounded-full bg-text/[.06]">
          {extension.iconUrl ? <img src={extension.iconUrl} alt="" loading="lazy" className="h-full w-full object-cover" /> : <Radio className="h-4 w-4 text-muted" strokeWidth={1.75} />}
        </div>
        <div className="min-w-0 flex-1">
          <p className="truncate text-sm font-bold text-text">{extension.name}</p>
          <p className="truncate text-xs text-muted">
            {extension.lang ? (MULTI.has(extension.lang.toLowerCase()) ? t("onboarding.sources.multiLanguage") : languageBadge(extension.lang)) : ""}
            {BUILT_IN_IDS.has(extension.id) && ` · ${t("onboarding.sources.builtIn")}`}
            {extension.isNsfw && <span className="font-bold text-rose-400"> · {t("sources.nsfwBadge")}</span>}
          </p>
        </div>
        {installed ? (
          <span className="flex shrink-0 items-center gap-1 px-2 text-xs font-bold text-accent-text">
            <Check className="h-4 w-4" strokeWidth={2.5} />
            {t("onboarding.sources.installed")}
          </span>
        ) : (
          <button
            type="button"
            onClick={onInstall}
            disabled={installing || needsNewerApp}
            title={needsNewerApp ? t("sources.needsNewerApp") : undefined}
            className="flex h-8 shrink-0 items-center gap-1.5 rounded-lg bg-text px-3 text-xs font-bold text-bg transition-opacity hover:opacity-90 disabled:opacity-50 mobile:rounded-full"
          >
            {installing && <Loader2 className="h-3.5 w-3.5 animate-spin" strokeWidth={2.5} />}
            {installing ? t("onboarding.sources.installing") : t("sources.install")}
          </button>
        )}
      </div>
      {error && <p className="mt-2 select-text pl-[52px] text-xs text-rose-400">{error}</p>}
    </div>
  );
}
