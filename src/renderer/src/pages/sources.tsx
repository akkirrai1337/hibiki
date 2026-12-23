import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { isMobile } from "@/lib/mobile";
import { useMobileTabs } from "@/lib/mobileTabs";
import { MobilePageHeader } from "@/components/MobilePageHeader";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useTranslation } from "react-i18next";
import { AnimatePresence } from "motion/react";
import { Boxes, RefreshCw, Search, X } from "lucide-react";
import { hibiki } from "@/lib/hibiki";
import { useUiStore } from "@/stores/uiStore";
import { cn } from "@/lib/cn";
import { BUILT_IN_REPOSITORY, BUILT_IN_VIDEO_PACKAGES, builtInRepository } from "@shared/builtInSources";
import { SourceSettingsDialog } from "@/features/sources/settings/SourceSettingsDialog";
import { isExtensionUpdateAvailable } from "@/lib/version";
import type { MarketplaceExtension } from "@shared/types";
import { repositoryErrorKey } from "@shared/repositoryErrors";
import { RepositoriesDialog, AddRepositoryDialog, RemoveRepositoryDialog } from "@/features/sources/repositories";
import { ToolbarButton } from "@/features/sources/parts";
import { useLanguageChoice } from "@/features/sources/language";
import { LanguageSelect } from "@/features/onboarding/LanguageSelect";
import { InstalledSources } from "@/features/sources/InstalledSources";
import { AvailableSources } from "@/features/sources/AvailableSources";

/** Which window over the screen is open: the repositories, adding one, or removing the one named. */
type RepositoryDialog = null | "list" | "add" | { remove: string };

const UPDATE_ALL_CONCURRENCY = 3;

/** `embedded`: shown inside another screen (Settings' category, onboarding) - on the phone that
 * screen already has the header and the side padding. */
