import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  Check,
  ChevronLeft,
  ChevronRight,
  ListChecks,
  Loader2,
  Plus,
  RotateCw,
  Search,
  Trash2,
  Volume2,
  VolumeX,
  WifiOff,
  X,
} from 'lucide-react';
import type {
  AlbumInput,
  DiaryAlbumSummary,
  GymSessionRecord,
  ListeningLogRecord,
  MetadataProviderName,
  MusicBrainzSearchResult,
  TrackCompletionInput,
} from '../types.ts';
import { ApiError, searchAlbumsApi } from '../lib/api.ts';
import {
  addDaysToDateStr,
  formatDisplayDate,
  getReleaseYear,
  getTodayLocalDateStr,
} from '../lib/date.ts';
import {
  findMatchingDiaryAlbum,
  formatTrackRangeLabel,
  isValidTrackKey,
  makeTrackKey,
} from '../lib/progress.ts';
import { AlbumArtwork } from './AlbumArtwork.tsx';
import {
  TrackSelectionPanel,
  type TrackSelectionSubmitPayload,
} from './TrackSelectionPanel.tsx';
import { VinylLoader } from './VinylAlbum.tsx';

interface LogSessionViewProps {
  initialDate: string;
  prefillAlbum: AlbumInput | null;
  sessions: GymSessionRecord[];
  diaryAlbums: DiaryAlbumSummary[];
  isOnline: boolean;
  onSaveSession: (
    sessionDate: string,
    mode: 'music' | 'none',
    albums: AlbumInput[],
  ) => Promise<void>;
  onSavePartialProgress: (
    sessionDate: string,
    album: AlbumInput,
    payload: {
      isPartial: boolean;
      totalTracksSnapshot?: number | null;
      tracks: TrackCompletionInput[];
      completedAlbumNow?: boolean;
    },
  ) => Promise<void>;
  onOpenCalendarDate: (dateStr: string) => void;
  onDeleteSession: (sessionDate: string) => Promise<void>;
  onConsumePrefill: () => void;
  onCancel?: () => void;
}

function toAlbumInput(a: {
  musicbrainzReleaseGroupId: string;
  musicbrainzReleaseId?: string | null;
  title: string;
  artistName: string;
  releaseDate?: string | null;
  artworkUrl?: string | null;
  trackCount?: number | null;
  primaryType?: string | null;
}): AlbumInput {
  return {
    musicbrainzReleaseGroupId: a.musicbrainzReleaseGroupId,
    musicbrainzReleaseId: a.musicbrainzReleaseId ?? null,
    title: a.title,
    artistName: a.artistName,
    releaseDate: a.releaseDate ?? null,
    artworkUrl: a.artworkUrl ?? null,
    trackCount: a.trackCount ?? null,
    primaryType: a.primaryType ?? null,
  };
}

function logToAlbumInput(log: ListeningLogRecord): AlbumInput {
  const base = toAlbumInput(log.album);
  const trackCompletions: TrackCompletionInput[] = (log.trackCompletions ?? []).map((t) => ({
    trackKey: isValidTrackKey(t.trackKey)
      ? t.trackKey.trim()
      : makeTrackKey(t.discNumber, t.trackNumber),
    providerTrackId: t.providerTrackId ?? null,
    discNumber: t.discNumber,
    trackNumber: t.trackNumber,
    trackTitle: t.trackTitle,
    durationMs: t.durationMs ?? null,
  }));
  if (typeof log.isPartial === 'boolean' || trackCompletions.length > 0) {
    base.isPartial = Boolean(log.isPartial);
    base.totalTracksSnapshot = log.totalTracksSnapshot ?? log.album.trackCount ?? null;
    base.trackCompletions = trackCompletions;
  }
  return base;
}

interface SearchErrorState {
  message: string;
  code?: string;
  retryable: boolean;
}

const CLIENT_SEARCH_CACHE_MAX = 100;
const CLIENT_SEARCH_CACHE_TTL_MS = 10 * 60_000; // 10 minutes
const CLIENT_EMPTY_CACHE_TTL_MS = 2 * 60_000; // 2 minutes
const SEARCH_DEBOUNCE_MS = 280;

interface CachedClientSearch {
  results: MusicBrainzSearchResult[];
  provider?: MetadataProviderName;
  fallbackUsed?: boolean;
  expiresAt: number;
}

function providerLabel(provider?: MetadataProviderName): string {
  switch (provider) {
    case 'spotify':
      return 'Spotify';
    case 'itunes':
      return 'Apple Music';
    case 'musicbrainz':
      return 'MusicBrainz';
    default:
      return '';
  }
}

// Module-level cache survives navigating between views so repeated searches return instantly
const clientSearchCache = new Map<string, CachedClientSearch>();

function readClientSearchCache(key: string): Omit<CachedClientSearch, 'expiresAt'> | null {
  const entry = clientSearchCache.get(key);
  if (!entry) return null;
  if (entry.expiresAt <= Date.now()) {
    clientSearchCache.delete(key);
    return null;
  }
  // Refresh LRU order
  clientSearchCache.delete(key);
  clientSearchCache.set(key, entry);
  return {
    results: entry.results,
    provider: entry.provider,
    fallbackUsed: entry.fallbackUsed,
  };
}

function writeClientSearchCache(
  key: string,
  payload: {
    results: MusicBrainzSearchResult[];
    provider?: MetadataProviderName;
    fallbackUsed?: boolean;
  },
): void {
  if (clientSearchCache.has(key)) {
    clientSearchCache.delete(key);
  }
  if (clientSearchCache.size >= CLIENT_SEARCH_CACHE_MAX) {
    const oldestKey = clientSearchCache.keys().next().value;
    if (oldestKey !== undefined) {
      clientSearchCache.delete(oldestKey);
    }
  }
  clientSearchCache.set(key, {
    ...payload,
    expiresAt:
      Date.now() +
      (payload.results.length > 0 ? CLIENT_SEARCH_CACHE_TTL_MS : CLIENT_EMPTY_CACHE_TTL_MS),
  });
}

