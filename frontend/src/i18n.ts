import i18n from "i18next";
import { initReactI18next } from "react-i18next";
import LanguageDetector from "i18next-browser-languagedetector";

// eslint-disable-next-line @typescript-eslint/no-explicit-any
const resources: Record<string, { translation: any }> = {};

// Static import of all locale files at build time — no runtime HTTP fetch.
const modules = import.meta.glob<{ default: Record<string, unknown> }>(
  "./locales/*/translation.json",
  { eager: true },
);
for (const [path, mod] of Object.entries(modules)) {
  const locale = path.match(/locales\/([^/]+)\//)?.[1];
  if (locale) resources[locale] = { translation: mod.default };
}

i18n
  .use(initReactI18next)
  .use(LanguageDetector)
  .init({
    resources,
    fallbackLng: "en",
    supportedLngs: ["en", "zh", "fr", "es", "ru"],
    interpolation: { escapeValue: false },
    detection: {
      order: ["localStorage", "navigator", "htmlTag"],
      caches: ["localStorage"],
    },
  });

export default i18n;
