import { TRANSLATION_CONFIG } from '@/src/config/env';
import { setTranslationStatus } from '@/src/hooks/useTranslationStatus';
import type { SubtitleCue } from '@/src/utils/subtitles';

interface TranslateArgs {
  cues: SubtitleCue[];
  sourceLanguage?: string;
  targetLanguage?: string;
}

/**
 * Calls our own Cloudflare Worker, which holds the Gemini API key server-side.
 * Only cue *text* is sent; timings stay on the device. The Worker returns one
 * string per input cue, in the same order.
 */
class GeminiProxyServiceImpl {
  async translateCues({
    cues,
    sourceLanguage = 'en',
    targetLanguage = 'id',
  }: TranslateArgs): Promise<SubtitleCue[]> {
    if (!TRANSLATION_CONFIG.PROXY_URL) {
      throw new Error('Translation proxy is not configured.');
    }
    if (cues.length === 0) return [];

    setTranslationStatus({ translating: true, error: null });
    const controller = new AbortController();
    const timer = setTimeout(
      () => controller.abort(),
      TRANSLATION_CONFIG.TIMEOUT,
    );

    try {
      const response = await fetch(TRANSLATION_CONFIG.PROXY_URL, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          cues: cues.map((cue) => cue.text),
          sourceLanguage,
          targetLanguage,
        }),
        signal: controller.signal,
      });
      if (!response.ok) {
        throw new Error(`Translation proxy failed (${response.status})`);
      }
      const data = (await response.json()) as { translated?: unknown };
      const translated = Array.isArray(data.translated)
        ? data.translated
        : null;
      if (!translated || translated.length !== cues.length) {
        throw new Error('Unexpected translation response.');
      }
      return cues.map((cue, index) => ({
        ...cue,
        text: String(translated[index] ?? '').trim() || cue.text,
      }));
    } catch (error) {
      const message =
        error instanceof Error ? error.message : 'Translation failed.';
      setTranslationStatus({ error: message });
      throw error;
    } finally {
      clearTimeout(timer);
      setTranslationStatus({ translating: false });
    }
  }
}

export const GeminiProxyService = new GeminiProxyServiceImpl();
