import en from './messages/en.json';
import hi from './messages/hi.json';

export type Lang = 'en' | 'hi';
export type MessageKey = keyof typeof en.messages;

const catalogs: Record<Lang, Partial<Record<MessageKey, string>>> = {
  en: en.messages,
  hi: hi.messages,
};

/** The string for `key` in `lang`. Falls back to English when a translation is missing. */
export function t(key: MessageKey, lang: Lang = 'en'): string {
  return catalogs[lang][key] ?? en.messages[key];
}
