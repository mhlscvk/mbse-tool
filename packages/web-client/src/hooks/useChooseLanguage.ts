import { useCallback } from 'react';
import { api } from '../services/api-client.js';
import { useAuthStore } from '../store/auth.js';
import { useI18nStore } from '../store/i18n.js';
import type { SupportedLanguage } from '../i18n/index.js';

export const LANGUAGE_LABEL_KEYS: Record<SupportedLanguage, string> = { tr: 'nav.language_tr', en: 'nav.language_en' };

/** Changes the language here and, for a signed-in user, in their account. */
export function useChooseLanguage(): (lang: SupportedLanguage) => void {
  const setLanguage = useI18nStore((s) => s.setLanguage);
  const token = useAuthStore((s) => s.token);
  return useCallback((lang) => {
    setLanguage(lang);
    // Silent: localStorage still keeps it
    if (token) api.users.updatePreferences(lang).catch(() => {});
  }, [setLanguage, token]);
}