function normalizeSearchKey(raw: string): string {
  return raw.trim().replace(/\s+/g, ' ').toLowerCase();
}

function classifySearchError(err: unknown): SearchErrorState {
  if (err instanceof ApiError) {
    const waitHint =
      err.retryAfterSeconds && err.retryAfterSeconds > 0
        ? ` Try again in about ${err.retryAfterSeconds}s.`
        : ' Please wait a moment and try again.';

    if (err.code === 'INVALID_QUERY' || err.status === 400) {
      return {
        message: err.message || 'Please enter a valid album or artist name (at least 2 characters).',
        code: err.code ?? 'INVALID_QUERY',
        retryable: false,
      };
    }
    if (err.code === 'RATE_LIMITED' || err.status === 429) {
      return {
        message: err.message || `Search rate limit reached.${waitHint}`,
        code: err.code ?? 'RATE_LIMITED',
        retryable: true,
      };
    }
    if (err.code === 'TIMEOUT' || err.status === 504) {
      return {
        message: err.message || 'The album search request timed out. Please retry.',
        code: err.code ?? 'TIMEOUT',
        retryable: true,
      };
    }
    if (err.code === 'UPSTREAM_BUSY' || err.status === 503) {
      return {
        message: err.message || `Album search is currently busy.${waitHint}`,
        code: err.code ?? 'UPSTREAM_BUSY',
        retryable: true,
      };
    }
    if (err.code === 'NETWORK_ERROR') {
      return {
        message: err.message || 'Could not reach album search due to a network error. Please retry.',
        code: err.code,
        retryable: true,
      };
    }
    if (err.code === 'UPSTREAM_ERROR' || err.status >= 500) {
      return {
        message: err.message || 'Album search returned a server error. Please retry.',
        code: err.code ?? 'UPSTREAM_ERROR',
        retryable: true,
      };
    }
    return {
      message: err.message || 'Album search failed. Please retry.',
      code: err.code,
      retryable: true,
    };
  }

  if (err instanceof TypeError) {
    return {
      message: 'Network error while reaching the search server. Check your connection and retry.',
      code: 'NETWORK_ERROR',
      retryable: true,
    };
  }

  return {
    message: err instanceof Error ? err.message : 'Album search failed. Please retry.',
    retryable: true,
  };
}

