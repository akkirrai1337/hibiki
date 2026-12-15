// The source settings' account row: sign in (login/password or a web window), the account, sign out.
import { useState } from "react";
import { useTranslation } from "react-i18next";
import { AnimatePresence, motion } from "motion/react";
import { LogOut, UserRound } from "lucide-react";
import type { SourceSetting } from "@shared/types";
import { RowHeader } from "./rowParts";
import { useSourceAccount } from "./useSourceAccount";

/** Same per-language fallback as useSourceText, for the ACCOUNT row's own field labels - most
 * sources leave both unset and get the app's generic "Login"/"Password" wording. */
function useAccountFieldLabels(row: SourceSetting): { login: string; password: string } {
  const { t, i18n } = useTranslation();
  const language = i18n.language.split("-")[0];
  return {
    login: row.loginLabelI18n?.[language] ?? row.loginLabel ?? t("sources.accountLogin"),
    password: row.passwordLabelI18n?.[language] ?? row.passwordLabel ?? t("sources.accountPassword"),
  };
}

export function AccountRow({ sourceId, row }: { sourceId: string; row: SourceSetting }) {
  const { t } = useTranslation();
  const fieldLabels = useAccountFieldLabels(row);
  const [login, setLogin] = useState("");
  const [password, setPassword] = useState("");
  const { account, signIn, signInWeb, signOut, error, busy } = useSourceAccount(sourceId);
  const signedIn = account.data ?? null;

  return (
    <div className="flex flex-col gap-3 rounded-xl border border-border p-4">
      <RowHeader row={row} />
      <AnimatePresence mode="wait" initial={false}>
        {account.isLoading ? (
          <p key="loading" className="text-sm text-muted">…</p>
        ) : signedIn ? (
          <motion.div key="in" initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }} className="flex items-center gap-3">
            <div className="flex h-9 w-9 shrink-0 items-center justify-center overflow-hidden rounded-full bg-text/[.06]">
              {signedIn.avatarUrl ? (
                <img src={signedIn.avatarUrl} alt="" className="h-full w-full object-cover" />
              ) : (
                <UserRound className="h-4 w-4 text-muted" strokeWidth={1.75} />
              )}
            </div>
            <div className="min-w-0 flex-1">
              <p className="truncate text-sm font-bold text-text">{signedIn.name}</p>
              {signedIn.profileUrl && (
                <a href={signedIn.profileUrl} target="_blank" rel="noreferrer" className="truncate text-xs text-muted hover:text-text">
                  {t("sources.accountOpenProfile")}
                </a>
              )}
            </div>
            <button
              onClick={() => signOut.mutate()}
              disabled={busy}
              className="flex shrink-0 items-center gap-1.5 rounded-lg border border-border px-2.5 py-1.5 text-xs font-bold text-text/80 transition-colors hover:bg-text/[.06] disabled:opacity-50"
            >
              <LogOut className="h-3.5 w-3.5" strokeWidth={2} />
              {t("sources.accountSignOut")}
            </button>
          </motion.div>
        ) : row.webLoginUrl ? (
          <motion.div key="out-web" initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }}>
            <button
              onClick={() => signInWeb.mutate()}
              disabled={busy}
              className="w-full rounded-lg bg-text px-3 py-2 text-sm font-bold text-bg transition-opacity hover:opacity-90 disabled:opacity-50"
            >
              {signInWeb.isPending ? t("sources.accountSigningIn") : t("sources.accountSignInOnSite")}
            </button>
          </motion.div>
        ) : (
          <motion.form
            key="out"
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            onSubmit={(event) => {
              event.preventDefault();
              if (login.trim().length > 0 && password.length > 0) signIn.mutate({ login, password }, { onSuccess: () => setPassword("") });
            }}
            className="flex flex-col gap-2"
          >
            <input
              value={login}
              onChange={(event) => setLogin(event.target.value)}
              placeholder={fieldLabels.login}
              autoComplete="username"
              className="w-full rounded-lg border border-border bg-text/[.04] px-3 py-2 text-sm text-text outline-none focus:border-accent"
            />
            <input
              value={password}
              onChange={(event) => setPassword(event.target.value)}
              placeholder={fieldLabels.password}
              type="password"
              autoComplete="current-password"
              className="w-full rounded-lg border border-border bg-text/[.04] px-3 py-2 text-sm text-text outline-none focus:border-accent"
            />
            <button
              type="submit"
              disabled={busy || login.trim().length === 0 || password.length === 0}
              className="self-end rounded-lg bg-text px-3 py-1.5 text-xs font-bold text-bg transition-opacity hover:opacity-90 disabled:opacity-50"
            >
              {t("sources.accountSignIn")}
            </button>
          </motion.form>
        )}
      </AnimatePresence>
      {/* The source's own message, not a generic failure: "no user with that login" is worth
          reading, and only the source knows it. */}
      {error && <p className="select-text text-xs text-rose-400">{error}</p>}
    </div>
  );
}
