/**
 * Interface language: one i18next instance, two hand-written dictionaries.
 *
 * The language is a device preference, not synced content — a shared account
 * opened on a borrowed laptop should not change that laptop's UI language. It is
 * stored in `localStorage`.
 *
 * The default is Chinese, not the browser's language: Stream was written in
 * Chinese and every existing user is reading a Chinese interface today. Silently
 * switching them to English because their OS reports `en-US` would be a
 * regression dressed up as a feature. The switch is one click away, and the
 * choice sticks.
 */
import i18n from 'i18next';
import { initReactI18next } from 'react-i18next';
import { en, zh } from './resources.js';

export const LANGUAGES = ['zh', 'en'] as const;
export type Language = (typeof LANGUAGES)[number];

const STORAGE_KEY = 'stream.language';

export function isLanguage(value: unknown): value is Language {
  return value === 'zh' || value === 'en';
}

function initialLanguage(): Language {
  try {
    const stored = window.localStorage.getItem(STORAGE_KEY);
    if (isLanguage(stored)) return stored;
  } catch {
    // Private mode / disabled storage: the default still applies.
  }
  return 'zh';
}

void i18n.use(initReactI18next).init({
  resources: {
    zh: { translation: zh },
    en: { translation: en },
  },
  lng: initialLanguage(),
  fallbackLng: 'zh',
  interpolation: { escapeValue: false },
  returnNull: false,
});

export function setLanguage(language: Language): void {
  void i18n.changeLanguage(language);
  try {
    window.localStorage.setItem(STORAGE_KEY, language);
  } catch {
    // A preference that cannot be persisted is still applied for this session.
  }
  document.documentElement.lang = language === 'zh' ? 'zh-CN' : 'en';
}

document.documentElement.lang = i18n.language === 'zh' ? 'zh-CN' : 'en';

export { i18n };
