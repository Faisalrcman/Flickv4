import { useSyncExternalStore } from 'react';

/** Tiny global store so SubtitleOverlay can show fallback status without
 * threading new props through PlayerCore. */
export interface TranslationStatus {
  translating: boolean;
  error: string | null;
  autoApplied: boolean;
}

const INITIAL: TranslationStatus = {
  translating: false,
  error: null,
  autoApplied: false,
};

let status: TranslationStatus = INITIAL;
const listeners = new Set<() => void>();

const emit = () => listeners.forEach((listener) => listener());

export const getTranslationStatus = (): TranslationStatus => status;

export const subscribeTranslationStatus = (listener: () => void) => {
  listeners.add(listener);
  return () => listeners.delete(listener);
};

export const setTranslationStatus = (patch: Partial<TranslationStatus>) => {
  status = { ...status, ...patch };
  emit();
};

export const resetTranslationStatus = () => {
  status = INITIAL;
  emit();
};

export const useTranslationStatus = (): TranslationStatus =>
  useSyncExternalStore(
    subscribeTranslationStatus,
    getTranslationStatus,
    getTranslationStatus,
  );
