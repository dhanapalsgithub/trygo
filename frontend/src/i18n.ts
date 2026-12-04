import i18n from "i18next";
import { initReactI18next } from "react-i18next";

import { storage } from "@/src/utils/storage";

import en from "./locales/en.json";
import ta from "./locales/ta.json";

export const LANG_KEY = "app_lang";
export type Lang = "en" | "ta";

// Add a language: drop a JSON file in src/locales and register it here.
i18n.use(initReactI18next).init({
  resources: { en: { translation: en }, ta: { translation: ta } },
  lng: "en",
  fallbackLng: "en",
  interpolation: { escapeValue: false },
  returnNull: false,
});

export async function loadSavedLanguage() {
  const saved = (await storage.getItem(LANG_KEY, "en")) as Lang;
  if (saved && saved !== i18n.language) await i18n.changeLanguage(saved);
}

export async function setLanguage(lang: Lang) {
  await i18n.changeLanguage(lang);
  await storage.setItem(LANG_KEY, lang);
}

export default i18n;
