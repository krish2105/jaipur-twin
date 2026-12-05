import { describe, expect, it } from 'vitest';
import { t } from './i18n';
import en from './messages/en.json';
import hi from './messages/hi.json';

describe('message catalogs', () => {
  it('has the same keys in English and Hindi', () => {
    expect(Object.keys(hi.messages).sort()).toEqual(Object.keys(en.messages).sort());
  });

  it('has no empty string in either language', () => {
    for (const catalog of [en.messages, hi.messages]) {
      for (const [key, value] of Object.entries(catalog)) {
        expect(value.trim(), key).not.toBe('');
      }
    }
  });

  it('keeps Hindi flagged until a native speaker has read it', () => {
    expect(hi._meta.needs_native_review).toBe(true);
  });

  it('keeps the {count} placeholder in both subtitles', () => {
    expect(en.messages.subtitle).toContain('{count}');
    expect(hi.messages.subtitle).toContain('{count}');
  });
});

describe('t', () => {
  it('returns the string for the requested language', () => {
    expect(t('headline', 'en')).toBe(en.messages.headline);
    expect(t('headline', 'hi')).toBe(hi.messages.headline);
  });

  it('defaults to English', () => {
    expect(t('approve')).toBe('Approve');
  });
});
