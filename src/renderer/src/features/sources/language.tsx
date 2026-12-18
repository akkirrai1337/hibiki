// How a source's language is named, and the one-language choice the sources lists are narrowed by.
import { useEffect, useMemo, useState } from "react";
import { useTranslation } from "react-i18next";
import type { TFunction } from "i18next";

/**
 * A language tag as people read it: its own name and the English one. The platform knows the names of
 * every real language, so there is no list here to keep in step with the repositories; a tag it does
 * not know is shown as the tag.
 */
const labels = new Map<string, { native: string; english: string }>();
export function languageLabel(lang: string) {
  const cached = labels.get(lang);
  if (cached) return cached;
  const label = resolveLanguage(lang);
  if (labels.size < 512) labels.set(lang, label);
  return label;
}

function resolveLanguage(lang: string): { native: string; english: string } {
  const tag = lang.replace("_", "-");
  try {
    const native = new Intl.DisplayNames([tag], { type: "language" }).of(tag);
    const english = new Intl.DisplayNames(["en"], { type: "language" }).of(tag);
    if (native && english && native.toLowerCase() !== tag.toLowerCase()) {
      return { native: native.charAt(0).toLocaleUpperCase(tag) + native.slice(1), english };
    }
  } catch {
    // Not a language tag at all (a repository's own label): fall through to the tag itself.
  }
  return { native: lang.toUpperCase(), english: lang.toUpperCase() };
}

/** The short code shown next to a version: the tag in capitals, with Ukrainian as UA (the country people know it by). */
export function languageBadge(lang: string): string {
  return lang.toLowerCase() === "uk" ? "UA" : lang.toUpperCase();
}

/** The choice that shows every language at once. */
export const ALL_LANGUAGES = "all-languages";
// Sources in many languages at once ("all" in Aniyomi's terms) share an option of their own.
const MULTI = new Set(["all", "multi", "mul"]);
const MULTI_KEY = "all";

/** The option a source falls under: its language, or the shared one for sources in many. */
export function languageKey(lang: string | null | undefined): string {
  const key = (lang ?? "").toLowerCase();
  return MULTI.has(key) ? MULTI_KEY : key;
}

/** Whether a source's language is the interface's one; the interface has no regions, so "pt" takes "pt-br". */
function isInterfaceLanguage(lang: string, interfaceLanguage: string): boolean {
  return lang === interfaceLanguage || lang.split(/[-_]/)[0] === interfaceLanguage;
}

/** A source's language as a row shows it: the short code, or "many languages". */
export function sourceLanguageText(t: TFunction, lang: string | null | undefined): string {
  if (!lang) return "";
  return MULTI.has(lang.toLowerCase()) ? t("onboarding.sources.multiLanguage") : languageBadge(lang);
}

/**
 * One language to narrow a list of sources to, picked from the languages the list actually has. It
 * starts on the interface's language when there are sources in it, else on all of them; a pick of
 * one's own is kept until the interface's language changes.
 */
export function useLanguageChoice(extensions: readonly { lang?: string | null }[]) {
  const { t, i18n } = useTranslation();
  const languages = useMemo(() => {
    const counts = new Map<string, number>();
    for (const extension of extensions) {
      const key = languageKey(extension.lang);
      if (key) counts.set(key, (counts.get(key) ?? 0) + 1);
    }
    // The interface's language leads, sources in many languages come last, the rest by how many there are.
    const rank = (lang: string) => (isInterfaceLanguage(lang, i18n.language) ? -1 : lang === MULTI_KEY ? 1 : 0);
    return [...counts.entries()].sort((a, b) => rank(a[0]) - rank(b[0]) || b[1] - a[1]).map(([lang]) => lang);
  }, [extensions, i18n.language]);

  const [picked, setPicked] = useState<string | null>(null);
  useEffect(() => setPicked(null), [i18n.language]);
  const language = picked ?? languages.find((lang) => isInterfaceLanguage(lang, i18n.language)) ?? ALL_LANGUAGES;
  const options = [
    { value: ALL_LANGUAGES, label: t("onboarding.sources.allLanguages") },
    ...languages.map((lang) => ({
      value: lang,
      label: lang === MULTI_KEY ? t("onboarding.sources.multiLanguage") : languageLabel(lang).native,
      lang: lang === MULTI_KEY ? undefined : lang,
    })),
  ];
  const matches = (extension: { lang?: string | null }) => language === ALL_LANGUAGES || languageKey(extension.lang) === language;
  return { language, setLanguage: setPicked, options, hasLanguages: languages.length > 0, matches };
}
