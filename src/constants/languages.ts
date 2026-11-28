/**
 * Curated list of subtitle languages exposed as the default-language options
 * in Settings. `code` is an ISO 639-1 value understood by the Wyzie API; an
 * empty code represents "None" (no auto-selection).
 */
export interface SubLanguage {
  code: string;
  label: string;
}

export const SUBTITLE_LANGUAGES: SubLanguage[] = [
  { code: '', label: 'None' },
  { code: 'en', label: 'English' },
  { code: 'es', label: 'Spanish' },
  { code: 'fr', label: 'French' },
  { code: 'de', label: 'German' },
  { code: 'pt', label: 'Portuguese' },
  { code: 'it', label: 'Italian' },
  { code: 'ja', label: 'Japanese' },
  { code: 'ko', label: 'Korean' },
  { code: 'zh', label: 'Chinese' },
  { code: 'ar', label: 'Arabic' },
  { code: 'hi', label: 'Hindi' },
  { code: 'id', label: 'Indonesian' },
];

export const getLanguageLabel = (code: string): string =>
  SUBTITLE_LANGUAGES.find((l) => l.code === code)?.label ?? 'None';

/** Best-effort ISO 639-1 from a human subtitle label (e.g. "English Hi"). */
export const languageFromLabel = (label: string): string => {
  const lower = String(label || '').toLowerCase();
  // OpenSubtitles/Vdrk labels can be "Indonesian", "Bahasa Indonesia", or
  // simply "ID". Match those before the generic two-letter fallback.
  if (/indonesian|bahasa\s*indonesia|\bid\b/.test(lower)) return 'id';
  const known = SUBTITLE_LANGUAGES.find(
    (l) => l.code && lower.includes(l.label.toLowerCase()),
  );
  if (known) return known.code;
  return lower.slice(0, 2);
};
