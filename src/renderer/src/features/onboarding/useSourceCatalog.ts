// Everything the onboarding's source list needs: every source the added repositories offer (the
// built-in ones first), which are installed, and installing one. The same queries the Sources screen
// reads, so the two stay in step and share their cache.
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { hibiki } from "@/lib/hibiki";
import { useUiStore } from "@/stores/uiStore";
import { BUILT_IN_REPOSITORY, BUILT_IN_VIDEO_PACKAGES, builtInRepository } from "@shared/builtInSources";
import type { MarketplaceExtension } from "@shared/types";

export function useSourceCatalog() {
  const queryClient = useQueryClient();
  const setActiveSourceId = useUiStore((s) => s.setActiveSourceId);
  const installedSources = useQuery({ queryKey: ["sources"], queryFn: () => hibiki.sources.list() });
  const repositories = useQuery({ queryKey: ["repositories"], queryFn: () => hibiki.sources.repositories.list() });
  // The Sources screen's key with its refresh counter at rest, so an index read here is read there too.
  const marketplace = useQuery({
    queryKey: ["marketplace", repositories.data, 0],
    enabled: !!repositories.data,
    queryFn: () => hibiki.sources.marketplace(repositories.data!),
  });

  useEffect(() => hibiki.sources.onChanged(() => {
    void queryClient.invalidateQueries({ queryKey: ["sources"] });
  }), [queryClient]);

  // First repository (in stored order) to list an id owns it, as on the Sources screen.
  const { extensions, originById, failedRepositories } = useMemo(() => {
    const results = [builtInRepository, ...(marketplace.data ?? [])];
    const origins = new Map<string, string>();
    const list: MarketplaceExtension[] = [];
    let failed = 0;
    for (const result of results) {
      if (!result.ok) { failed++; continue; }
      for (const extension of result.extensions) {
        // A built-in source's own video extension is the app's business, not a choice to offer.
        if (extension.type !== "source" || origins.has(extension.id) || (extension.apkPackage && BUILT_IN_VIDEO_PACKAGES.has(extension.apkPackage))) continue;
        origins.set(extension.id, result.url);
        list.push(extension);
      }
    }
    return { extensions: list, originById: origins, failedRepositories: failed };
  }, [marketplace.data]);

  const installedIds = useMemo(() => new Set((installedSources.data ?? []).map((source) => source.id)), [installedSources.data]);

  const [installingIds, setInstallingIds] = useState<Set<string>>(new Set());
  const installingRef = useRef(new Set<string>());
  const [errors, setErrors] = useState<Record<string, string>>({});

  const install = useCallback(async (extension: MarketplaceExtension) => {
    // The ref, not the state, is what stops a second click before React renders again.
    if (installingRef.current.has(extension.id)) return;
    installingRef.current.add(extension.id);
    setInstallingIds((prev) => new Set(prev).add(extension.id));
    setErrors((prev) => { const next = { ...prev }; delete next[extension.id]; return next; });
    const hadNone = (queryClient.getQueryData<unknown[]>(["sources"])?.length ?? 0) === 0;
    try {
      const updated = await hibiki.sources.install(extension, originById.get(extension.id) ?? BUILT_IN_REPOSITORY);
      queryClient.setQueryData(["sources"], updated);
      if (hadNone) setActiveSourceId(extension.id);
    } catch (error) {
      setErrors((prev) => ({ ...prev, [extension.id]: error instanceof Error ? error.message : String(error) }));
    } finally {
      installingRef.current.delete(extension.id);
      setInstallingIds((prev) => { const next = new Set(prev); next.delete(extension.id); return next; });
    }
  }, [originById, queryClient, setActiveSourceId]);

  return {
    extensions,
    installedIds,
    installingIds,
    errors,
    install,
    loading: repositories.isPending || marketplace.isPending,
    failedRepositories,
    retry: () => void marketplace.refetch(),
  };
}
