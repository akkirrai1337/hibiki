// The interface language: one row per language, each named in itself and in the language used now.
import { useTranslation } from "react-i18next";
import { Check } from "lucide-react";
import { cn } from "@/lib/cn";
import { LOCALES, localeName, setLocale } from "@/lib/i18n";
import { SettingsGroup, SettingsSection } from "./primitives";

export function LanguageSection() {
  const { t, i18n } = useTranslation();
  return (
    <SettingsSection>
      <SettingsGroup>
        <div role="radiogroup" aria-label={t("settings.language")} className="divide-y divide-border">
          {LOCALES.map(({ code, nativeName }) => {
            const active = i18n.language === code;
            return (
              <button
                key={code}
                type="button"
                role="radio"
                aria-checked={active}
                onClick={() => setLocale(code)}
                className={cn("flex w-full items-center gap-3.5 px-5 py-3 text-left mobile:px-4 transition-colors hover:bg-text/4 active:bg-text/6", active && "bg-text/4")}
              >
                <span className={cn("flex h-9 w-9 shrink-0 items-center justify-center rounded-xl text-[12px] font-bold uppercase tracking-wide", active ? "bg-accent text-accent-fg" : "bg-text/[.07] text-muted")}>{code}</span>
                <span className="min-w-0 flex-1">
                  <span lang={code} className="block truncate text-sm font-semibold text-text">{nativeName}</span>
                  <span className="mt-0.5 block truncate text-xs text-muted">{localeName(code, i18n.language)}</span>
                </span>
                {active && <Check className="h-[18px] w-[18px] shrink-0 text-text" strokeWidth={2.5} />}
              </button>
            );
          })}
        </div>
      </SettingsGroup>
    </SettingsSection>
  );
}
