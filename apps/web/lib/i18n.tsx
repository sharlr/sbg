'use client';
import { createContext, useCallback, useContext, useEffect, useState, type ReactNode } from 'react';

export type Locale = 'fr' | 'en';
interface I18n {
  locale: Locale;
  setLocale: (l: Locale) => void;
  /** Inline bilingual text: tr('Save', 'Enregistrer'). */
  tr: (en: string, fr: string) => string;
  /** Pick from an [en, fr] pair (labels coming from the API). */
  L: (pair: readonly [string, string] | string[] | undefined) => string;
}

const Ctx = createContext<I18n | null>(null);
const KEY = 'sbg.locale';

export function I18nProvider({ children }: { children: ReactNode }) {
  const [locale, set] = useState<Locale>('fr');
  useEffect(() => {
    const saved = localStorage.getItem(KEY);
    if (saved === 'en' || saved === 'fr') set(saved);
  }, []);
  useEffect(() => { document.documentElement.lang = locale; }, [locale]);
  const setLocale = useCallback((l: Locale) => { localStorage.setItem(KEY, l); set(l); }, []);
  const tr = useCallback((en: string, fr: string) => (locale === 'fr' ? fr : en), [locale]);
  const L = useCallback((pair: readonly [string, string] | string[] | undefined) => (pair ? (locale === 'fr' ? pair[1] : pair[0]) ?? '' : ''), [locale]);
  return <Ctx.Provider value={{ locale, setLocale, tr, L }}>{children}</Ctx.Provider>;
}

export function useI18n() {
  const c = useContext(Ctx);
  if (!c) throw new Error('I18nProvider missing');
  return c;
}