export const LogSessionView: React.FC<LogSessionViewProps> = ({
  initialDate,
  prefillAlbum,
  sessions,
  diaryAlbums,
  isOnline,
  onSaveSession,
  onSavePartialProgress,
  onOpenCalendarDate,
  onDeleteSession,
  onConsumePrefill,
  onCancel,
}) => {
  const todayStr = getTodayLocalDateStr();
  const [dateStr, setDateStr] = useState(initialDate || todayStr);
  const [mode, setMode] = useState<'music' | 'none'>('music');
  const [selectedAlbums, setSelectedAlbums] = useState<AlbumInput[]>([]);
  const [activeTrackAlbum, setActiveTrackAlbum] = useState<AlbumInput | null>(null);
  const [query, setQuery] = useState('');
  const [searchResults, setSearchResults] = useState<MusicBrainzSearchResult[]>([]);
  const [resultsQuery, setResultsQuery] = useState('');
  const [resultsProvider, setResultsProvider] = useState<MetadataProviderName | undefined>(
    undefined,
  );
  const [resultsFallbackUsed, setResultsFallbackUsed] = useState(false);
  const [searching, setSearching] = useState(false);
  const [searchError, setSearchError] = useState<SearchErrorState | null>(null);
  const [hasSearched, setHasSearched] = useState(false);
  const [retryNonce, setRetryNonce] = useState(0);
  const [saving, setSaving] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);
  const saveLockRef = useRef(false);
  const activeRequestKeyRef = useRef<string | null>(null);
  const latestRequestIdRef = useRef(0);
  const immediateSearchRef = useRef(false);
  const trackPanelRef = useRef<HTMLDivElement | null>(null);

  const sessionMap = useMemo(() => {
    const map = new Map<string, GymSessionRecord>();
    for (const s of sessions) {
      map.set(s.sessionDate, s);
    }
    return map;
  }, [sessions]);

  const existingSession = sessionMap.get(dateStr) ?? null;

  useEffect(() => {
    if (initialDate) {
      setDateStr(initialDate);
    }
  }, [initialDate]);

  useEffect(() => {
    const existing = sessionMap.get(dateStr);
    if (existing) {
      if (existing.logs.length > 0) {
        setMode('music');
        const loaded = existing.logs.map((l) => logToAlbumInput(l));
        setSelectedAlbums(loaded);
      } else {
        setMode(prefillAlbum ? 'music' : 'none');
        setSelectedAlbums([]);
      }
    } else {
      setMode('music');
      setSelectedAlbums([]);
    }
    if (prefillAlbum) {
      setMode('music');
      setActiveTrackAlbum(prefillAlbum);
      onConsumePrefill();
    }
    setConfirmDelete(false);
    setFormError(null);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [dateStr, sessions.length]);

  useEffect(() => {
    if (!activeTrackAlbum || !trackPanelRef.current) return;
    trackPanelRef.current.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
  }, [activeTrackAlbum]);

  useEffect(() => {
    const cleaned = query.trim();
    const cacheKey = normalizeSearchKey(cleaned);

    if (cleaned.length < 2) {
      latestRequestIdRef.current += 1;
      activeRequestKeyRef.current = null;
      setSearchResults([]);
      setResultsQuery('');
      setResultsProvider(undefined);
      setResultsFallbackUsed(false);
      setSearchError(null);
      setHasSearched(false);
      setSearching(false);
      return;
    }

    const isRetryOrImmediate = immediateSearchRef.current;
    immediateSearchRef.current = false;

    if (!isRetryOrImmediate) {
      const cached = readClientSearchCache(cacheKey);
      if (cached !== null) {
        latestRequestIdRef.current += 1;
        activeRequestKeyRef.current = null;
        setSearchResults(cached.results);
        setResultsQuery(cleaned);
        setResultsProvider(cached.provider);
        setResultsFallbackUsed(Boolean(cached.fallbackUsed));
        setSearchError(null);
        setHasSearched(true);
        setSearching(false);
        return;
      }
    }

    if (!isOnline) {
      latestRequestIdRef.current += 1;
      activeRequestKeyRef.current = null;
      setSearchResults([]);
      setResultsQuery('');
      setResultsProvider(undefined);
      setResultsFallbackUsed(false);
      setSearchError({
        message: 'You are offline. Re-log from your previously saved albums below.',
        code: 'OFFLINE',
        retryable: true,
      });
      setSearching(false);
      return;
    }

    const controller = new AbortController();
    const requestId = ++latestRequestIdRef.current;
    const delay = isRetryOrImmediate ? 0 : SEARCH_DEBOUNCE_MS;

    const timer = window.setTimeout(() => {
      if (activeRequestKeyRef.current === cacheKey && !isRetryOrImmediate) {
        return;
      }
      activeRequestKeyRef.current = cacheKey;
      setSearching(true);
      setSearchError(null);

      searchAlbumsApi(cleaned, controller.signal)
        .then((res) => {
          if (controller.signal.aborted || requestId !== latestRequestIdRef.current) return;
          writeClientSearchCache(cacheKey, {
            results: res.results,
            provider: res.provider,
            fallbackUsed: res.fallbackUsed,
          });
          setSearchResults(res.results);
          setResultsQuery(cleaned);
          setResultsProvider(res.provider);
          setResultsFallbackUsed(Boolean(res.fallbackUsed));
          setHasSearched(true);
        })
        .catch((err) => {
          if (controller.signal.aborted || requestId !== latestRequestIdRef.current) return;
          setSearchError(classifySearchError(err));
          setSearchResults([]);
          setResultsQuery('');
          setResultsProvider(undefined);
          setResultsFallbackUsed(false);
        })
        .finally(() => {
          if (activeRequestKeyRef.current === cacheKey) {
            activeRequestKeyRef.current = null;
          }
          if (!controller.signal.aborted && requestId === latestRequestIdRef.current) {
            setSearching(false);
          }
        });
    }, delay);

    return () => {
      window.clearTimeout(timer);
      controller.abort();
      if (activeRequestKeyRef.current === cacheKey) {
        activeRequestKeyRef.current = null;
      }
    };
  }, [query, isOnline, retryNonce]);

  const handleRetrySearch = () => {
    const cleaned = query.trim();
    if (cleaned.length < 2) return;
    immediateSearchRef.current = true;
    setRetryNonce((n) => n + 1);
  };

  const handleSubmitSearchNow = () => {
    const cleaned = query.trim();
    if (cleaned.length < 2) return;
    const cacheKey = normalizeSearchKey(cleaned);
    const cached = readClientSearchCache(cacheKey);
    if (cached !== null && !searchError) {
      latestRequestIdRef.current += 1;
      setSearchResults(cached.results);
      setResultsQuery(cleaned);
      setResultsProvider(cached.provider);
      setResultsFallbackUsed(Boolean(cached.fallbackUsed));
      setHasSearched(true);
      setSearching(false);
      return;
    }
    if (searching && activeRequestKeyRef.current === cacheKey) return;
    handleRetrySearch();
  };

  const selectedIds = useMemo(
    () => new Set(selectedAlbums.map((a) => a.musicbrainzReleaseGroupId)),
    [selectedAlbums],
  );

  /**
   * Resolves a search result to the canonical diary album when it matches an already-logged
   * release (exact RG ID first, then unambiguous normalized title + artist match) so progress
   * restores reliably across providers and duplicate album rows are avoided.
   */
  const resolveCanonicalAlbum = (candidate: AlbumInput): AlbumInput => {
    const matched = findMatchingDiaryAlbum(candidate, diaryAlbums);
    if (!matched) return candidate;
    return {
      musicbrainzReleaseGroupId: matched.album.musicbrainzReleaseGroupId,
      musicbrainzReleaseId:
        matched.album.musicbrainzReleaseId ?? candidate.musicbrainzReleaseId ?? null,
      title: matched.album.title,
      artistName: matched.album.artistName,
      releaseDate: matched.album.releaseDate ?? candidate.releaseDate ?? null,
      artworkUrl: matched.album.artworkUrl ?? candidate.artworkUrl ?? null,
      trackCount: matched.album.trackCount ?? candidate.trackCount ?? null,
      primaryType: matched.album.primaryType ?? candidate.primaryType ?? null,
    };
  };

  const openTrackSelector = (candidate: AlbumInput) => {
    setFormError(null);
    setMode('music');
    setActiveTrackAlbum(resolveCanonicalAlbum(candidate));
  };

  const removeSelected = (rgId: string) => {
    setSelectedAlbums((prev) => prev.filter((a) => a.musicbrainzReleaseGroupId !== rgId));
    if (activeTrackAlbum?.musicbrainzReleaseGroupId === rgId) {
      setActiveTrackAlbum(null);
    }
  };

  const handleLogFromTrackPanel = async (payload: TrackSelectionSubmitPayload) => {
    if (saveLockRef.current || saving) return;
    setFormError(null);
    saveLockRef.current = true;
    setSaving(true);
    try {
      const rgId = payload.album.musicbrainzReleaseGroupId;
      const otherQueued = selectedAlbums.filter((a) => a.musicbrainzReleaseGroupId !== rgId);

      if (otherQueued.length === 0) {
        // Single-album log: persist safely via partial-progress endpoint (preserves any other logs on dateStr)
        await onSavePartialProgress(dateStr, payload.album, {
          isPartial: payload.isPartial,
          totalTracksSnapshot: payload.totalTracksSnapshot,
          tracks: payload.tracks,
          completedAlbumNow: payload.completedAlbumNow,
        });
        setQuery('');
        setSearchResults([]);
        setActiveTrackAlbum(null);
        onOpenCalendarDate(dateStr);
        return;
      }

      // Multi-album visit queue: save all queued albums together with this album's selected tracks
      const existsInQueue = selectedAlbums.some((a) => a.musicbrainzReleaseGroupId === rgId);
      const nextAlbums = existsInQueue
        ? selectedAlbums.map((a) =>
            a.musicbrainzReleaseGroupId === rgId ? payload.album : a,
          )
        : [...selectedAlbums, payload.album];
      await onSaveSession(dateStr, 'music', nextAlbums);
      setQuery('');
      setSearchResults([]);
      setActiveTrackAlbum(null);
    } finally {
      setSaving(false);
      saveLockRef.current = false;
    }
  };

  const handleAddToQueueFromPanel = (payload: TrackSelectionSubmitPayload) => {
    setFormError(null);
    const rgId = payload.album.musicbrainzReleaseGroupId;
    setSelectedAlbums((prev) => {
      const exists = prev.some((a) => a.musicbrainzReleaseGroupId === rgId);
      if (exists) {
        return prev.map((a) =>
          a.musicbrainzReleaseGroupId === rgId ? payload.album : a,
        );
      }
      return [...prev, payload.album];
    });
    setActiveTrackAlbum(null);
    setQuery('');
    setSearchResults([]);
  };

  const handleSave = async () => {
    if (saveLockRef.current || saving) return;
    setFormError(null);

    if (mode === 'music' && selectedAlbums.length === 0) {
      setFormError('Select at least one album, or switch to "None" for a session without music.');
      return;
    }

    saveLockRef.current = true;
    setSaving(true);
    try {
      await onSaveSession(dateStr, mode, mode === 'music' ? selectedAlbums : []);
      setQuery('');
      setSearchResults([]);
    } catch (err) {
      setFormError(err instanceof Error ? err.message : 'Could not save gym session.');
    } finally {
      setSaving(false);
      saveLockRef.current = false;
    }
  };

  const handleDelete = async () => {
    if (deleting) return;
    setDeleting(true);
    setFormError(null);
    try {
      await onDeleteSession(dateStr);
      setConfirmDelete(false);
    } catch (err) {
      setFormError(err instanceof Error ? err.message : 'Could not delete gym session.');
    } finally {
      setDeleting(false);
    }
  };

  const relogSuggestions = useMemo(() => diaryAlbums.slice(0, 10), [diaryAlbums]);

  return (
    <div className="mx-auto max-w-4xl space-y-10">
      <header className="border-b border-[#F0EDE6]/[0.14] pb-7">
        <p className="font-mono text-[11px] text-[#9B9991] tabular-nums">
          {existingSession ? 'Update existing entry' : 'New archive entry'}
        </p>
        <h1 className="mt-2 type-display text-[clamp(2.25rem,5vw,3.75rem)] font-extrabold leading-[0.96] text-[#F0EDE6]">
          {existingSession ? 'Edit gym visit' : 'Log gym visit'}
        </h1>
        <p className="mt-3 max-w-xl text-sm text-[#9B9991]">
          Search an album, tick the tracks you listened to completely, and log your session — or
          switch to Full album or None.
        </p>
      </header>

      {/* 01. Visit date */}
      <section className="grid grid-cols-1 gap-4 border-b border-[#F0EDE6]/[0.1] pb-9 md:grid-cols-12">
        <div className="md:col-span-4">
          <label
            htmlFor="session-date"
            className="type-display text-lg font-bold text-[#F0EDE6]"
          >
            01. Visit date
          </label>
          <p className="mt-1 text-xs text-[#9B9991]">
            {formatDisplayDate(dateStr, { weekday: true })}
          </p>
          {existingSession && (
            <p className="mt-1.5 font-mono text-[11px] text-[#C9F23D] tabular-nums">
              Loaded ({existingSession.logs.length > 0
                ? `${existingSession.logs.length} ${existingSession.logs.length === 1 ? 'album' : 'albums'}`
                : 'None'})
            </p>
          )}
        </div>

        <div className="flex flex-wrap items-center gap-2 md:col-span-8">
          <button
            type="button"
            onClick={() => setDateStr((d) => addDaysToDateStr(d, -1))}
            className="inline-flex h-[46px] w-[46px] items-center justify-center border border-[#F0EDE6]/[0.16] text-[#9B9991] transition-colors hover:border-[#F0EDE6]/45 hover:text-[#F0EDE6]"
            aria-label="Previous day"
          >
            <ChevronLeft className="h-4 w-4" />
          </button>

          <input
            id="session-date"
            type="date"
            value={dateStr}
            onChange={(e) => {
              if (e.target.value) setDateStr(e.target.value);
            }}
            className="min-h-[46px] flex-1 min-w-[170px] max-w-[230px] border border-[#F0EDE6]/[0.16] bg-[#121210] px-3.5 font-mono text-sm font-bold text-[#F0EDE6] tabular-nums focus:border-[#C9F23D] focus:outline-none"
          />

          <button
            type="button"
            onClick={() => setDateStr((d) => addDaysToDateStr(d, 1))}
            className="inline-flex h-[46px] w-[46px] items-center justify-center border border-[#F0EDE6]/[0.16] text-[#9B9991] transition-colors hover:border-[#F0EDE6]/45 hover:text-[#F0EDE6]"
            aria-label="Next day"
          >
            <ChevronRight className="h-4 w-4" />
          </button>

          {dateStr !== todayStr && (
            <button
              type="button"
              onClick={() => setDateStr(todayStr)}
              className="type-condensed min-h-[46px] border border-[#F0EDE6]/[0.16] px-4 text-xs font-bold text-[#F0EDE6] transition-colors hover:border-[#C9F23D] hover:text-[#C9F23D]"
            >
              Today
            </button>
          )}
        </div>
      </section>

      {/* 02. Listening mode */}
      <section className="grid grid-cols-1 gap-4 border-b border-[#F0EDE6]/[0.1] pb-9 md:grid-cols-12">
        <div className="md:col-span-4">
          <h2 className="type-display text-lg font-bold text-[#F0EDE6]">02. Listening mode</h2>
          <p className="mt-1 text-xs text-[#9B9991]">
            None counts as gym attendance with 0 album logs.
          </p>
        </div>

        <div
          className="grid grid-cols-1 gap-3 sm:grid-cols-2 md:col-span-8"
          role="radiogroup"
          aria-label="Listening mode"
        >
          <button
            type="button"
            role="radio"
            aria-checked={mode === 'music'}
            onClick={() => {
              setMode('music');
              setFormError(null);
            }}
            className={`flex min-h-[72px] items-center gap-3.5 border px-4 py-3.5 text-left transition-colors ${
              mode === 'music'
                ? 'border-[#C9F23D] bg-[#C9F23D]/[0.09] text-[#F0EDE6]'
                : 'border-[#F0EDE6]/[0.14] bg-[#121210] text-[#9B9991] hover:border-[#F0EDE6]/35 hover:text-[#F0EDE6]'
            }`}
          >
            <Volume2
              className={`h-5 w-5 shrink-0 ${
                mode === 'music' ? 'text-[#C9F23D]' : 'text-[#6C6B64]'
              }`}
            />
            <div>
              <span className="block font-display text-base font-bold text-[#F0EDE6]">
                With Music
              </span>
              <span className="block text-xs text-[#9B9991]">Log tracks or full albums</span>
            </div>
          </button>

          <button
            type="button"
            role="radio"
            aria-checked={mode === 'none'}
            onClick={() => {
              setMode('none');
              setFormError(null);
            }}
            className={`flex min-h-[72px] items-center gap-3.5 border px-4 py-3.5 text-left transition-colors ${
              mode === 'none'
                ? 'border-[#F0EDE6] bg-[#1A1A17] text-[#F0EDE6]'
                : 'border-[#F0EDE6]/[0.14] bg-[#121210] text-[#9B9991] hover:border-[#F0EDE6]/35 hover:text-[#F0EDE6]'
            }`}
          >
            <VolumeX
              className={`h-5 w-5 shrink-0 ${
                mode === 'none' ? 'text-[#F0EDE6]' : 'text-[#6C6B64]'
              }`}
            />
            <div>
              <span className="block font-display text-base font-bold text-[#F0EDE6]">None</span>
              <span className="block text-xs text-[#9B9991]">Gym visit, no music</span>
            </div>
          </button>
        </div>
      </section>

      {/* 03. Records */}
      {mode === 'none' ? (
        <section className="border border-[#F0EDE6]/[0.14] bg-[#121210] p-6">
          <p className="type-display text-lg font-bold text-[#F0EDE6]">No music session</p>
          <p className="mt-1.5 max-w-2xl text-sm leading-relaxed text-[#9B9991]">
            This records 1 gym visit and 0 album logs on {formatDisplayDate(dateStr)}. It counts
            toward your attendance totals and streaks, and appears with a muted indicator on the
            calendar.
          </p>
        </section>
      ) : (
        <section className="space-y-9">
          {/* Selected queue */}
          <div className="space-y-3">
            <div className="flex items-baseline justify-between border-b border-[#F0EDE6]/[0.1] pb-2.5">
              <h2 className="type-display text-lg font-bold text-[#F0EDE6]">
                03. Records ({selectedAlbums.length})
              </h2>
              {selectedAlbums.length > 0 && (
                <button
                  type="button"
                  onClick={() => setSelectedAlbums([])}
                  className="font-mono text-[11px] text-[#9B9991] underline underline-offset-4 hover:text-[#F0EDE6]"
                >
                  Clear queue
                </button>
              )}
            </div>

            {selectedAlbums.length === 0 ? (
              <div className="border border-dashed border-[#F0EDE6]/[0.14] px-4 py-7 text-center text-xs text-[#9B9991]">
                Search an album below to pick tracks and log immediately, or queue multiple records.
              </div>
            ) : (
              <ul className="divide-y divide-[#F0EDE6]/[0.08] border-b border-[#F0EDE6]/[0.12]">
                {selectedAlbums.map((album, idx) => {
                  const existingLog = existingSession?.logs.find(
                    (l) =>
                      l.album.musicbrainzReleaseGroupId === album.musicbrainzReleaseGroupId,
                  );
                  const isPartial =
                    typeof album.isPartial === 'boolean'
                      ? album.isPartial
                      : Boolean(existingLog?.isPartial);
                  const trackList =
                    Array.isArray(album.trackCompletions) && album.trackCompletions.length > 0
                      ? album.trackCompletions
                      : existingLog?.trackCompletions ?? [];
                  const isEditingThis =
                    activeTrackAlbum?.musicbrainzReleaseGroupId ===
                    album.musicbrainzReleaseGroupId;

                  return (
                    <li
                      key={album.musicbrainzReleaseGroupId}
                      className={`flex items-center justify-between gap-3 py-3 ${
                        isEditingThis ? 'bg-[#C9F23D]/[0.05] px-2 -mx-2' : ''
                      }`}
                    >
                      <div className="flex min-w-0 items-center gap-3.5">
                        <span className="w-6 font-mono text-xs text-[#C9F23D] tabular-nums">
                          {String(idx + 1).padStart(2, '0')}
                        </span>
                        <div className="w-12 shrink-0">
                          <AlbumArtwork
                            title={album.title}
                            artistName={album.artistName}
                            artworkUrl={album.artworkUrl}
                            releaseGroupId={album.musicbrainzReleaseGroupId}
                            releaseId={album.musicbrainzReleaseId}
                            size="xs"
                          />
                        </div>
                        <div className="min-w-0">
                          <p className="truncate font-display text-sm font-bold text-[#F0EDE6]">
                            {album.title}
                          </p>
                          <p className="truncate text-xs text-[#9B9991]">
                            {album.artistName}
                            {getReleaseYear(album.releaseDate)
                              ? ` · ${getReleaseYear(album.releaseDate)}`
                              : ''}
                          </p>
                          <p
                            className={`mt-0.5 font-mono text-[10px] tabular-nums ${
                              isPartial ? 'text-[#C9F23D]' : 'text-[#6C6B64]'
                            }`}
                          >
                            {isPartial
                              ? `Partial · ${formatTrackRangeLabel(trackList)}`
                              : 'Full album'}
                          </p>
                        </div>
                      </div>

                      <div className="flex shrink-0 items-center gap-1">
                        <button
                          type="button"
                          onClick={() => openTrackSelector(album)}
                          className="type-condensed inline-flex h-9 items-center gap-1 border border-[#F0EDE6]/[0.16] px-2.5 text-[10px] font-bold text-[#F0EDE6] transition-colors hover:border-[#C9F23D] hover:text-[#C9F23D]"
                        >
                          <ListChecks className="h-3.5 w-3.5" />
                          <span>Edit tracks</span>
                        </button>
                        <button
                          type="button"
                          onClick={() => removeSelected(album.musicbrainzReleaseGroupId)}
                          className="inline-flex h-9 w-9 shrink-0 items-center justify-center text-[#6C6B64] transition-colors hover:text-[#F0EDE6]"
                          aria-label={`Remove ${album.title}`}
                        >
                          <X className="h-4 w-4" />
                        </button>
                      </div>
                    </li>
                  );
                })}
              </ul>
            )}
          </div>

          {/* Inline Track Selection Panel — shown directly BEFORE logging */}
          {activeTrackAlbum && (
            <div ref={trackPanelRef}>
              <TrackSelectionPanel
                album={activeTrackAlbum}
                initialDraft={
                  selectedAlbums.find(
                    (a) =>
                      a.musicbrainzReleaseGroupId === activeTrackAlbum.musicbrainzReleaseGroupId,
                  ) ?? null
                }
                isInQueue={selectedIds.has(activeTrackAlbum.musicbrainzReleaseGroupId)}
                otherQueuedCount={
                  selectedAlbums.filter(
                    (a) =>
                      a.musicbrainzReleaseGroupId !== activeTrackAlbum.musicbrainzReleaseGroupId,
                  ).length
                }
                sessionDate={dateStr}
                sessions={sessions}
                isOnline={isOnline}
                saving={saving}
                onLogListening={handleLogFromTrackPanel}
                onAddToQueue={handleAddToQueueFromPanel}
                onClose={() => setActiveTrackAlbum(null)}
              />
            </div>
          )}

          {/* Album search */}
          <div className="space-y-3">
            <label
              htmlFor="mb-search"
              className="type-condensed block text-xs font-semibold text-[#9B9991]"
            >
              Search album catalogue
            </label>
            <div className="relative">
              <Search className="pointer-events-none absolute left-0 top-1/2 h-4 w-4 -translate-y-1/2 text-[#6C6B64]" />
              <input
                id="mb-search"
                type="text"
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') {
                    e.preventDefault();
                    handleSubmitSearchNow();
                  }
                }}
                placeholder="Album title or artist (e.g. Discovery Daft Punk)…"
                className="min-h-[48px] w-full border-b border-[#F0EDE6]/[0.24] bg-transparent pl-7 pr-10 text-sm text-[#F0EDE6] placeholder:text-[#6C6B64] transition-colors focus:border-[#C9F23D] focus:outline-none"
              />
              {searching ? (
                <VinylLoader
                  size="sm"
                  label="Searching albums"
                  className="absolute right-1 top-1/2 -translate-y-1/2"
                />
              ) : (
                query && (
                  <button
                    type="button"
                    onClick={() => {
                      setQuery('');
                      setSearchResults([]);
                      setResultsQuery('');
                      setResultsProvider(undefined);
                      setResultsFallbackUsed(false);
                      setSearchError(null);
                      setHasSearched(false);
                    }}
                    className="absolute right-0 top-1/2 inline-flex h-9 w-9 -translate-y-1/2 items-center justify-center text-[#6C6B64] hover:text-[#F0EDE6]"
                    aria-label="Clear search"
                  >
                    <X className="h-4 w-4" />
                  </button>
                )
              )}
            </div>

            {!isOnline && (
              <p className="inline-flex items-center gap-1.5 font-mono text-[11px] text-amber-300">
                <WifiOff className="h-3.5 w-3.5" />
                <span>Offline: online album search requires connectivity.</span>
              </p>
            )}

            {searchError && (
              <div
                className="flex flex-wrap items-center justify-between gap-3 border border-red-500/40 bg-red-950/30 px-4 py-3 text-xs text-red-200"
                role="alert"
              >
                <span className="leading-relaxed">{searchError.message}</span>
                {searchError.retryable && query.trim().length >= 2 && (
                  <button
                    type="button"
                    onClick={handleRetrySearch}
                    disabled={searching}
                    className="type-condensed inline-flex shrink-0 items-center gap-1.5 border border-red-400/50 px-3 py-1.5 text-[11px] font-bold text-[#F0EDE6] transition-colors hover:border-[#C9F23D] hover:text-[#C9F23D] disabled:opacity-50"
                  >
                    <RotateCw className={`h-3 w-3 ${searching ? 'animate-spin' : ''}`} />
                    <span>Retry</span>
                  </button>
                )}
              </div>
            )}

            {hasSearched &&
              !searching &&
              !searchError &&
              searchResults.length === 0 &&
              normalizeSearchKey(resultsQuery) === normalizeSearchKey(query) && (
                <p className="py-4 text-xs text-[#9B9991]">
                  No matching albums found for "{resultsQuery}".
                </p>
              )}

            {searchResults.length > 0 && (() => {
              const isStale =
                resultsQuery.length > 0 &&
                normalizeSearchKey(resultsQuery) !== normalizeSearchKey(query);
              const isUpdating = searching || isStale;
              const sourceText = providerLabel(resultsProvider ?? searchResults[0]?.provider);
              return (
                <div className="border border-[#F0EDE6]/[0.14] bg-[#121210]">
                  {(isUpdating || sourceText) && (
                    <div
                      className="flex items-center justify-between gap-2 border-b border-[#F0EDE6]/[0.08] px-4 py-2 font-mono text-[10px] text-[#9B9991]"
                      aria-live="polite"
                    >
                      <span className="truncate">
                        {isUpdating
                          ? searching
                            ? `Updating results for "${query.trim()}"…`
                            : `Showing previous results for "${resultsQuery}"`
                          : `${searchResults.length} ${searchResults.length === 1 ? 'result' : 'results'}`}
                      </span>
                      <span className="shrink-0 text-[#6C6B64]">
                        {searching ? (
                          <span className="text-[#C9F23D]">Loading</span>
                        ) : sourceText ? (
                          `${sourceText}${resultsFallbackUsed ? ' · fallback' : ''}`
                        ) : null}
                      </span>
                    </div>
                  )}
                  <ul
                    className={`max-h-[400px] divide-y divide-[#F0EDE6]/[0.08] overflow-y-auto transition-opacity duration-150 ${
                      isUpdating ? 'opacity-60' : 'opacity-100'
                    }`}
                  >
                    {searchResults.map((result) => {
                      const matchedDiary = findMatchingDiaryAlbum(result, diaryAlbums);
                      const canonicalRgId =
                        matchedDiary?.album.musicbrainzReleaseGroupId ??
                        result.musicbrainzReleaseGroupId;
                      const isSelected = selectedIds.has(canonicalRgId);
                      const isActiveInPanel =
                        activeTrackAlbum?.musicbrainzReleaseGroupId === canonicalRgId;
                      const year = getReleaseYear(result.releaseDate);
                      const progress = matchedDiary?.progress;

                      return (
                        <li key={result.musicbrainzReleaseGroupId}>
                          <button
                            type="button"
                            onClick={() => openTrackSelector(toAlbumInput(result))}
                            className={`flex min-h-[68px] w-full items-center justify-between gap-3 px-4 py-2.5 text-left transition-colors ${
                              isActiveInPanel
                                ? 'bg-[#C9F23D]/[0.14]'
                                : isSelected
                                  ? 'bg-[#C9F23D]/[0.07]'
                                  : 'hover:bg-[#1A1A17]'
                            }`}
                          >
                            <div className="flex min-w-0 items-center gap-3.5">
                              <div className="w-12 shrink-0">
                                <AlbumArtwork
                                  title={result.title}
                                  artistName={result.artistName}
                                  artworkUrl={
                                    matchedDiary?.album.artworkUrl ??
                                    result.artworkThumbUrl ??
                                    result.artworkUrl
                                  }
                                  releaseGroupId={canonicalRgId}
                                  releaseId={result.musicbrainzReleaseId}
                                  releaseDate={result.releaseDate}
                                  size="sm"
                                />
                              </div>
                              <div className="min-w-0">
                                <p className="truncate font-display text-sm font-bold text-[#F0EDE6]">
                                  {result.title}
                                </p>
                                <p className="truncate text-xs text-[#9B9991]">
                                  {result.artistName}
                                  {year ? ` · ${year}` : ''}
                                  {result.primaryType ? ` · ${result.primaryType}` : ''}
                                </p>
                                {progress?.status === 'in_progress' && (
                                  <p className="mt-0.5 font-mono text-[10px] text-[#C9F23D] tabular-nums">
                                    In progress · {progress.completedCount}
                                    {progress.totalTracks !== null
                                      ? `/${progress.totalTracks} tracks`
                                      : ' tracks'}{' '}
                                    · Resume
                                  </p>
                                )}
                                {progress?.status === 'completed' && (
                                  <p className="mt-0.5 font-mono text-[10px] text-[#9B9991] tabular-nums">
                                    Completed · {progress.completedListenCount}{' '}
                                    {progress.completedListenCount === 1 ? 'listen' : 'listens'}
                                  </p>
                                )}
                              </div>
                            </div>

                            <span
                              className={`flex h-8 w-8 shrink-0 items-center justify-center border transition-colors ${
                                isActiveInPanel || isSelected
                                  ? 'border-[#C9F23D] bg-[#C9F23D] text-[#0B0B0A]'
                                  : 'border-[#F0EDE6]/[0.2] text-[#9B9991]'
                              }`}
                              aria-hidden="true"
                            >
                              {isSelected ? (
                                <Check className="h-4 w-4" strokeWidth={2.6} />
                              ) : isActiveInPanel ? (
                                <ListChecks className="h-4 w-4" />
                              ) : (
                                <Plus className="h-4 w-4" />
                              )}
                            </span>
                          </button>
                        </li>
                      );
                    })}
                  </ul>
                </div>
              );
            })()}
          </div>

          {/* Diary quick re-log contact sheet */}
          {relogSuggestions.length > 0 && (
            <div className="space-y-3">
              <h3 className="type-condensed text-xs font-semibold text-[#9B9991]">
                Quick resume or re-log from your diary
              </h3>
              <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 md:grid-cols-5">
                {relogSuggestions.map((item) => {
                  const isSelected = selectedIds.has(item.album.musicbrainzReleaseGroupId);
                  const isActiveInPanel =
                    activeTrackAlbum?.musicbrainzReleaseGroupId ===
                    item.album.musicbrainzReleaseGroupId;
                  const p = item.progress;
                  return (
                    <button
                      key={item.album.musicbrainzReleaseGroupId}
                      type="button"
                      onClick={() => openTrackSelector(toAlbumInput(item.album))}
                      className={`group border p-2 text-left transition-colors ${
                        isActiveInPanel || isSelected
                          ? 'border-[#C9F23D] bg-[#C9F23D]/[0.08]'
                          : 'border-[#F0EDE6]/[0.1] bg-[#121210] hover:border-[#F0EDE6]/35'
                      }`}
                    >
                      <AlbumArtwork
                        title={item.album.title}
                        artistName={item.album.artistName}
                        artworkUrl={item.album.artworkUrl}
                        releaseGroupId={item.album.musicbrainzReleaseGroupId}
                        releaseId={item.album.musicbrainzReleaseId}
                        releaseDate={item.album.releaseDate}
                        size="sm"
                        className="border-0"
                      />
                      <p className="mt-2 truncate font-display text-xs font-bold text-[#F0EDE6]">
                        {item.album.title}
                      </p>
                      <p className="truncate text-[11px] text-[#9B9991]">
                        {item.album.artistName}
                      </p>
                      {p?.status === 'in_progress' && (
                        <p className="mt-0.5 font-mono text-[10px] text-[#C9F23D] tabular-nums">
                          {p.completedCount}
                          {p.totalTracks !== null ? `/${p.totalTracks}` : ' trk'} · Resume
                        </p>
                      )}
                    </button>
                  );
                })}
              </div>
            </div>
          )}
        </section>
      )}

      {formError && (
        <div
          className="border border-red-500/40 bg-red-950/30 px-4 py-3 text-xs text-red-200"
          role="alert"
        >
          {formError}
        </div>
      )}

      {/* Save / Delete Footer */}
      <div className="flex flex-col gap-3 border-t border-[#F0EDE6]/[0.14] pt-6 sm:flex-row sm:items-center sm:justify-between">
        <div className="flex flex-wrap items-center gap-3">
          <button
            type="button"
            onClick={() => void handleSave()}
            disabled={saving || deleting}
            className="type-condensed inline-flex min-h-[48px] min-w-[180px] items-center justify-center gap-2 bg-[#C9F23D] px-7 text-sm font-bold text-[#0B0B0A] transition-colors hover:bg-[#D8FA5E] active:translate-y-[1px] disabled:opacity-60"
          >
            {saving && <Loader2 className="h-4 w-4 animate-spin" />}
            <span>
              {saving
                ? 'Saving…'
                : existingSession
                  ? 'Save changes'
                  : mode === 'none'
                    ? 'Log None session'
                    : `Save session (${selectedAlbums.length})`}
            </span>
          </button>

          {onCancel && (
            <button
              type="button"
              onClick={onCancel}
              className="type-condensed inline-flex min-h-[48px] items-center justify-center border border-[#F0EDE6]/[0.16] px-5 text-sm font-semibold text-[#9B9991] transition-colors hover:border-[#F0EDE6]/40 hover:text-[#F0EDE6]"
            >
              Cancel
            </button>
          )}
        </div>

        {existingSession && (
          <div className="flex items-center gap-2">
            {confirmDelete ? (
              <>
                <span className="text-xs text-[#9B9991]">Delete this visit?</span>
                <button
                  type="button"
                  onClick={() => void handleDelete()}
                  disabled={deleting}
                  className="type-condensed inline-flex min-h-[40px] items-center gap-1.5 bg-red-600 px-3.5 text-xs font-bold text-white transition-colors hover:bg-red-700 disabled:opacity-60"
                >
                  {deleting && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
                  <span>Confirm</span>
                </button>
                <button
                  type="button"
                  onClick={() => setConfirmDelete(false)}
                  className="type-condensed inline-flex min-h-[40px] items-center border border-[#F0EDE6]/[0.16] px-3 text-xs text-[#9B9991] hover:text-[#F0EDE6]"
                >
                  Keep
                </button>
              </>
            ) : (
              <button
                type="button"
                onClick={() => setConfirmDelete(true)}
                className="type-condensed inline-flex min-h-[44px] items-center gap-1.5 px-3 text-xs font-semibold text-[#9B9991] transition-colors hover:text-red-300"
              >
                <Trash2 className="h-4 w-4" />
                <span>Delete session</span>
              </button>
            )}
          </div>
        )}
      </div>
    </div>
  );
};
