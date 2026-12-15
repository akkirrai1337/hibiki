// About the app: its version and update, what changed in it, the project's links and license.
import { useLayoutEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { useQuery } from "@tanstack/react-query";
import { Bug, ExternalLink, Package, Scale, Sparkles } from "lucide-react";
import appIcon from "@/assets/app-icon.svg";
import { ReleaseNotes } from "@/components/ReleaseNotes";
import { useAppUpdate, useUpdateFlow } from "@/lib/appUpdate";
import { cn } from "@/lib/cn";
import { hibiki } from "@/lib/hibiki";
import { SettingsGroup, SettingsSection } from "./primitives";

const PROJECT_URL = "https://github.com/akkirrai1337/hibiki";
const SOURCES_URL = "https://github.com/akkirrai1337/hibiki-sources";

export function useAppVersion(): string | undefined {
  return useQuery({ queryKey: ["appVersion"], queryFn: () => hibiki.app.getVersion(), staleTime: Infinity }).data;
}

export function AboutSection() {
  const { t } = useTranslation();
  return (
    <SettingsSection>
      <VersionCard />
      <WhatsNew />
      <SettingsGroup>
        <LinkRow icon={GitHubMark} label={t("settings.about.github")} url={PROJECT_URL} />
        <LinkRow icon={Package} label={t("settings.about.sources")} url={SOURCES_URL} />
        <LinkRow icon={Bug} label={t("settings.about.report")} url={`${PROJECT_URL}/issues`} />
        <LinkRow icon={Scale} label={t("settings.about.license")} url={`${PROJECT_URL}/blob/main/LICENSE`} />
      </SettingsGroup>
      <p className="px-4 pt-1 text-xs leading-relaxed text-muted">{t("settings.about.disclaimer")}</p>
    </SettingsSection>
  );
}

/** The button opens the app's own update window: the sheet on the phone, the title bar's panel on desktop. */
function VersionCard() {
  const { t } = useTranslation();
  const version = useAppVersion();
  const update = useAppUpdate();
  const openSheet = useUpdateFlow((s) => s.openSheet);
  return (
    <div className="flex items-center gap-4 rounded-2xl border border-border bg-text/[.03] p-4">
      <img src={appIcon} alt="" className="h-16 w-16 shrink-0 rounded-2xl" />
      <div className="min-w-0 flex-1">
        <p className="text-lg font-bold leading-tight tracking-[-.02em] text-text">hibiki</p>
        {version && <p className="mt-0.5 select-text text-sm tabular-nums text-muted">{t("settings.about.version", { version })}</p>}
        <p className={cn("mt-0.5 text-xs", update ? "text-emerald-600 dark:text-emerald-400" : "text-muted")}>
          {update ? t("update.settingsAvailable", { version: update.version }) : t("update.settingsLatest")}
        </p>
      </div>
      {update && (
        <button type="button" onClick={openSheet} className="shrink-0 rounded-lg bg-emerald-500 px-3 py-1.5 text-sm font-semibold text-white transition-colors hover:bg-emerald-400 mobile:rounded-full mobile:px-4 mobile:py-2">
          {t("update.button")}
        </button>
      )}
    </div>
  );
}

/** The running version's changes, read from its GitHub release. */
function WhatsNew() {
  const { t } = useTranslation();
  // Once per launch: GitHub's unauthenticated API allows 60 requests an hour.
  const query = useQuery({ queryKey: ["releaseNotes"], queryFn: () => hibiki.updates.releaseNotes(), staleTime: Infinity, refetchOnWindowFocus: false, retry: false });
  const body = useRef<HTMLDivElement>(null);
  const [expanded, setExpanded] = useState(false);
  const [long, setLong] = useState(false);
  const release = query.data;
  useLayoutEffect(() => {
    if (body.current && !expanded) setLong(body.current.scrollHeight > body.current.clientHeight + 1);
  }, [release, expanded]);

  if (query.isSuccess && !release) return null;
  return (
    <div className="rounded-2xl border border-border bg-text/[.03] p-4">
      <div className="flex items-center gap-3">
        <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-text/[.06] text-muted"><Sparkles className="h-[18px] w-[18px]" strokeWidth={2} /></span>
        <p className="min-w-0 flex-1 text-sm font-semibold text-text">{release ? t("settings.about.whatsNew", { version: release.version }) : t("update.whatsNew")}</p>
        {release && (
          <button type="button" onClick={() => void hibiki.updates.openRelease(release.releaseUrl)} title={t("update.releaseNotes")} aria-label={t("update.releaseNotes")} className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg text-muted transition-colors hover:bg-text/[.06] hover:text-text">
            <ExternalLink className="h-4 w-4" strokeWidth={2} />
          </button>
        )}
      </div>
      {query.isFetching && !release && <div className="mt-3 h-24 animate-pulse rounded-xl bg-text/[.05]" />}
      {query.isError && !query.isFetching && (
        <div className="mt-3 flex items-center justify-between gap-3">
          <p className="text-xs leading-relaxed text-muted">{t("settings.about.notesFailed")}</p>
          <button type="button" onClick={() => void query.refetch()} className="shrink-0 rounded-lg bg-text/[.08] px-3 py-1.5 text-sm font-semibold text-text transition-colors hover:bg-text/[.14]">{t("update.retry")}</button>
        </div>
      )}
      {release && <>
        <div
          ref={body}
          className={cn("mt-1 overflow-hidden", !expanded && "max-h-56", !expanded && long && "[mask-image:linear-gradient(to_bottom,black_65%,transparent)]")}
        >
          {/* The release opens with its own title, which the card already has. */}
          <ReleaseNotes text={release.notes.replace(/^\s*#{1,2}\s.*(\r?\n)*/, "")} fallback={t("update.noNotes")} />
        </div>
        {long && (
          <button type="button" onClick={() => setExpanded((value) => !value)} className="mt-2 text-sm font-semibold text-muted transition-colors hover:text-text">
            {expanded ? t("settings.about.notesCollapse") : t("settings.about.notesExpand")}
          </button>
        )}
      </>}
    </div>
  );
}

function LinkRow({ icon: Icon, label, url }: { icon: React.ComponentType<{ className?: string; strokeWidth?: number }>; label: string; url: string }) {
  return (
    <a href={url} target="_blank" rel="noreferrer" className="flex items-center gap-3.5 px-4 py-3 transition-colors hover:bg-text/[.04] active:bg-text/[.06]">
      <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-text/[.07] text-text"><Icon className="h-[18px] w-[18px]" strokeWidth={2} /></span>
      <span className="min-w-0 flex-1 truncate text-sm font-semibold text-text">{label}</span>
      <ExternalLink className="h-4 w-4 shrink-0 text-muted" strokeWidth={2} />
    </a>
  );
}

// Drawn here: lucide has dropped its brand icons.
function GitHubMark({ className }: { className?: string }) {
  return (
    <svg viewBox="0 0 16 16" fill="currentColor" aria-hidden className={className}>
      <path d="M8 0C3.58 0 0 3.58 0 8c0 3.54 2.29 6.53 5.47 7.59.4.07.55-.17.55-.38 0-.19-.01-.82-.01-1.49-2.01.37-2.53-.49-2.69-.94-.09-.23-.48-.94-.82-1.13-.28-.15-.68-.52-.01-.53.63-.01 1.08.58 1.23.82.72 1.21 1.87.87 2.33.66.07-.52.28-.87.51-1.07-1.78-.2-3.64-.89-3.64-3.95 0-.87.31-1.59.82-2.15-.08-.2-.36-1.02.08-2.12 0 0 .67-.21 2.2.82.64-.18 1.32-.27 2-.27s1.36.09 2 .27c1.53-1.04 2.2-.82 2.2-.82.44 1.1.16 1.92.08 2.12.51.56.82 1.27.82 2.15 0 3.07-1.87 3.75-3.65 3.95.29.25.54.73.54 1.48 0 1.07-.01 1.93-.01 2.2 0 .21.15.46.55.38A8.01 8.01 0 0 0 16 8c0-4.42-3.58-8-8-8Z" />
    </svg>
  );
}
