import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { isMobile, useBackHandler } from "@/lib/mobile";
import { MobilePageHeader } from "@/components/MobilePageHeader";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useTranslation } from "react-i18next";
import { AnimatePresence, motion } from "motion/react";
import { Search, RefreshCw, Filter, Plus, ChevronLeft } from "lucide-react";
import { hibiki } from "@/lib/hibiki";
import { useUiStore } from "@/stores/uiStore";
import { cn } from "@/lib/cn";
import { BUILT_IN_SOURCES } from "@shared/builtInSources";
import { BuiltInSources } from "@/features/sources/BuiltInSources";
import { SourceSettingsDialog } from "@/features/sources/settings/SourceSettingsDialog";
import { isExtensionUpdateAvailable } from "@/lib/version";
import { TabButton } from "@/components/TabButton";
import { BottomSheet } from "@/components/BottomSheet";
import type { MarketplaceExtension } from "@shared/types";
import { isRepositoryAlreadyAdded } from "@shared/repositoryErrors";
import { repositoryDisplayName, RepositoriesTab, AddRepositoryDialog, RemoveRepositoryDialog } from "@/features/sources/repositories";
import { ToolbarButton } from "@/features/sources/parts";
import { LanguageFilterPopover, LanguageRows } from "@/features/sources/language";
import { ExtensionsTab } from "@/features/sources/ExtensionsTab";

type Tab = "extensions" | "repositories";

const UPDATE_ALL_CONCURRENCY = 3;

/** `embedded`: shown inside another screen (Settings' category, onboarding) - on the phone that
 * screen already has the header and the side padding. */
