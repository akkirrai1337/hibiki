// The interface language: one row per language, each named in itself and in the language used now.
import { useState } from "react";
import { useTranslation } from "react-i18next";
import { Check, Search, X } from "lucide-react";
import { cn } from "@/lib/cn";
import { LocaleFlag } from "@/components/LocaleFlag";
import { findLocales, localeName, setLocale } from "@/lib/i18n";
import { SettingsGroup, SettingsSection } from "./primitives";

export function LanguageSection() {
  const { t, i18n } = useTranslation();
  const [query, setQuery] = useState("");
  const locales = findLocales(query, i18n.language);
  return (
    <SettingsSection>
      <label className="flex h-10 items-center gap-2.5 rounded-xl border border-border bg-text/3 px-3.5 text-muted transition-colors focus-within:border-text/30 mobile:h-11">
        <Search className="h-4 w-4 shrink-0" strokeWidth={2} />
        <input
          value={query}
          onChange={(event) => setQuery(event.target.value)}
          onKeyDown={(event) => {
            // Clears the search first; the next one closes the settings.
            if (event.key === "Escape" && query) {
              event.preventDefault();
              setQuery("");
            }
          }}
          placeholder={t("settings.findLanguage")}
          aria-label={t("settings.findLanguage")}
          className="min-w-0 flex-1 bg-transparent text-sm text-text outline-hidden placeholder:text-muted"
        />
        {query && (
          <button type="button" onClick={() => setQuery("")} aria-label={t("common.close")} className="-mr-1 flex h-7 w-7 items-center justify-center text-muted hover:text-text">
            <X className="h-4 w-4" strokeWidth={2.25} />
          </button>
        )}
      </label>
      {locales.length === 0 ? <p className="px-1 pt-2 text-[13px] text-muted">{t("settings.search.empty")}</p> : <SettingsGroup>
        <div role="radiogroup" aria-label={t("settings.language")} className="divide-y divide-border">
          {locales.map(({ code, nativeName }) => {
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
                <LocaleFlag locale={code} className="h-[27px] w-9" />
                <span className="min-w-0 flex-1">
                  <span lang={code} className="block truncate text-sm font-semibold text-text">{nativeName}</span>
                  <span className="mt-0.5 block truncate text-xs text-muted">{localeName(code, i18n.language)}</span>
                </span>
                {active && <Check className="h-[18px] w-[18px] shrink-0 text-text" strokeWidth={2.5} />}
              </button>
            );
          })}
        </div>
      </SettingsGroup>}
    </SettingsSection>
  );
}
