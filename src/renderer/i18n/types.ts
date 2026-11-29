export type Locale = 'en' | 'ru' | 'kk' | 'be' | 'uk' | 'uz' | 'ky' | 'az' | 'tr' | 'de' | 'es' | 'fr';

export const LOCALES: { id: Locale; label: string; native: string }[] = [
  { id: 'en', label: 'English', native: 'English' },
  { id: 'ru', label: 'Russian', native: 'Русский' },
  { id: 'kk', label: 'Kazakh', native: 'Қазақша' },
  { id: 'be', label: 'Belarusian', native: 'Беларуская' },
  { id: 'uk', label: 'Ukrainian', native: 'Українська' },
  { id: 'uz', label: 'Uzbek', native: 'Oʻzbekcha' },
  { id: 'ky', label: 'Kyrgyz', native: 'Кыргызча' },
  { id: 'az', label: 'Azerbaijani', native: 'Azərbaycanca' },
  { id: 'tr', label: 'Turkish', native: 'Türkçe' },
  { id: 'de', label: 'German', native: 'Deutsch' },
  { id: 'es', label: 'Spanish', native: 'Español' },
  { id: 'fr', label: 'French', native: 'Français' },
];

export const DEFAULT_LOCALE: Locale = 'ru';

/** Flat key → string map. Interpolation: {name} */
export type Messages = Record<string, string>;