export function SourcesPage({ embedded = false }: { embedded?: boolean } = {}) {
  // Which source's window is open, if any. One at a time: the screen is modal, and a
  // source is identified by id so it survives the list refreshing underneath it.
  const [settingsSourceId, setSettingsSourceId] = useState<string | null>(null);
  const { t } = useTranslation();
  const queryClient = useQueryClient();
  const [tab, setTab] = useState<Tab>("extensions");
  const [query, setQuery] = useState("");
  const [selectedLanguages, setSelectedLanguages] = useState<Set<string>>(new Set());
  const [languageFilterOpen, setLanguageFilterOpen] = useState(false);
  const [addRepositoryOpen, setAddRepositoryOpen] = useState(false);
  const [repositoryPendingRemoval, setRepositoryPendingRemoval] = useState<string | null>(null);
  // The repository whose sources are listed on the Repositories tab; null shows the repositories.
  const [openRepository, setOpenRepository] = useState<string | null>(null);
  const [installingIds, setInstallingIds] = useState<Set<string>>(new Set());
  const installingIdsRef = useRef(new Set<string>());
  const [installErrors, setInstallErrors] = useState<Record<string, string>>({});
  const [updateAllInProgress, setUpdateAllInProgress] = useState(false);
  const updateAllInProgressRef = useRef(false);
  const [refreshSignal, setRefreshSignal] = useState(0);

  const activeSourceId = useUiStore((s) => s.activeSourceId);
  const setActiveSourceId = useUiStore((s) => s.setActiveSourceId);

  const installedSources = useQuery({ queryKey: ["sources"], queryFn: () => hibiki.sources.list() });
  const repositories = useQuery({ queryKey: ["repositories"], queryFn: () => hibiki.sources.repositories.list() });
  const settingsSource = useMemo(
    () => (installedSources.data ?? []).find((source) => source.id === settingsSourceId) ?? null,
    [installedSources.data, settingsSourceId],
  );
  const marketplace = useQuery({
    queryKey: ["marketplace", repositories.data, refreshSignal],
    enabled: !!repositories.data,
    queryFn: () => hibiki.sources.marketplace(repositories.data!),
  });

  const repositoryUrls = repositories.data ?? [];
  const repoResults = marketplace.data ?? [];
  const resultByUrl = useMemo(() => new Map(repoResults.map((r) => [r.url, r])), [repoResults]);

  // First repository (in stored order) to list an id owns it - mirrors the Android client, and
  // matters for ScriptExtensionRepository's origin guard (see runtime.ts install()).
  const { mergedExtensions, originByExtensionId } = useMemo(() => {
    const origins = new Map<string, string>();
    const seen = new Set<string>();
    const merged: MarketplaceExtension[] = [];
    for (const url of repositoryUrls) {
      const result = resultByUrl.get(url);
      if (!result?.ok) continue;
      for (const extension of result.extensions) {
        if (!origins.has(extension.id)) origins.set(extension.id, url);
        if (!seen.has(extension.id)) {
          seen.add(extension.id);
          merged.push(extension);
        }
      }
    }
    return { mergedExtensions: merged, originByExtensionId: origins };
  }, [repositoryUrls, resultByUrl]);

  // The cards come from the repositories' indexes, so a source installed from none of them (the
  // diagnostics source, or one its repository has since dropped) would be installed and invisible -
  // nowhere to see or remove it. Those get a card from their own manifest, once the indexes are in.
  const sourceExtensions = useMemo(() => {
    const listed = mergedExtensions.filter((e) => e.type === "source");
    const known = new Set(mergedExtensions.map((e) => e.id));
    const unlisted: MarketplaceExtension[] = (installedSources.data ?? [])
      .filter((source) => !source.builtIn && !known.has(source.id))
      .map((source) => ({
        id: source.id,
        name: source.name,
        version: source.version,
        website: source.website ?? null,
        iconUrl: source.iconUrl,
        lang: source.lang ?? "",
        capabilities: source.capabilities,
        resolverDependencies: [],
        isNsfw: source.isNsfw === true,
        type: "source",
        manifestUrl: "",
      }));
    return [...listed, ...unlisted];
  }, [mergedExtensions, installedSources.data]);
  const installed = useQuery({
    queryKey: ["installedVersions"],
    queryFn: () => hibiki.sources.installedVersions(),
  });
  const installedVersions = useMemo(
    () => new Map(Object.entries(installed.data?.sources ?? {})),
    [installed.data],
  );

  // The Extensions tab lists only what is installed; everything a repository offers is under that
  // repository, so many repositories don't pile into one list.
  const openRepositoryResult = openRepository ? resultByUrl.get(openRepository) : undefined;
  const pool = useMemo(
    () => openRepository
      ? (openRepositoryResult?.ok ? openRepositoryResult.extensions.filter((e) => e.type === "source") : [])
      : sourceExtensions.filter((e) => installedVersions.has(e.id)),
    [openRepository, openRepositoryResult, sourceExtensions, installedVersions],
  );
  const languages = useMemo(() => [...new Set([...pool, ...(openRepository ? [] : BUILT_IN_SOURCES)].map((e) => e.lang ?? "").filter(Boolean))].sort(), [pool, openRepository]);
  // One snapshot of everything installed, sources and resolvers together. They used to be two
  // queries, and that is what let them drift: the resolver half was read once at app start and
  // nothing refreshed it, so a source that had genuinely just updated stayed under "updates
  // available" - the update applied, the screen kept saying it hadn't. Both halves now come from
  // the same read of the same runtime state, and main tells us when to look again (below).
  // Whatever changed what is installed - this screen's own install button, an uninstall, anything
  // added later - main says so and both queries are re-read. Refreshing by hand at each call site
  // is what went wrong before: the install path updated the sources list and left the resolver
  // versions behind, and nothing about that was visible until a row refused to leave the updates
  // section.
  useEffect(() => hibiki.sources.onChanged(() => {
    void queryClient.invalidateQueries({ queryKey: ["sources"] });
    void queryClient.invalidateQueries({ queryKey: ["installedVersions"] });
  }), [queryClient]);

  const trimmedQuery = query.trim().toLowerCase();
  const matchesFilters = (extension: { id: string; name: string; lang?: string | null }) => {
    const matchesQuery =
      !trimmedQuery ||
      extension.name.toLowerCase().includes(trimmedQuery) ||
      extension.id.toLowerCase().includes(trimmedQuery);
    const matchesLanguage = selectedLanguages.size === 0 || selectedLanguages.has(extension.lang ?? "");
    return matchesQuery && matchesLanguage;
  };
  const visibleExtensions = pool.filter(matchesFilters);
  const visibleBuiltIn = openRepository ? [] : BUILT_IN_SOURCES.filter(matchesFilters);
  const builtInAnswers = visibleBuiltIn.length > 0 && (pool.length > 0 || !!installedSources.data?.some((source) => source.builtIn));
  const installedExtensions = visibleExtensions.filter((e) => installedVersions.has(e.id));
  const updateAvailableExtensions = installedExtensions.filter((e) =>
    isExtensionUpdateAvailable(e, installedVersions, installed.data?.resolvers ?? {}, mergedExtensions),
  );
  const settingsUpdate = updateAvailableExtensions.find((extension) => extension.id === settingsSourceId);
  const upToDateExtensions = installedExtensions.filter((e) => !updateAvailableExtensions.includes(e));
  const availableExtensions = visibleExtensions.filter((e) => !installedVersions.has(e.id));

  // Installed sources need no index to be listed; an open repository waits for its own.
  const listState: "loading" | "error" | "loaded" = !openRepository
    ? (installedSources.isPending || installed.isPending ? "loading" : "loaded")
    : !openRepositoryResult ? "loading" : openRepositoryResult.ok ? "loaded" : "error";

  const showRepository = (url: string | null) => {
    setOpenRepository(url);
    setQuery("");
    setSelectedLanguages(new Set());
  };
  const switchTab = (next: Tab) => {
    setTab(next);
    showRepository(null);
  };
  const searching = tab === "extensions" || openRepository !== null;
  // The phone screen has a header of its own; add and refresh sit at its right end, not in the toolbar.
  const headerActions = isMobile && !embedded;
  const refreshButton = (
    <ToolbarButton onClick={() => setRefreshSignal((v) => v + 1)} label={t("sources.refresh")}>
      <RefreshCw className={headerActions ? "h-5 w-5" : "h-4 w-4"} strokeWidth={2} />
    </ToolbarButton>
  );
  // The phone's Back leaves an open repository the way the header arrow does.
  useBackHandler(openRepository !== null, () => showRepository(null));

  const installExtension = useCallback(async (extension: MarketplaceExtension) => {
    // State updates do not become visible until React renders again, so `installingIds` alone
    // cannot stop two fast clicks (or two "Update all" presses) from starting the same download.
    // The ref is updated synchronously and is the actual per-source mutex.
    if (installingIdsRef.current.has(extension.id)) return;
    installingIdsRef.current.add(extension.id);
    setInstallingIds((prev) => new Set(prev).add(extension.id));
    setInstallErrors((prev) => { const next = { ...prev }; delete next[extension.id]; return next; });
    const hadNoSources = (installedSources.data?.length ?? 0) === 0;
    try {
      // From the repository it was picked in, else the first one to list it.
      const origin = openRepository && openRepositoryResult?.ok && openRepositoryResult.extensions.some((e) => e.id === extension.id) ? openRepository : originByExtensionId.get(extension.id) ?? "";
      const updated = await hibiki.sources.install(extension, origin);
      queryClient.setQueryData(["sources"], updated);
      if (hadNoSources) setActiveSourceId(extension.id);
    } catch (error) {
      setInstallErrors((prev) => ({ ...prev, [extension.id]: error instanceof Error ? error.message : String(error) }));
    } finally {
      installingIdsRef.current.delete(extension.id);
      setInstallingIds((prev) => { const next = new Set(prev); next.delete(extension.id); return next; });
    }
  }, [installedSources.data, originByExtensionId, openRepository, openRepositoryResult, queryClient, setActiveSourceId]);

  const updateAll = useCallback(async () => {
    if (updateAllInProgressRef.current) return;
    updateAllInProgressRef.current = true;
    setUpdateAllInProgress(true);
    // Keep a fixed snapshot: each successful install refreshes the marketplace state, but that
    // must not append new work into an update operation already in progress.
    const pending = [...updateAvailableExtensions];
    let nextIndex = 0;
    const worker = async () => {
      for (;;) {
        const extension = pending[nextIndex++];
        if (!extension) return;
        await installExtension(extension);
      }
    };
    try {
      await Promise.all(Array.from({ length: Math.min(UPDATE_ALL_CONCURRENCY, pending.length) }, worker));
    } finally {
      updateAllInProgressRef.current = false;
      setUpdateAllInProgress(false);
    }
  }, [installExtension, updateAvailableExtensions]);

  async function uninstallExtension(id: string) {
    const updated = await hibiki.sources.uninstall(id);
    queryClient.setQueryData(["sources"], updated);
    if (activeSourceId === id) setActiveSourceId(null);
  }

  async function addRepository(url: string): Promise<string | null> {
    try {
      const updated = await hibiki.sources.repositories.add(url);
      queryClient.setQueryData(["repositories"], updated);
      return null;
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      return isRepositoryAlreadyAdded(message) ? t("sources.repositoriesAlreadyAdded") : message;
    }
  }

  async function removeRepository(url: string) {
    const updated = await hibiki.sources.repositories.remove(url);
    queryClient.setQueryData(["repositories"], updated);
    if (openRepository === url) showRepository(null);
  }

  return (
    <div className={cn("flex min-h-full flex-col bg-app-bg", embedded && "mobile:min-h-0 mobile:bg-transparent")}>
      <div className={cn("px-8 pt-8 mobile:px-4 mobile:pt-2", embedded && "mobile:pt-0")}>
        {/* An open repository is one level deeper: the header names it and its arrow goes back to the list. */}
        {headerActions && (
          <MobilePageHeader
            title={openRepository ? repositoryDisplayName(openRepository) : t("nav.sources")}
            onBack={openRepository ? () => showRepository(null) : undefined}
            actions={<>
              {!searching && (
                <ToolbarButton onClick={() => setAddRepositoryOpen(true)} label={t("sources.repositoriesAdd")}>
                  <Plus className="h-5 w-5" strokeWidth={2} />
                </ToolbarButton>
              )}
              {refreshButton}
            </>}
          />
        )}
        {/* Inside a repository the tabs are left behind: it is a level below them. On the phone the
            header names it and its arrow leads back; elsewhere this row does, where the tabs were. */}
        {openRepository ? (
          !headerActions && (
            <button onClick={() => showRepository(null)} className="-ml-1 flex h-[46px] max-w-full items-center gap-1 rounded-lg pr-2 text-base font-bold text-text transition-colors hover:text-accent-text">
              <ChevronLeft className="h-5 w-5 shrink-0" strokeWidth={2} />
              <span className="truncate">{repositoryDisplayName(openRepository)}</span>
            </button>
          )
        ) : (
          <div className="flex gap-1 border-b border-border mobile:gap-0">
            <TabButton layoutId="sourcesTabIndicator" active={tab === "extensions"} onClick={() => switchTab("extensions")}>{t("sources.tabs.extensions")}</TabButton>
            <TabButton layoutId="sourcesTabIndicator" active={tab === "repositories"} onClick={() => switchTab("repositories")}>{t("sources.tabs.repositories")}</TabButton>
          </div>
        )}
        {/* On the phone the repositories list has nothing left here: its buttons are in the header. */}
        {(searching || !headerActions) && (
        <div className={cn("flex items-center gap-2", (!openRepository || !headerActions) && "mt-5")}>
          <AnimatePresence mode="popLayout" initial={false}>
            {searching ? (
              <motion.div
                key="extensions-toolbar"
                initial={{ opacity: 0, x: -6 }}
                animate={{ opacity: 1, x: 0 }}
                exit={{ opacity: 0, x: -6 }}
                transition={{ duration: 0.15 }}
                className="flex flex-1 items-center gap-2"
              >
                <div className="relative flex-1 max-w-sm mobile:max-w-none">
                  <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted" strokeWidth={2} />
                  <input
                    value={query}
                    onChange={(e) => setQuery(e.target.value)}
                    placeholder={t("sources.searchPlaceholder")}
                    className="select-text h-9 w-full rounded-lg bg-text/[.06] pl-9 pr-3 text-sm text-text placeholder:text-muted outline-none ring-1 ring-transparent focus:ring-accent/50"
                  />
                </div>
                <div className="relative">
                  <ToolbarButton onClick={() => setLanguageFilterOpen((v) => !v)} label={t("sources.filterLanguages")}>
                    <Filter className="h-4 w-4" strokeWidth={2} />
                    {selectedLanguages.size > 0 && (
                      <span className="absolute -right-1 -top-1 flex h-4 min-w-4 items-center justify-center rounded-full bg-accent px-1 text-[10px] font-bold text-accent-fg">
                        {selectedLanguages.size}
                      </span>
                    )}
                  </ToolbarButton>
                  {/* Phone: a sheet over the screen - a list of dozens of languages doesn't fit a dropdown. */}
                  {isMobile && (
                    <BottomSheet
                      open={languageFilterOpen}
                      prewarm
                      onClose={() => setLanguageFilterOpen(false)}
                      title={t("sources.filterLanguages")}
                      footer={selectedLanguages.size > 0 ? (
                        <button onClick={() => setSelectedLanguages(new Set())} className="w-full rounded-xl bg-text/[.07] py-3 text-sm font-semibold text-text active:bg-text/[.12]">
                          {t("search.filters.reset")}
                        </button>
                      ) : undefined}
                    >
                      <LanguageRows
                        languages={languages}
                        selected={selectedLanguages}
                        onToggle={(lang) => setSelectedLanguages((prev) => {
                          const next = new Set(prev);
                          if (next.has(lang)) next.delete(lang); else next.add(lang);
                          return next;
                        })}
                      />
                    </BottomSheet>
                  )}
                  <AnimatePresence>
                    {languageFilterOpen && !isMobile && (
                      <LanguageFilterPopover
                        languages={languages}
                        selected={selectedLanguages}
                        onToggle={(lang) => setSelectedLanguages((prev) => {
                          const next = new Set(prev);
                          if (next.has(lang)) next.delete(lang); else next.add(lang);
                          return next;
                        })}
                        onClose={() => setLanguageFilterOpen(false)}
                      />
                    )}
                  </AnimatePresence>
                </div>
              </motion.div>
            ) : (
              <motion.div
                key="repositories-toolbar"
                initial={{ opacity: 0, x: -6 }}
                animate={{ opacity: 1, x: 0 }}
                exit={{ opacity: 0, x: -6 }}
                transition={{ duration: 0.15 }}
              >
                <ToolbarButton onClick={() => setAddRepositoryOpen(true)} label={t("sources.repositoriesAdd")}>
                  <Plus className="h-4 w-4" strokeWidth={2} />
                </ToolbarButton>
              </motion.div>
            )}
          </AnimatePresence>
          {!headerActions && refreshButton}
        </div>
        )}
      </div>

      <div className="flex-1 px-8 pb-12 pt-6 mobile:px-4 mobile:pb-6 mobile:pt-4">
        <AnimatePresence mode="wait" initial={false}>
          {searching ? (
            <motion.div
              key={openRepository ?? "extensions-tab"}
              initial={{ opacity: 0, x: 10 }}
              animate={{ opacity: 1, x: 0 }}
              exit={{ opacity: 0, x: -10 }}
              transition={{ duration: 0.18, ease: "easeOut" }}
            >
              {installedSources.data && <BuiltInSources
                sources={visibleBuiltIn}
                installed={installedSources.data}
                activeSourceId={activeSourceId ?? installedSources.data[0]?.id ?? null}
                onSelect={setActiveSourceId}
                accountLink={!embedded}
              />}
              {/* "Nothing found" or "nothing installed" would contradict a built-in source right above it. */}
              {!(visibleExtensions.length === 0 && builtInAnswers) && <ExtensionsTab
                state={listState}
                errorMessage={openRepositoryResult && !openRepositoryResult.ok ? openRepositoryResult.error : ""}
                onRetry={() => setRefreshSignal((v) => v + 1)}
                updateAvailable={updateAvailableExtensions}
                upToDate={upToDateExtensions}
                available={availableExtensions}
                isEmpty={visibleExtensions.length === 0}
                emptyText={!openRepository && pool.length === 0 ? t("sources.noInstalled") : undefined}
                installedVersions={installedVersions}
                installingIds={installingIds}
                installErrors={installErrors}
                activeSourceId={activeSourceId ?? installedSources.data?.[0]?.id ?? null}
                onManage={setSettingsSourceId}
                onInstall={installExtension}
                onUpdateAll={() => void updateAll()}
                updateAllInProgress={updateAllInProgress}
                onSelect={setActiveSourceId}
              />}
            </motion.div>
          ) : (
            <motion.div
              key="repositories-tab"
              initial={{ opacity: 0, x: 10 }}
              animate={{ opacity: 1, x: 0 }}
              exit={{ opacity: 0, x: -10 }}
              transition={{ duration: 0.18, ease: "easeOut" }}
            >
              <RepositoriesTab
                urls={repositoryUrls}
                resultByUrl={resultByUrl}
                onOpen={showRepository}
                onRemove={setRepositoryPendingRemoval}
              />
            </motion.div>
          )}
        </AnimatePresence>
      </div>

      <AnimatePresence>
        {addRepositoryOpen && (
          <AddRepositoryDialog onAdd={addRepository} onClose={() => setAddRepositoryOpen(false)} />
        )}
        {repositoryPendingRemoval && (
          <RemoveRepositoryDialog
            url={repositoryPendingRemoval}
            result={resultByUrl.get(repositoryPendingRemoval)}
            onConfirm={() => { removeRepository(repositoryPendingRemoval); setRepositoryPendingRemoval(null); }}
            onDismiss={() => setRepositoryPendingRemoval(null)}
          />
        )}
      </AnimatePresence>
      <SourceSettingsDialog
        source={settingsSource}
        actions={settingsSource ? {
          updateTo: settingsUpdate?.version ?? null,
          updating: installingIds.has(settingsSource.id),
          error: installErrors[settingsSource.id],
          isApk: !!sourceExtensions.find((extension) => extension.id === settingsSource.id)?.apkPackage,
          onUpdate: () => { if (settingsUpdate) void installExtension(settingsUpdate); },
          onUninstall: () => { setSettingsSourceId(null); void uninstallExtension(settingsSource.id); },
        } : undefined}
        onClose={() => setSettingsSourceId(null)}
      />
    </div>
  );
}
