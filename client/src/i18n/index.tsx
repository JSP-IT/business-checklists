import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from 'react';
import type { Locale } from '../api/types.ts';
import { en, type MessageKey } from './en.ts';
import { fi } from './fi.ts';

const dictionaries = { en, fi } as const;
const STORAGE_KEY = 'bc.locale';

export type Translate = (key: MessageKey, vars?: Record<string, string | number>) => string;

interface I18n {
  locale: Locale;
  setLocale: (l: Locale) => void;
  t: Translate;
  /** Formats YYYY-MM-DD as a localized date. */
  formatDate: (date: string, style?: 'short' | 'long') => string;
  /** Formats a UTC timestamp as local date and time. */
  formatDateTime: (iso: string) => string;
  /** Formats a UTC timestamp as local time of day. */
  formatTime: (iso: string) => string;
  /** Month name, 1–12. */
  monthName: (month: number) => string;
}

const I18nContext = createContext<I18n | null>(null);

function initialLocale(): Locale {
  const stored = typeof localStorage !== 'undefined' ? localStorage.getItem(STORAGE_KEY) : null;
  if (stored === 'en' || stored === 'fi') return stored;
  return typeof navigator !== 'undefined' && navigator.language.toLowerCase().startsWith('fi') ? 'fi' : 'en';
}

/**
 * Translates a message. When `count` (or `n`) is 1 and the message has a singular form under `<key>.one`, that form is
 * used: "1 active schedule", "1 aktiivinen aikataulu".
 */
export function translate(locale: Locale, key: MessageKey, vars?: Record<string, string | number>): string {
  const amount = vars?.count ?? vars?.n;
  const one = `${key}.one`;
  if (amount === 1 && one in en) key = one as MessageKey;
  let s: string = dictionaries[locale][key] ?? en[key] ?? key;
  if (vars) for (const [k, v] of Object.entries(vars)) s = s.replaceAll(`{${k}}`, String(v));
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
    const long = new Intl.DateTimeFormat(tag, { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC' });
    const dateTime = new Intl.DateTimeFormat(tag, { day: 'numeric', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' });
    const time = new Intl.DateTimeFormat(tag, { hour: '2-digit', minute: '2-digit' });
    const month = new Intl.DateTimeFormat(tag, { month: 'long', timeZone: 'UTC' });
    return {
      locale,
      setLocale,
      t: (key, vars) => translate(locale, key, vars),
      formatDate: (date, style = 'short') => {
        const d = new Date(`${date.slice(0, 10)}T00:00:00Z`);
        if (Number.isNaN(d.getTime())) return date;
        return (style === 'long' ? long : short).format(d);
      },
      formatDateTime: (iso) => {
        const d = new Date(iso);
        return Number.isNaN(d.getTime()) ? iso : dateTime.format(d);
      },
      formatTime: (iso) => {
        const d = new Date(iso);
        return Number.isNaN(d.getTime()) ? iso : time.format(d);
      },
      monthName: (m) => month.format(new Date(Date.UTC(2026, m - 1, 1))),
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
