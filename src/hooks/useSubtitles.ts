import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Directory, File, Paths } from 'expo-file-system';
import { VdrkSubtitleService } from '@/src/services/VdrkSubtitleService';
import { WyzieService, type WyzieSubtitle } from '@/src/services/WyzieService';
import { OpenSubtitlesService } from '@/src/services/OpenSubtitlesService';
import { GeminiProxyService } from '@/src/services/GeminiProxyService';
import type { LocalDownloadedSubtitle } from '@/src/services/DownloadService';
import {
  cuesToWebVtt,
  findCueAt,
  parseSubtitleText,
  type SubtitleCue,
} from '@/src/utils/subtitles';
import { writeNativeVttCache } from '@/src/utils/nativeSubtitleCache';
import {
  resetTranslationStatus,
  setTranslationStatus,
} from '@/src/hooks/useTranslationStatus';

export type SubtitleTrack = WyzieSubtitle | LocalDownloadedSubtitle;

interface UseSubtitlesArgs {
  tmdbId: number;
  season?: number;
  episode?: number;
  enabled?: boolean;
  /**
   * Whether to download + parse the selected track's `.srt`/`.vtt` text into
   * `cues` for `SubtitleOverlay` to render. Defaults to `true`. Callers that
   * hand the track's `url` straight to a native sidecar text track instead
   * (react-native-video's `source.textTracks`) can set this to `false` to
   * skip the extra network fetch — the track *search* above still needs to
   * run either way, since it's also how the sidecar list gets built.
   */
  loadCues?: boolean;
  /** ISO 639-1 code; auto-selects a matching track when tracks load. */
  defaultLanguage?: string;
  /**
   * When set (offline playback of a completed download), skip all remote
   * providers and use these local tracks instead.
   */
  localTracks?: LocalDownloadedSubtitle[];
  /**
   * Wyzie `format` query (default `srt`). Pass `vtt` for native sidecar mode
   * — iOS only supports WebVTT sidecars, and VTT is the most reliable MIME
   * on Android with react-native-video.
   */
  format?: 'srt' | 'vtt';
  /** Extractor sidecar tracks (Streamflix Videasy/Vidzee), shown first. */
  extraTracks?: WyzieSubtitle[];
}

const MAX_TRACKS = 80;

const isLocalTrack = (
  track: SubtitleTrack,
): track is LocalDownloadedSubtitle => 'localUri' in track;

const languageMatches = (track: SubtitleTrack, language: string): boolean =>
  track.language === language ||
  (language === 'id' && track.language === 'ind');

