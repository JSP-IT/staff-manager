import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from 'react';
import type { Locale } from '../api/types.ts';
import { en, type MessageKey } from './en.ts';
import { fi } from './fi.ts';

const dictionaries = { en, fi } as const;
const STORAGE_KEY = 'sm.locale';

export type Translate = (key: MessageKey, vars?: Record<string, string | number>) => string;

interface I18n {
  locale: Locale;
  setLocale: (l: Locale) => void;
  t: Translate;
  /** Formats YYYY-MM-DD as a localized date. */
  formatDate: (date: string) => string;
  /** Formats a UTC timestamp as local date and time. */
  formatDateTime: (iso: string) => string;
}

const I18nContext = createContext<I18n | null>(null);

function initialLocale(): Locale {
  const stored = typeof localStorage !== 'undefined' ? localStorage.getItem(STORAGE_KEY) : null;
  if (stored === 'en' || stored === 'fi') return stored;
  return typeof navigator !== 'undefined' && navigator.language.toLowerCase().startsWith('fi') ? 'fi' : 'en';
}

/**
 * Translates a message. When `count` (or `n`) is 1 and the message has a singular form under `<key>.one`, that form is
 * used: "1 person", "1 henkilö".
 */
export function translate(locale: Locale, key: MessageKey, vars?: Record<string, string | number>): string {
  const amount = vars?.count ?? vars?.n;
  const one = `${key}.one`;
  if (amount === 1 && one in en) key = one as MessageKey;
  let s: string = dictionaries[locale][key] ?? en[key] ?? key;
  // Numbers have a decimal comma and a real minus sign in Finnish.
  const text = (v: string | number) => (typeof v === 'number' ? v.toLocaleString(locale === 'fi' ? 'fi-FI' : 'en-GB', { useGrouping: false }) : v);
  if (vars) for (const [k, v] of Object.entries(vars)) s = s.replaceAll(`{${k}}`, text(v));
  return s;
}

export function I18nProvider({ children, locale: forced }: { children: ReactNode; locale?: Locale }) {
  const [locale, setLocaleState] = useState<Locale>(forced ?? initialLocale);

  useEffect(() => {
    document.documentElement.lang = locale;
    document.title = dictionaries[locale]['app.name'];
  }, [locale]);

  const setLocale = useCallback((l: Locale) => {
    setLocaleState(l);
    try {
      localStorage.setItem(STORAGE_KEY, l);
    } catch {
      // storage unavailable
    }
  }, []);

  const value = useMemo<I18n>(() => {
    const tag = locale === 'fi' ? 'fi-FI' : 'en-GB';
    const short = new Intl.DateTimeFormat(tag, { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' });
    const dateTime = new Intl.DateTimeFormat(tag, { day: 'numeric', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' });
    return {
      locale,
      setLocale,
      t: (key, vars) => translate(locale, key, vars),
      formatDate: (date) => {
        const d = new Date(`${date.slice(0, 10)}T00:00:00Z`);
        if (Number.isNaN(d.getTime())) return date;
        return short.format(d);
      },
      formatDateTime: (iso) => {
        const d = new Date(iso);
        return Number.isNaN(d.getTime()) ? iso : dateTime.format(d);
      },
    };
  }, [locale, setLocale]);

  return <I18nContext.Provider value={value}>{children}</I18nContext.Provider>;
}

export function useI18n(): I18n {
  const ctx = useContext(I18nContext);
  if (!ctx) throw new Error('useI18n must be used inside I18nProvider');
  return ctx;
}

export type { MessageKey };