export function SourcesPage({ embedded = false }: { embedded?: boolean } = {}) {
  // Which source's window is open, if any. One at a time: the screen is modal, and a
  // source is identified by id so it survives the list refreshing underneath it.
  const [settingsSourceId, setSettingsSourceId] = useState<string | null>(null);
  const { t } = useTranslation();
  const hasOwnTab = useMobileTabs().includes("/sources");
  const queryClient = useQueryClient();
  const [query, setQuery] = useState("");
  const searchRef = useRef<HTMLInputElement>(null);
  const [repositoryDialog, setRepositoryDialog] = useState<RepositoryDialog>(null);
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
  const resultByUrl = useMemo(() => new Map([builtInRepository, ...repoResults].map((r) => [r.url, r])), [repoResults]);

  // First repository (in stored order) to list an id owns it - mirrors the Android client, and
  // matters for ScriptExtensionRepository's origin guard (see runtime.ts install()).
  const { mergedExtensions, originByExtensionId } = useMemo(() => {
    const origins = new Map<string, string>();
    const seen = new Set<string>();
    const merged: MarketplaceExtension[] = [];
    for (const url of [BUILT_IN_REPOSITORY, ...repositoryUrls]) {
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
      .filter((source) => !known.has(source.id))
      .map((source) => ({
        id: source.id,
        name: source.name,
        version: source.version,
        website: source.website ?? null,
        iconUrl: source.iconUrl,
        lang: source.lang ?? "",
        capabilities: source.capabilities,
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
  // A built-in source has no version of its own: it is updated with the app.
  const installedVersions = useMemo(
    () => new Map([
      ...(installedSources.data ?? []).filter((source) => source.builtIn).map((source) => [source.id, ""] as const),
      ...Object.entries(installed.data?.sources ?? {}),
    ]),
    [installed.data, installedSources.data],
  );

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
  const matchesQuery = (extension: { id: string; name: string }) =>
    !trimmedQuery || extension.name.toLowerCase().includes(trimmedQuery) || extension.id.toLowerCase().includes(trimmedQuery);

  // Installed: every one, the search aside - there are a few, and they are the point of the screen.
  const builtInIds = useMemo(
    () => new Set((installedSources.data ?? []).filter((source) => source.builtIn).map((source) => source.id)),
    [installedSources.data],
  );
  const installedExtensions = sourceExtensions.filter((e) => installedVersions.has(e.id));
  const updateAvailableExtensions = installedExtensions.filter((e) => isExtensionUpdateAvailable(e, installedVersions));
  const updateIds = new Set(updateAvailableExtensions.map((e) => e.id));
  const shownInstalled = [
    ...updateAvailableExtensions,
    ...installedExtensions.filter((e) => !updateIds.has(e.id)),
  ].filter(matchesQuery);
  const settingsUpdate = updateAvailableExtensions.find((extension) => extension.id === settingsSourceId);

  // Available: everything the repositories offer that is not installed, in the one language picked.
  // A built-in source's own video extension is the app's business, not a choice to offer.
  const availablePool = useMemo(
    () => sourceExtensions.filter((e) => !installedVersions.has(e.id) && !(e.apkPackage && BUILT_IN_VIDEO_PACKAGES.has(e.apkPackage))),
    [sourceExtensions, installedVersions],
  );
  const language = useLanguageChoice(availablePool);
  const shownAvailable = availablePool.filter((e) => language.matches(e) && matchesQuery(e));
  const failedRepositories = repoResults.filter((result) => !result.ok).length;

  // The phone screen has a header of its own; the repositories and refresh sit at its right end.
  const headerActions = isMobile && !embedded;
  const refresh = () => setRefreshSignal((v) => v + 1);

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
      // From the first repository to list it.
      const updated = await hibiki.sources.install(extension, originByExtensionId.get(extension.id) ?? "");
      queryClient.setQueryData(["sources"], updated);
      if (hadNoSources) setActiveSourceId(extension.id);
    } catch (error) {
      setInstallErrors((prev) => ({ ...prev, [extension.id]: error instanceof Error ? error.message : String(error) }));
    } finally {
      installingIdsRef.current.delete(extension.id);
      setInstallingIds((prev) => { const next = new Set(prev); next.delete(extension.id); return next; });
    }
  }, [installedSources.data, originByExtensionId, queryClient, setActiveSourceId]);

  const updateAvailableRef = useRef(updateAvailableExtensions);
  updateAvailableRef.current = updateAvailableExtensions;
  const updateAll = useCallback(async () => {
    if (updateAllInProgressRef.current) return;
    updateAllInProgressRef.current = true;
    setUpdateAllInProgress(true);
    // Keep a fixed snapshot: each successful install refreshes the marketplace state, but that
    // must not append new work into an update operation already in progress.
    const pending = [...updateAvailableRef.current];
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
  }, [installExtension]);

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
      const key = repositoryErrorKey(message);
      return key ? t(key) : message;
    }
  }

  async function removeRepository(url: string) {
    const updated = await hibiki.sources.repositories.remove(url);
    queryClient.setQueryData(["repositories"], updated);
  }

  const repositoriesLabel = t("sources.repositoriesTitle");

  return (
    <div className={cn("flex min-h-full flex-col bg-app-bg", embedded && "mobile:min-h-0 mobile:bg-transparent")}>
      {headerActions && (
        <div className="px-4 pt-2">
          <MobilePageHeader
            title={t("nav.sources")}
            parent={hasOwnTab ? undefined : "/profile"}
            actions={<>
              <ToolbarButton onClick={() => setRepositoryDialog("list")} label={repositoriesLabel}>
                <Boxes className="h-5 w-5" strokeWidth={2} />
              </ToolbarButton>
              <ToolbarButton onClick={refresh} label={t("sources.refresh")}>
                <RefreshCw className="h-5 w-5" strokeWidth={2} />
              </ToolbarButton>
            </>}
          />
        </div>
      )}

      <div className={cn("flex-1 px-(--page-pad-x) pb-12 pt-8 mobile:px-4 mobile:pb-6 mobile:pt-0")}>
        <div className="mx-auto flex max-w-[1100px] flex-col gap-8 mobile:gap-6">
          <div className={cn("flex items-center gap-2", !headerActions && "flex-wrap")}>
            <div className={cn("relative min-w-0 flex-1 sm:max-w-md", !headerActions && "basis-56")}>
              <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted" strokeWidth={2} />
              <input
                ref={searchRef}
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                aria-label={t("sources.searchPlaceholder")}
                placeholder={t("sources.searchPlaceholder")}
                className={cn("select-text h-10 w-full rounded-xl border border-border bg-app-surface pl-9 text-sm text-text outline-hidden transition-colors placeholder:text-muted hover:border-text/25 focus:border-accent", query ? "pr-10" : "pr-3")}
              />
              {query && (
                <button
                  onClick={() => { setQuery(""); searchRef.current?.focus(); }}
                  aria-label={t("search.clear")}
                  className="absolute right-1 top-1/2 flex h-8 w-8 -translate-y-1/2 items-center justify-center rounded-lg text-muted transition-colors hover:bg-text/6 hover:text-text"
                >
                  <X className="h-4 w-4" />
                </button>
              )}
            </div>
            {language.hasLanguages && (
              <LanguageSelect
                label={t("onboarding.welcome.language")}
                options={language.options}
                value={language.language}
                onChange={language.setLanguage}
                className={cn("h-10 flex-none", headerActions ? "w-auto max-w-[45%]" : "w-48 mobile:w-40")}
              />
            )}
            {!headerActions && (
              <div className="ml-auto flex items-center gap-1">
                <button
                  onClick={refresh}
                  aria-label={t("sources.refresh")}
                  title={t("sources.refresh")}
                  className="flex h-10 w-10 items-center justify-center rounded-xl text-muted transition-colors hover:bg-text/6 hover:text-text"
                >
                  <RefreshCw className="h-4 w-4" strokeWidth={2} />
                </button>
                <button
                  onClick={() => setRepositoryDialog("list")}
                  className="flex h-10 items-center gap-2 rounded-xl border border-border px-3.5 text-sm font-semibold text-text/85 transition-colors hover:border-text/25 hover:text-text"
                >
                  <Boxes className="h-4 w-4 text-muted" strokeWidth={2} />
                  {repositoriesLabel}
                </button>
              </div>
            )}
          </div>

          <InstalledSources
            sources={shownInstalled}
            updateIds={updateIds}
            installedVersions={installedVersions}
            builtInIds={builtInIds}
            installingIds={installingIds}
            installErrors={installErrors}
            activeSourceId={activeSourceId ?? installedSources.data?.[0]?.id ?? null}
            emptyText={installedExtensions.length === 0 ? t("sources.noInstalled") : t("sources.noResults")}
            onSelect={setActiveSourceId}
            onManage={setSettingsSourceId}
            onUpdate={(extension) => void installExtension(extension)}
            onUpdateAll={() => void updateAll()}
            updateAllInProgress={updateAllInProgress}
          />

          <AvailableSources
            sources={shownAvailable}
            loading={repositories.isPending || marketplace.isPending}
            failedRepositories={failedRepositories}
            installingIds={installingIds}
            installErrors={installErrors}
            onInstall={(extension) => void installExtension(extension)}
            onRetry={refresh}
          />
        </div>
      </div>

      <AnimatePresence>
        {repositoryDialog === "list" && (
          <RepositoriesDialog
            urls={repositoryUrls}
            resultByUrl={resultByUrl}
            onAdd={() => setRepositoryDialog("add")}
            onRemove={(url) => setRepositoryDialog({ remove: url })}
            onClose={() => setRepositoryDialog(null)}
          />
        )}
        {repositoryDialog === "add" && (
          <AddRepositoryDialog onAdd={addRepository} onClose={() => setRepositoryDialog("list")} />
        )}
        {repositoryDialog !== null && typeof repositoryDialog === "object" && (
          <RemoveRepositoryDialog
            url={repositoryDialog.remove}
            result={resultByUrl.get(repositoryDialog.remove)}
            onConfirm={() => { void removeRepository(repositoryDialog.remove); setRepositoryDialog("list"); }}
            onDismiss={() => setRepositoryDialog("list")}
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
