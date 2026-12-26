import i18n from "i18next";
import { initReactI18next } from "react-i18next";
import ru from "@/locales/ru.json";
import en from "@/locales/en.json";
import uk from "@/locales/uk.json";
import es from "@/locales/es.json";
import pt from "@/locales/pt.json";
import id from "@/locales/id.json";
import fr from "@/locales/fr.json";

/**
 * Every language of the interface, in the order the settings list them. Adding one is its JSON file
 * and a line here: the picker, the detection and i18next all read this list.
 */
export const LOCALES = [
  { code: "ru", nativeName: "Русский", messages: ru },
  { code: "en", nativeName: "English", messages: en },
  { code: "uk", nativeName: "Українська", messages: uk },
  { code: "es", nativeName: "Español", messages: es },
  { code: "pt", nativeName: "Português (Brasil)", messages: pt },
  { code: "id", nativeName: "Bahasa Indonesia", messages: id },
  { code: "fr", nativeName: "Français", messages: fr },
] as const;
export type Locale = (typeof LOCALES)[number]["code"];

const STORAGE_KEY = "hibiki-language";

function isLocale(value: string): value is Locale {
  return LOCALES.some((locale) => locale.code === value);
}

function detectInitialLocale(): Locale {
  const stored = localStorage.getItem(STORAGE_KEY);
  if (stored && isLocale(stored)) return stored;
  const browserLang = navigator.language.slice(0, 2).toLowerCase();
  if (isLocale(browserLang)) return browserLang;
  return "en";
}

i18n.use(initReactI18next).init({
  resources: Object.fromEntries(LOCALES.map(({ code, messages }) => [code, { translation: messages }])),
  lng: detectInitialLocale(),
  // A string a translation lacks comes from the language its readers are likelier to know.
  fallbackLng: { en: ["ru"], uk: ["ru"], default: ["en"] },
  interpolation: { escapeValue: false },
});

export function setLocale(locale: Locale): void {
  i18n.changeLanguage(locale);
  localStorage.setItem(STORAGE_KEY, locale);
}

/** A language's name in the interface's current language ("Английский" for en in Russian). */
export function localeName(code: Locale, inLanguage: string): string {
  const name = new Intl.DisplayNames([inLanguage], { type: "language" }).of(code) ?? code;
  return name.charAt(0).toLocaleUpperCase(inLanguage) + name.slice(1);
}

const searchable = (text: string) => text.normalize("NFD").replace(/\p{Diacritic}/gu, "").toLowerCase();

/** The languages a search names: in themselves, in the interface's language, in English, or by code. */
export function findLocales(query: string, inLanguage: string) {
  const wanted = searchable(query.trim());
  return LOCALES.filter(({ code, nativeName }) =>
    [nativeName, localeName(code, inLanguage), localeName(code, "en"), code].some((name) => searchable(name).includes(wanted)));
}

export default i18n;
