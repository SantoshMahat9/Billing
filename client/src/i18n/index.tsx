import { createContext, useCallback, useContext, useEffect, useState, type ReactNode } from 'react';
import { ApiError } from '../services/api';
import type { Language } from '../types';
import { translations, type TranslationKey } from './translations';

const STORAGE_KEY = 'puja.language';

interface I18n {
  language: Language;
  /** The user picked a language on this device. */
  setLanguage: (language: Language) => void;
  /** Applies the shop default, unless the user already picked one. */
  applyDefault: (language: Language) => void;
  t: (key: TranslationKey) => string;
  errorText: (error: unknown) => string;
}

const I18nContext = createContext<I18n | null>(null);

export function LanguageProvider({ children }: { children: ReactNode }) {
  const [language, setState] = useState<Language>(() =>
    localStorage.getItem(STORAGE_KEY) === 'hi' ? 'hi' : 'en',
  );

  useEffect(() => {
    document.documentElement.lang = language;
  }, [language]);

  const setLanguage = useCallback((next: Language) => {
    localStorage.setItem(STORAGE_KEY, next);
    setState(next);
  }, []);

  const applyDefault = useCallback((next: Language) => {
    if (!localStorage.getItem(STORAGE_KEY)) setState(next);
  }, []);

  const t = (key: TranslationKey) => translations[language][key];

  const errorText = (error: unknown) => {
    if (!(error instanceof ApiError)) return t('errorGeneric');
    const key = `error${error.code}`;
    const message = key in translations.en ? t(key as TranslationKey) : t('errorGeneric');
    const details = error.details.map((d) => `${d.field}: ${d.message}`).join('; ');
    return details ? `${message} (${details})` : message;
  };

  return (
    <I18nContext value={{ language, setLanguage, applyDefault, t, errorText }}>
      {children}
    </I18nContext>
  );
}

export function useI18n(): I18n {
  const context = useContext(I18nContext);
  if (!context) throw new Error('useI18n must be used inside LanguageProvider');
  return context;
}