export const useSubtitles = ({
  tmdbId,
  season,
  episode,
  enabled = true,
  loadCues = true,
  defaultLanguage,
  localTracks,
  format = 'srt',
  extraTracks = [],
}: UseSubtitlesArgs) => {
  const [remoteTracks, setRemoteTracks] = useState<SubtitleTrack[]>([]);
  const [translatedTrack, setTranslatedTrack] =
    useState<LocalDownloadedSubtitle | null>(null);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [cues, setCues] = useState<SubtitleCue[]>([]);
  const [loading, setLoading] = useState(false);
  const [loadingCues, setLoadingCues] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [translating, setTranslating] = useState(false);
  const [translationError, setTranslationError] = useState<string | null>(null);
  // Once the user has interacted (including choosing "Off"), stop auto-selecting.
  const didAutoSelectRef = useRef(false);
  const translatedKeyRef = useRef<string | null>(null);
  const translationRunRef = useRef(0);

  const useLocal = (localTracks?.length ?? 0) > 0;
  const extraHasId = extraTracks.some((track) =>
    languageMatches(track, 'id'),
  );

  const tracks: SubtitleTrack[] = useLocal
    ? (localTracks as LocalDownloadedSubtitle[])
    : [...extraTracks, ...remoteTracks, ...(translatedTrack ? [translatedTrack] : [])];

  // Fetch every provider and merge. Order of preference: OpenSubtitles (real
  // Indonesian), Vdrk, Wyzie. When no Indonesian track exists at all, the
  // effect below creates a Gemini-translated fallback from an English track.
  useEffect(() => {
    setTranslatedTrack(null);
    translatedKeyRef.current = null;
    translationRunRef.current += 1;
    resetTranslationStatus();

    if (!enabled || !tmdbId || useLocal) {
      if (useLocal) {
        setRemoteTracks([]);
        setLoading(false);
        setError(null);
      }
      return;
    }
    let cancelled = false;
    setRemoteTracks([]);
    setLoading(true);
    setError(null);
    setTranslationError(null);

    Promise.allSettled([
      OpenSubtitlesService.searchSubtitles({ tmdbId, season, episode }),
      WyzieService.searchSubtitles({ tmdbId, season, episode, format }),
      VdrkSubtitleService.searchSubtitles({ tmdbId, season, episode }),
    ])
      .then(([openSubs, wyzie, vdrk]) => {
        if (cancelled) return;
        const openTracks = openSubs.status === 'fulfilled' ? openSubs.value : [];
        const wyzieTracks = wyzie.status === 'fulfilled' ? wyzie.value : [];
        const vdrkTracks = vdrk.status === 'fulfilled' ? vdrk.value : [];
        if (
          wyzie.status === 'rejected' &&
          openTracks.length === 0 &&
          vdrkTracks.length === 0
        ) {
          setError(
            wyzie.reason instanceof Error
              ? wyzie.reason.message
              : 'Subtitle search failed',
          );
          setRemoteTracks([]);
          return;
        }
        const seen = new Set<string>();
        const unique: SubtitleTrack[] = [];
        for (const track of [...openTracks, ...vdrkTracks, ...wyzieTracks]) {
          const source = 'source' in track ? String(track.source ?? '') : 'local';
          const key = `${track.language}-${track.display}-${
            track.isHearingImpaired ? 'cc' : 'n'
          }-${source}`;
          if (seen.has(key)) continue;
          seen.add(key);
          unique.push(track);
          if (unique.length >= MAX_TRACKS) break;
        }
        const sorted = unique.sort((a, b) => {
          if (defaultLanguage) {
            const aDefault = languageMatches(a, defaultLanguage) ? 0 : 1;
            const bDefault = languageMatches(b, defaultLanguage) ? 0 : 1;
            if (aDefault !== bDefault) return aDefault - bDefault;
          }
          return a.display.localeCompare(b.display);
        });
        setRemoteTracks(sorted);
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [tmdbId, season, episode, enabled, defaultLanguage, useLocal, format]);

  // Auto-select the first track matching the default language (once).
  useEffect(() => {
    if (didAutoSelectRef.current) return;
    if (!tracks.length) return;
    if (selectedId != null) return;
    if (useLocal) {
      didAutoSelectRef.current = true;
      setSelectedId(tracks[0].id);
      return;
    }
    if (!defaultLanguage) return;
    const match = tracks.find((track) =>
      languageMatches(track, defaultLanguage),
    );
    if (match) {
      didAutoSelectRef.current = true;
      setSelectedId(match.id);
    }
  }, [tracks, defaultLanguage, selectedId, useLocal]);

  // Indonesian fallback: when every provider came back empty for `id`, take
  // the best English track and translate its cues through our Worker proxy.
  useEffect(() => {
    if (!enabled || useLocal || !defaultLanguage) return;
    if (defaultLanguage !== 'id') return;
    if (loading || remoteTracks.length === 0) return;
    if (extraHasId || remoteTracks.some((track) => languageMatches(track, 'id'))) {
      return;
    }

    const preferred =
      remoteTracks.find(
        (track) => track.language === 'en' && !track.isHearingImpaired,
      ) ??
      remoteTracks.find((track) => track.language === 'en') ??
      remoteTracks[0];
    if (!preferred || isLocalTrack(preferred)) return;

    const key = [
      tmdbId,
      season ?? '',
      episode ?? '',
      preferred.id,
      defaultLanguage,
    ].join('|');
    if (translatedKeyRef.current === key) return;
    translatedKeyRef.current = key;

    // Reuse a previous translation instead of paying for it again. The name
    // matches `writeNativeVttCache`'s sanitization exactly.
    const cacheKey = `auto_id_${tmdbId}_${season ?? 0}_${episode ?? 0}_${preferred.id}`;
    const safeName =
      cacheKey.replace(/[^a-zA-Z0-9._-]+/g, '_').slice(0, 80) || 'track';
    const cachedFile = new File(
      new Directory(Paths.cache, 'flick-native-subs'),
      `${safeName}.vtt`,
    );

    if (cachedFile.exists) {
      setTranslatedTrack({
        id: `auto:id:${preferred.id}`,
        language: 'id',
        display: 'Indonesian (Auto)',
        localUri: cachedFile.uri,
      });
      setTranslationStatus({ autoApplied: true, error: null });
      return;
    }

    const run = ++translationRunRef.current;
    setTranslating(true);
    setTranslationError(null);

    void (async () => {
      try {
        const raw = await WyzieService.fetchSubtitleText(preferred.url);
        const sourceCues = parseSubtitleText(raw);
        if (sourceCues.length === 0) throw new Error('No subtitle cues found.');
        const translated = await GeminiProxyService.translateCues({
          cues: sourceCues,
          sourceLanguage: preferred.language || 'en',
          targetLanguage: 'id',
        });
        if (translationRunRef.current !== run) return;
        const localUri = await writeNativeVttCache(
          cacheKey,
          cuesToWebVtt(translated),
          0,
        );
        if (translationRunRef.current !== run) return;
        setTranslatedTrack({
          id: `auto:id:${preferred.id}`,
          language: 'id',
          display: 'Indonesian (Auto)',
          localUri,
        });
        setTranslationStatus({ autoApplied: true, error: null });
      } catch (error) {
        if (translationRunRef.current !== run) return;
        setTranslationError(
          error instanceof Error ? error.message : 'Translation failed.',
        );
        translatedKeyRef.current = null;
      } finally {
        if (translationRunRef.current === run) setTranslating(false);
      }
    })();
  }, [
    enabled,
    useLocal,
    defaultLanguage,
    loading,
    tmdbId,
    season,
    episode,
    remoteTracks,
    extraHasId,
  ]);

  // String key so parent re-renders that rebuild the `tracks` array don't
  // cancel an in-flight cue download when the selected URI is unchanged.
  const selectedSourceKey = useMemo(() => {
    if (!selectedId) return null;
    const track = tracks.find((item) => item.id === selectedId);
    if (!track) return null;
    return isLocalTrack(track)
      ? `local:${track.localUri}`
      : `remote:${track.url}`;
  }, [tracks, selectedId]);

  useEffect(() => {
    if (!loadCues || !selectedSourceKey) {
      setCues([]);
      return;
    }
    const isLocal = selectedSourceKey.startsWith('local:');
    const uri = selectedSourceKey.slice(selectedSourceKey.indexOf(':') + 1);

    let cancelled = false;
    setLoadingCues(true);

    const load = async () => {
      try {
        const text = isLocal
          ? await new File(uri).text()
          : await WyzieService.fetchSubtitleText(uri);
        if (!cancelled) setCues(parseSubtitleText(text));
      } catch {
        if (!cancelled) setCues([]);
      } finally {
        if (!cancelled) setLoadingCues(false);
      }
    };
    void load();

    return () => {
      cancelled = true;
    };
  }, [loadCues, selectedSourceKey]);

  const selectTrack = useCallback((id: string | null) => {
    // Any manual selection (including explicit "Off") disables auto-select.
    didAutoSelectRef.current = true;
    setSelectedId(id);
  }, []);

  const cueAt = useCallback(
    (time: number) => findCueAt(cues, time),
    [cues],
  );

  const selectedTrack = useMemo(
    () => tracks.find((track) => track.id === selectedId) ?? null,
    [tracks, selectedId],
  );

  return {
    tracks,
    selectedId,
    selectedTrack,
    selectTrack,
    cueAt,
    loading,
    loadingCues,
    error,
    translating,
    translationError,
  };
};
