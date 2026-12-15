import { useTranslation } from "react-i18next";
import { useQuery } from "@tanstack/react-query";
import { Activity, History, Library, LogIn, LogOut, UserRound } from "lucide-react";
import type { SourceInfo } from "@shared/types";
import { hibiki } from "@/lib/hibiki";
import { LibrarySyncRow } from "@/features/sources/settings/LibrarySyncRow";
import { messageOf } from "@/features/sources/settings/rowParts";
import { ValueRow } from "@/features/sources/settings/SourceSettingsDialog";
import { useSourceAccount } from "@/features/sources/settings/useSourceAccount";
import { SettingsRow, SettingsSection } from "./primitives";

/** Where the settings page scrolls to when the account is asked for elsewhere (stores/settingsIntentStore). */
export const builtInSectionId = (sourceId: string) => `settings-source-${sourceId}`;

/** The accounts of the sources that are part of the app, beside the tracker's; none while they are switched off. */
export function BuiltInSourceSections() {
  const sources = useQuery({ queryKey: ["sources"], queryFn: () => hibiki.sources.list() });
  return <>{sources.data?.filter((source) => source.builtIn).map((source) => <BuiltInSourceSection key={source.id} source={source} />)}</>;
}

function BuiltInSourceSection({ source }: { source: SourceInfo }) {
  const { t } = useTranslation();
  const { account, signInWeb, signOut, error, busy } = useSourceAccount(source.id);
  const user = account.data ?? null;
  const shownError = error ?? (account.isError ? messageOf(account.error) : null);

  return (
    <div id={builtInSectionId(source.id)}>
      <SettingsSection>
        <SettingsRow icon={source.iconUrl ? <img src={source.iconUrl} alt="" className="h-[18px] w-[18px] object-contain" /> : <UserRound className="h-[18px] w-[18px]" strokeWidth={2} />}>
          <div className="flex items-start justify-between gap-3">
            <div className="min-w-0">
              <p className="text-sm font-semibold text-text">{source.name}</p>
              {user ? (
                <div className="mt-2 flex items-center gap-2.5">
                  {user.avatarUrl
                    ? <img src={user.avatarUrl} alt="" className="h-8 w-8 shrink-0 rounded-full object-cover" />
                    : <span className="h-8 w-8 shrink-0 rounded-full bg-text/10" />}
                  <div className="min-w-0">
                    <p className="truncate text-sm font-medium text-text">{user.name}</p>
                    {user.profileUrl && (
                      <a href={user.profileUrl} target="_blank" rel="noreferrer" className="text-xs text-muted transition-colors hover:text-text">
                        {t("sources.accountOpenProfile")}
                      </a>
                    )}
                  </div>
                </div>
              ) : (
                <p className="mt-0.5 text-xs leading-relaxed text-muted">{t("tracking.source.signedOutHint", { source: source.name })}</p>
              )}
            </div>
            {user && (
              <button
                onClick={() => signOut.mutate()}
                disabled={busy}
                className="flex shrink-0 items-center gap-1.5 rounded-lg px-2.5 py-1.5 text-xs font-semibold text-muted transition-colors hover:bg-text/[.06] hover:text-text disabled:opacity-50"
              >
                <LogOut className="h-3.5 w-3.5" strokeWidth={2} />
                {t("sources.accountSignOut")}
              </button>
            )}
          </div>
          {!user && !account.isLoading && (
            <button
              onClick={() => signInWeb.mutate()}
              disabled={busy}
              className="mt-3 flex items-center gap-2 rounded-lg bg-text/[.08] px-3 py-1.5 text-sm font-semibold text-text transition-colors hover:bg-text/[.14] disabled:opacity-50 mobile:rounded-full mobile:px-4 mobile:py-2"
            >
              <LogIn className="h-4 w-4" strokeWidth={2} />
              {signInWeb.isPending ? t("sources.accountSigningIn") : t("tracking.source.signIn", { source: source.name })}
            </button>
          )}
          {shownError && <p className="mt-2 select-text text-xs leading-relaxed text-rose-500">{shownError}</p>}
        </SettingsRow>
        {user && source.settings.map((row) => row.type === "LIBRARY_SYNC" ? (
          <SettingsRow key={row.key} icon={<Library className="h-[18px] w-[18px]" strokeWidth={2} />}><LibrarySyncRow sourceId={source.id} row={row} /></SettingsRow>
        ) : row.type === "ACTIVITY_SYNC" ? (
          <SettingsRow key={row.key} icon={<Activity className="h-[18px] w-[18px]" strokeWidth={2} />}><ValueRow sourceId={source.id} row={row} /></SettingsRow>
        ) : row.type === "HISTORY_SYNC" ? (
          <SettingsRow key={row.key} icon={<History className="h-[18px] w-[18px]" strokeWidth={2} />}><ValueRow sourceId={source.id} row={row} /></SettingsRow>
        ) : null)}
      </SettingsSection>
    </div>
  );
}
