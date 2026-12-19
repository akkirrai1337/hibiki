import { useTranslation } from "react-i18next";
import { useQuery } from "@tanstack/react-query";
import { ArrowUpDown, Sparkles } from "lucide-react";
import { useUiStore } from "@/stores/uiStore";
import { sortLabel } from "@/lib/catalogSort";
import { SelectDropdown } from "@/components/SelectDropdown";
import { hibiki } from "@/lib/hibiki";
import { useFilterCatalog } from "@/lib/persistedQuery";
import { SettingsGroup, SettingsSection, SettingsRow, SettingsToggleRow } from "./primitives";

// Which of the active source's own catalog sort orders fills the home page's hero and "popular"
// row - "Auto" (see pickRelevanceSort, in home.tsx) sends the source's own relevance ordering, or
// no sort at all where it has no such concept. A source's sort ids are its own vocabulary, not a
// fixed one the host can rely on, so this is the way to pick something more specific per source.
export function HomeSortSection() {
  const { t } = useTranslation();
  const sourcesQuery = useQuery({ queryKey: ["sources"], queryFn: () => hibiki.sources.list() });
  const activeSourceId = useUiStore((s) => s.activeSourceId);
  const source = sourcesQuery.data?.find((s) => s.id === activeSourceId) ?? sourcesQuery.data?.[0];
  // The same key the home page and the filter panel read, so this costs no extra request.
  const catalogQuery = useFilterCatalog(source?.id);
  const homeSortBySource = useUiStore((s) => s.homeSortBySource);
  const setHomeSort = useUiStore((s) => s.setHomeSort);
  const homePersonalized = useUiStore((s) => s.homePersonalized);
  const setHomePersonalized = useUiStore((s) => s.setHomePersonalized);
  if (!source) return null;
  const options = catalogQuery.data?.sortOptions ?? [];
  return (
    <SettingsSection>
      <SettingsGroup>
        <SettingsToggleRow
          icon={<Sparkles className="h-[18px] w-[18px]" strokeWidth={2} />}
          title={t("settings.home.personalized")}
          hint={t("settings.home.personalizedHint")}
          checked={homePersonalized}
          onChange={setHomePersonalized}
        />
      </SettingsGroup>
      <SettingsRow icon={<ArrowUpDown className="h-[18px] w-[18px]" strokeWidth={2} />}>
        <p className="text-sm font-semibold text-text">{t("settings.home.sort")}</p>
        <p className="mt-0.5 text-xs leading-relaxed text-muted">{t("settings.home.sortHint", { source: source.name })}</p>
        <SelectDropdown
          className="mt-3"
          value={homeSortBySource[source.id] ?? ""}
          onChange={(id) => setHomeSort(source.id, id || null)}
          disabled={options.length === 0}
          placeholder={t("settings.home.sortAuto")}
          options={[{ id: "", label: t("settings.home.sortAuto") }, ...options.map((option) => ({ id: option.id, label: sortLabel(option, t) }))]}
        />
      </SettingsRow>
    </SettingsSection>
  );
}
