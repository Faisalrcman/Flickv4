import { TRANSLATION_CONFIG } from '@/src/config/env';
import { setTranslationStatus } from '@/src/hooks/useTranslationStatus';
import type { SubtitleCue } from '@/src/utils/subtitles';

interface TranslateArgs {
  cues: SubtitleCue[];
  sourceLanguage?: string;
  targetLanguage?: string;
}

/** Worker limits: keep every request comfortably inside them. */
const BATCH_SIZE = 30;
const MAX_BATCH_CHARS = 9000;
const MAX_CUE_CHARS = 500;

interface Batch {
  cues: SubtitleCue[];
  indices: number[];
}

/**
 * Calls our own Cloudflare Worker, which holds the Gemini API key server-side.
 * Only cue *text* is sent; timings stay on the device. Long subtitle files are
 * split into batches because the Worker caps each request at 60 cues.
 */
class GeminiProxyServiceImpl {
  private async translateBatch(
    texts: string[],
    sourceLanguage: string,
    targetLanguage: string,
  ): Promise<string[]> {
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
          cues: texts,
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
      if (!translated || translated.length !== texts.length) {
        throw new Error('Unexpected translation response.');
      }
      return translated.map(
        (text, index) => String(text ?? '').trim() || texts[index],
      );
    } finally {
      clearTimeout(timer);
    }
  }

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

    // Build batches while remembering original indices so cue timings/order
    // never change. Empty cues keep their original text and aren't sent.
    const batches: Batch[] = [];
    let current: Batch = { cues: [], indices: [] };
    let currentChars = 0;

    const pushBatch = () => {
      if (current.cues.length > 0) batches.push(current);
      current = { cues: [], indices: [] };
      currentChars = 0;
    };

    cues.forEach((cue, index) => {
      const text = cue.text.slice(0, MAX_CUE_CHARS);
      if (!text.trim()) return;
      if (
        current.cues.length >= BATCH_SIZE ||
        currentChars + text.length > MAX_BATCH_CHARS
      ) {
        pushBatch();
      }
      current.cues.push({ ...cue, text });
      current.indices.push(index);
      currentChars += text.length;
    });
    pushBatch();

    try {
      const output = cues.slice();
      // Sequential requests avoid bursting the Worker's rate limit and make
      // failures easier to attribute to one batch.
      for (const batch of batches) {
        const translated = await this.translateBatch(
          batch.cues.map((cue) => cue.text),
          sourceLanguage,
          targetLanguage,
        );
        translated.forEach((text, i) => {
          const index = batch.indices[i];
          output[index] = { ...batch.cues[i], text };
        });
      }
      return output;
    } catch (error) {
      const message =
        error instanceof Error ? error.message : 'Translation failed.';
      setTranslationStatus({ error: message });
      throw error;
    } finally {
      setTranslationStatus({ translating: false });
    }
  }
}

export const GeminiProxyService = new GeminiProxyServiceImpl();
