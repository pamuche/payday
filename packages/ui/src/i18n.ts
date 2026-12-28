import i18n from "i18next";
import { initReactI18next } from "react-i18next";
import de from "./locales/de.json";
import en from "./locales/en.json";

export const LANGUAGES = { de: "Deutsch", en: "English" } as const;
export type Language = keyof typeof LANGUAGES;

/** The browser's language setting, for a company without one and without a company. */
export function browserLanguage(): Language {
  const saved = localStorage.getItem("payday.language");
  if (saved === "de" || saved === "en") return saved;
  return navigator.language.startsWith("de") ? "de" : "en";
}

void i18n.use(initReactI18next).init({
  resources: { de: { translation: de }, en: { translation: en } },
  lng: browserLanguage(),
  fallbackLng: "de",
  interpolation: { escapeValue: false },
});

export function saveLanguage(lang: Language): void {
  localStorage.setItem("payday.language", lang);
}

export function applyLanguage(lang: Language): void {
  document.documentElement.lang = lang;
  if (i18n.language !== lang) void i18n.changeLanguage(lang);
}

export default i18n;
