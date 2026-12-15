// The sources that are part of the app, on top of the Extensions tab: there whether on or off, each with
// a switch where an installed one has its buttons.
import { useTranslation } from "react-i18next";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useNavigate } from "@tanstack/react-router";
import { builtInAsExtension, type BuiltInSourceInfo } from "@shared/builtInSources";
import type { SourceInfo } from "@shared/types";
import { Switch } from "@/components/Switch";
import { hibiki } from "@/lib/hibiki";
import { useSettingsIntentStore } from "@/stores/settingsIntentStore";
import { ExtensionCard } from "./ExtensionCard";
import { SectionHeader } from "./ExtensionsTab";

export function BuiltInSources({ sources, installed, activeSourceId, onSelect, accountLink }: {
  sources: BuiltInSourceInfo[];
  installed: SourceInfo[];
  /** The source the catalogue shows, whichever way it became it. */
  activeSourceId: string | null;
  onSelect: (id: string | null) => void;
  /** Off during onboarding, where there are no settings to go to yet. */
  accountLink: boolean;
}) {
  const { t } = useTranslation();
  if (sources.length === 0) return null;
  return (
    <div className="mb-6 max-w-[1400px]">
      <SectionHeader title={t("sources.builtInSection")} />
      <div className="grid grid-cols-[repeat(auto-fit,minmax(320px,1fr))] gap-3">
        {sources.map((source) => (
          <BuiltInCard
            key={source.id}
            id={source.id}
            on={installed.some((item) => item.id === source.id)}
            first={installed.length === 0}
            selected={source.id === activeSourceId}
            onSelect={onSelect}
            accountLink={accountLink}
          />
        ))}
      </div>
    </div>
  );
}

function BuiltInCard({ id, on, first, selected, onSelect, accountLink }: {
  id: string;
  on: boolean;
  /** Nothing else to watch from: switching it on makes it the catalogue's source. */
  first: boolean;
  selected: boolean;
  onSelect: (id: string | null) => void;
  accountLink: boolean;
}) {
  const { t } = useTranslation();
  const queryClient = useQueryClient();
  const navigate = useNavigate();
  const requestAccount = useSettingsIntentStore((s) => s.requestAccount);
  const extension = builtInAsExtension(id)!;
  const toggle = useMutation({
    mutationFn: (next: boolean) => (next ? hibiki.sources.install(extension, "") : hibiki.sources.uninstall(id)),
    onSuccess: (sources, next) => {
      queryClient.setQueryData(["sources"], sources);
      if (next && first) onSelect(id);
      if (!next && selected) onSelect(null);
    },
  });
  return (
    <ExtensionCard
      extension={extension}
      installedVersion={on ? "" : null}
      installing={toggle.isPending}
      errorMessage={toggle.error ? toggle.error.message : undefined}
      selected={on && selected}
      onInstall={() => toggle.mutate(true)}
      onManage={() => undefined}
      onSelect={() => onSelect(id)}
      action={<div className="flex shrink-0 items-center gap-3">
        {on && accountLink && (
          <button
            onClick={() => { requestAccount(id); void navigate({ to: "/settings" }); }}
            className="rounded-lg border border-border px-2.5 py-1.5 text-xs font-bold text-text/80 transition-colors hover:bg-text/[.06]"
          >
            {t("sources.builtInAccount")}
          </button>
        )}
        <Switch checked={toggle.isPending ? toggle.variables : on} onChange={(next) => toggle.mutate(next)} />
      </div>}
    />
  );
}
