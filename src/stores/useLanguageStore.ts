import { create } from 'zustand';
import { createJSONStorage, persist } from 'zustand/middleware';
import type { AppLanguage } from '../i18n/language';

interface LanguageStore {
  language: AppLanguage | null;
  setLanguage: (language: AppLanguage) => void;
}

// This is a browser preference, not the organization's accounting locale.
export const useLanguageStore = create<LanguageStore>()(
  persist(
    (set) => ({ language: null, setLanguage: (language) => set({ language }) }),
    {
      name: 'msm-ui-language',
      storage: createJSONStorage(() => localStorage),
      partialize: (state) => ({ language: state.language }),
    },
  ),
);

/**
 * Back-office screens are only translated in a few places (login, dashboard),
 * so offering Bahasa Indonesia there produced a half-translated app. Until the
 * remaining screens are translated, the back office stays in English whatever
 * the stored preference is. The POS is fully translated and keeps reading
 * `useLanguageStore` directly.
 */
export const BACK_OFFICE_LANGUAGE_SWITCH_ENABLED = false;

export function useBackOfficeLanguage(): AppLanguage {
  const language = useLanguageStore((state) => state.language);
  return BACK_OFFICE_LANGUAGE_SWITCH_ENABLED ? language ?? 'en' : 'en';
}
