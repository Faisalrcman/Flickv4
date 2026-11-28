import { Directory, File, Paths } from 'expo-file-system';
import { OPENSUBTITLES_CONFIG } from '@/src/config/env';
import {
  SUBTITLE_FETCH_HEADERS,
  WyzieService,
  type WyzieSubtitle,
} from '@/src/services/WyzieService';

const CACHE_DIR_NAME = 'flick-native-subs';
const MAX_RESULTS = 3;

interface OsFile {
  file_id?: number;
  file_name?: string;
}

interface OsAttributes {
  language?: string;
  download_count?: number;
  hearing_impaired?: boolean;
  files?: OsFile[];
}

interface OsItem {
  id?: string | number;
  attributes?: OsAttributes;
}

const headers = (): Record<string, string> => ({
  ...SUBTITLE_FETCH_HEADERS,
  Accept: 'application/json',
  'Api-Key': OPENSUBTITLES_CONFIG.API_KEY,
  'User-Agent': OPENSUBTITLES_CONFIG.USER_AGENT,
});

/** Small helper with one retry on 429/5xx, respecting Retry-After when sane. */
const fetchJsonWithRetry = async (
  url: string,
  init?: RequestInit,
): Promise<Response | null> => {
  for (let attempt = 0; attempt < 2; attempt += 1) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), OPENSUBTITLES_CONFIG.TIMEOUT);
    try {
      const response = await fetch(url, {
        ...init,
        headers: headers(),
        signal: controller.signal,
      });
      if (
        response.ok ||
        (response.status !== 429 && response.status < 500)
      ) {
        return response;
      }
      if (attempt === 0) {
        const retryAfter = Number(response.headers.get('Retry-After')) || 1;
        await new Promise((resolve) =>
          setTimeout(resolve, Math.min(retryAfter, 3) * 1000),
        );
        continue;
      }
      return null;
    } catch {
      if (attempt === 1) return null;
    } finally {
      clearTimeout(timer);
    }
  }
  return null;
};

const ensureCacheDir = (): Directory => {
  const dir = new Directory(Paths.cache, CACHE_DIR_NAME);
  if (!dir.exists) dir.create({ intermediates: true });
  return dir;
};

/**
 * OpenSubtitles.com provider for real (human) Indonesian subtitles.
 * API docs: https://api.opensubtitles.com/docs/api/html/index.htm
 * - Search by TMDB id (+ season/episode), language ISO 639-2B `ind`.
 * - `POST /download` returns a short-lived direct link; the text is fetched
 *   immediately and cached to a local .srt so links can never expire mid-play.
 */
class OpenSubtitlesServiceImpl {
  async searchSubtitles({
    tmdbId,
    season,
    episode,
  }: {
    tmdbId: number;
    season?: number;
    episode?: number;
  }): Promise<WyzieSubtitle[]> {
    if (!OPENSUBTITLES_CONFIG.API_KEY) return [];
    if (!Number.isFinite(tmdbId) || tmdbId <= 0) return [];

    const url = new URL(`${OPENSUBTITLES_CONFIG.BASE_URL}/subtitles`);
    url.searchParams.set('tmdb_id', String(tmdbId));
    url.searchParams.set('languages', 'ind');
    if (season != null && episode != null) {
      url.searchParams.set('season_number', String(season));
      url.searchParams.set('episode_number', String(episode));
    }

    const response = await fetchJsonWithRetry(url.toString());
    if (!response) return [];
    const payload = (await response.json()) as { data?: OsItem[] };
    const data = Array.isArray(payload.data) ? payload.data : [];

    const ranked = data
      .flatMap((item) => {
        const attrs = item.attributes;
        const fileId = attrs?.files?.[0]?.file_id;
        if (fileId == null) return [];
        return [
          {
            fileId,
            displayName: attrs?.files?.[0]?.file_name || 'Indonesian',
            downloadCount: attrs?.download_count ?? 0,
            hearingImpaired: Boolean(attrs?.hearing_impaired),
          },
        ];
      })
      .sort((a, b) => {
        if (a.hearingImpaired !== b.hearingImpaired) {
          return a.hearingImpaired ? 1 : -1;
        }
        return b.downloadCount - a.downloadCount;
      })
      .slice(0, MAX_RESULTS);

    const dir = ensureCacheDir();
    const tracks: WyzieSubtitle[] = [];

    for (const candidate of ranked) {
      try {
        const downloadResponse = await fetchJsonWithRetry(
          `${OPENSUBTITLES_CONFIG.BASE_URL}/download`,
          {
            method: 'POST',
            body: JSON.stringify({ file_id: candidate.fileId }),
          },
        );
        if (!downloadResponse) continue;
        const linkPayload = (await downloadResponse.json()) as {
          link?: string;
        };
        if (!linkPayload.link) continue;

        // Direct OpenSubtitles links need no auth headers.
        const text = await WyzieService.fetchSubtitleText(linkPayload.link);
        if (!text) continue;

        const file = new File(dir, `opensubtitles_${candidate.fileId}.srt`);
        if (!file.exists) {
          file.create();
          file.write(text);
        }
        tracks.push({
          // `localUri` is understood by the player as a bundled sidecar.
          id: `opensubtitles:${candidate.fileId}`,
          language: 'id',
          display: `Indonesian · OpenSubtitles${
            candidate.hearingImpaired ? ' (CC)' : ''
          }`,
          localUri: file.uri,
          isHearingImpaired: candidate.hearingImpaired,
          source: 'opensubtitles',
          format: 'srt',
          fileName: candidate.displayName,
        } as WyzieSubtitle & { localUri: string });
      } catch {
        // One bad file must not kill the other results.
      }
    }
    return tracks;
  }
}

export const OpenSubtitlesService = new OpenSubtitlesServiceImpl();
