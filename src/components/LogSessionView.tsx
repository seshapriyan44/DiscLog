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
import { triggerHaptic } from '../lib/haptics.ts';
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
  reconcileTrackPanelSubmit,
} from '../lib/progress.ts';
import { AlbumArtwork } from './AlbumArtwork.tsx';
import {
  TrackSelectionPanel,
  type TrackSelectionSubmitPayload,
} from './TrackSelectionPanel.tsx';
import { EditorialSectionHeader, SessionDateStamp } from './ui/VinylPrimitives.tsx';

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
const CLIENT_SEARCH_CACHE_TTL_MS = 10 * 60_000;
const CLIENT_EMPTY_CACHE_TTL_MS = 2 * 60_000;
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

const clientSearchCache = new Map<string, CachedClientSearch>();

function readClientSearchCache(key: string): Omit<CachedClientSearch, 'expiresAt'> | null {
  const entry = clientSearchCache.get(key);
  if (!entry) return null;
  if (entry.expiresAt <= Date.now()) {
    clientSearchCache.delete(key);
    return null;
  }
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
    triggerHaptic('light');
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
      const reconciliation = reconcileTrackPanelSubmit({
        existingSessionLogs: existingSession?.logs ?? [],
        queuedAlbums: selectedAlbums,
        submittedAlbum: payload.album,
      });

      if (reconciliation.strategy === 'save_partial_progress') {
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

      await onSaveSession(dateStr, 'music', reconciliation.nextAlbums);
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

    if (mode === 'music' && selectedAlbums.length === 0 && !existingSession) {
      setFormError('Select at least one album, or switch to "None" for a session without music.');
      return;
    }

    const effectiveMode: 'music' | 'none' =
      mode === 'none' || selectedAlbums.length === 0 ? 'none' : 'music';

    triggerHaptic('medium');
    saveLockRef.current = true;
    setSaving(true);
    try {
      await onSaveSession(dateStr, effectiveMode, effectiveMode === 'music' ? selectedAlbums : []);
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

  const inProgressSuggestions = useMemo(
    () => diaryAlbums.filter((d) => d.progress?.status === 'in_progress'),
    [diaryAlbums],
  );

  const completedSuggestions = useMemo(
    () => diaryAlbums.filter((d) => d.progress?.status !== 'in_progress').slice(0, 8),
    [diaryAlbums],
  );

  return (
    <div className="space-y-8">
      {/* Compact Studio Masthead */}
      <header className="flex flex-wrap items-end justify-between gap-4 border-b border-[#F5F5F2]/[0.12] pb-5">
        <div>
          <p className="font-mono text-[10px] uppercase tracking-[0.14em] text-[#B7F000] tabular-nums">
            {existingSession ? 'Updating journal entry' : 'Listening studio · New entry'}
          </p>
          <h1 className="mt-1.5 type-display text-[clamp(2rem,4vw,3.15rem)] font-medium leading-[0.98] text-[#F5F5F2]">
            {existingSession ? (
              <>
                Edit <span className="type-editorial-italic text-[#B7F000]">session</span>
              </>
            ) : (
              <>
                Log a <span className="type-editorial-italic text-[#B7F000]">session</span>
              </>
            )}
          </h1>
        </div>

        <p className="max-w-sm text-xs leading-relaxed text-[#A1A1AA]">
          Find a record, tick the tracks you finished completely, and save directly - or queue
          multiple albums for one visit.
        </p>
      </header>

      {/* Two-Column Listening Studio Split */}
      <div className="grid grid-cols-1 gap-7 lg:grid-cols-12 lg:items-start lg:gap-6 xl:gap-8 2xl:gap-10">
        {/* Left Sticky Studio Console: Date, Mode, Queue, Save */}
        <aside className="space-y-5 rounded-[2px] border border-[#F5F5F2]/[0.12] bg-[#131313] p-4 lg:sticky lg:top-6 lg:col-span-5 xl:col-span-4 xl:space-y-6 xl:p-5 2xl:top-8">
          {/* Date */}
          <div className="space-y-3 border-b border-[#F5F5F2]/[0.09] pb-5">
            <div className="flex items-center gap-3.5">
              <SessionDateStamp dateStr={dateStr} tone={mode === 'music' ? 'accent' : 'muted'} />
              <div className="min-w-0">
                <label
                  htmlFor="session-date"
                  className="font-mono text-[10px] uppercase tracking-[0.12em] text-[#A1A1AA]"
                >
                  Visit date
                </label>
                <p className="mt-0.5 truncate type-display text-lg font-medium text-[#F5F5F2]">
                  {formatDisplayDate(dateStr, { weekday: true })}
                </p>
                {existingSession && (
                  <p className="mt-0.5 font-mono text-[10px] text-[#B7F000] tabular-nums">
                    Loaded · {existingSession.logs.length > 0
                      ? `${existingSession.logs.length} ${existingSession.logs.length === 1 ? 'record' : 'records'}`
                      : 'None'}
                  </p>
                )}
              </div>
            </div>

            <div className="flex items-center gap-1.5">
              <button
                type="button"
                onClick={() => setDateStr((d) => addDaysToDateStr(d, -1))}
                className="inline-flex h-[38px] w-[38px] shrink-0 items-center justify-center rounded-[2px] border border-[#F5F5F2]/[0.14] text-[#A1A1AA] transition-colors hover:border-[#F5F5F2]/35 hover:text-[#F5F5F2] xl:h-[42px] xl:w-[42px]"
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
                className="min-h-[38px] min-w-0 flex-1 rounded-[2px] border border-[#F5F5F2]/[0.14] bg-[#090909] px-2 font-mono text-xs font-bold text-[#F5F5F2] tabular-nums focus:border-[#B7F000] focus:outline-none xl:min-h-[42px] xl:px-2.5"
              />

              <button
                type="button"
                onClick={() => setDateStr((d) => addDaysToDateStr(d, 1))}
                className="inline-flex h-[38px] w-[38px] shrink-0 items-center justify-center rounded-[2px] border border-[#F5F5F2]/[0.14] text-[#A1A1AA] transition-colors hover:border-[#F5F5F2]/35 hover:text-[#F5F5F2] xl:h-[42px] xl:w-[42px]"
                aria-label="Next day"
              >
                <ChevronRight className="h-4 w-4" />
              </button>
            </div>

            {dateStr !== todayStr && (
              <button
                type="button"
                onClick={() => setDateStr(todayStr)}
                className="font-mono text-[11px] text-[#B7F000] underline underline-offset-4 hover:text-[#C8F533]"
              >
                Jump back to today
              </button>
            )}
          </div>

          {/* Listening Mode */}
          <div className="space-y-2.5 border-b border-[#F5F5F2]/[0.09] pb-5">
            <p className="font-mono text-[10px] uppercase tracking-[0.12em] text-[#A1A1AA]">
              Session mode
            </p>
            <div
              className="grid grid-cols-2 overflow-hidden rounded-[2px] border border-[#F5F5F2]/[0.14]"
              role="radiogroup"
              aria-label="Listening mode"
            >
              <button
                type="button"
                role="radio"
                aria-checked={mode === 'music'}
                onClick={() => {
                  triggerHaptic('light');
                  setMode('music');
                  setFormError(null);
                }}
                className={`flex min-h-[44px] items-center justify-center gap-1.5 text-xs font-semibold transition-colors ${
                  mode === 'music'
                    ? 'bg-[#B7F000] text-[#090909]'
                    : 'bg-[#090909] text-[#A1A1AA] hover:text-[#F5F5F2]'
                }`}
              >
                <Volume2 className="h-3.5 w-3.5" />
                <span>Music</span>
              </button>

              <button
                type="button"
                role="radio"
                aria-checked={mode === 'none'}
                onClick={() => {
                  triggerHaptic('light');
                  setMode('none');
                  setFormError(null);
                }}
                className={`flex min-h-[44px] items-center justify-center gap-1.5 border-l border-[#F5F5F2]/[0.14] text-xs font-semibold transition-colors ${
                  mode === 'none'
                    ? 'bg-[#F5F5F2] text-[#090909]'
                    : 'bg-[#090909] text-[#A1A1AA] hover:text-[#F5F5F2]'
                }`}
              >
                <VolumeX className="h-3.5 w-3.5" />
                <span>None</span>
              </button>
            </div>
          </div>

          {/* Visit Queue */}
          {mode === 'music' && (
            <div className="space-y-3 border-b border-[#F5F5F2]/[0.09] pb-5">
              <div className="flex items-baseline justify-between">
                <h2 className="font-mono text-[10px] uppercase tracking-[0.12em] text-[#A1A1AA] tabular-nums">
                  Visit queue ({selectedAlbums.length})
                </h2>
                {selectedAlbums.length > 0 && (
                  <button
                    type="button"
                    onClick={() => setSelectedAlbums([])}
                    className="font-mono text-[10px] text-[#71717A] underline underline-offset-4 hover:text-[#F5F5F2]"
                  >
                    Clear
                  </button>
                )}
              </div>

              {selectedAlbums.length === 0 ? (
                <p className="rounded-[2px] border border-dashed border-[#F5F5F2]/[0.12] px-3 py-4 text-center text-[11px] leading-relaxed text-[#8B8B93]">
                  Pick a record on the right to log immediately or stage multiple albums here.
                </p>
              ) : (
                <ul className="divide-y divide-[#F5F5F2]/[0.07]">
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
                        className={`flex items-center justify-between gap-2.5 py-2.5 ${
                          isEditingThis ? '-mx-2 bg-[#B7F000]/[0.09] px-2' : ''
                        }`}
                      >
                        <button
                          type="button"
                          onClick={() => openTrackSelector(album)}
                          className="group flex min-w-0 flex-1 items-center gap-2.5 text-left"
                        >
                          <span className="w-4 font-mono text-[10px] text-[#B7F000] tabular-nums">
                            {String(idx + 1).padStart(2, '0')}
                          </span>
                          <div className="w-10 shrink-0">
                            <AlbumArtwork
                              title={album.title}
                              artistName={album.artistName}
                              artworkUrl={album.artworkUrl}
                              releaseGroupId={album.musicbrainzReleaseGroupId}
                              releaseId={album.musicbrainzReleaseId}
                              size="xs"
                            />
                          </div>
                          <div className="min-w-0 flex-1">
                            <p className="truncate type-display text-xs font-medium text-[#F5F5F2] group-hover:text-[#B7F000]">
                              {album.title}
                            </p>
                            <p
                              className={`truncate font-mono text-[10px] tabular-nums ${
                                isPartial ? 'text-[#B7F000]' : 'text-[#8B8B93]'
                              }`}
                            >
                              {isPartial
                                ? formatTrackRangeLabel(trackList)
                                : 'Full album'}
                            </p>
                          </div>
                        </button>

                        <button
                          type="button"
                          onClick={() => removeSelected(album.musicbrainzReleaseGroupId)}
                          className="inline-flex h-8 w-8 shrink-0 items-center justify-center text-[#71717A] transition-colors hover:text-[#F5F5F2]"
                          aria-label={`Remove ${album.title}`}
                        >
                          <X className="h-3.5 w-3.5" />
                        </button>
                      </li>
                    );
                  })}
                </ul>
              )}
            </div>
          )}

          {formError && (
            <div
              className="rounded-[2px] border border-[#E07A6B]/40 bg-[#2B1917] px-3 py-2.5 text-xs text-[#F2CFC9]"
              role="alert"
            >
              {formError}
            </div>
          )}

          {/* Save / Cancel / Delete Controls */}
          <div className="space-y-2.5">
            <button
              type="button"
              onClick={() => void handleSave()}
              disabled={saving || deleting}
              className="press-tactile type-ui inline-flex min-h-[46px] w-full items-center justify-center gap-2 rounded-[2px] bg-[#B7F000] px-5 text-sm font-semibold text-[#090909] transition-colors hover:bg-[#C8F533] disabled:opacity-55"
            >
              {saving && <Loader2 className="h-4 w-4 animate-spin" />}
              <span>
                {saving
                  ? 'Saving…'
                  : existingSession
                    ? mode === 'none' || selectedAlbums.length === 0
                      ? 'Save changes (None)'
                      : 'Save changes'
                    : mode === 'none'
                      ? 'Log None session'
                      : `Save visit (${selectedAlbums.length})`}
              </span>
            </button>

            {onCancel && (
              <button
                type="button"
                onClick={onCancel}
                className="type-ui inline-flex min-h-[40px] w-full items-center justify-center rounded-[2px] border border-[#F5F5F2]/[0.14] px-4 text-xs font-medium text-[#A1A1AA] transition-colors hover:border-[#F5F5F2]/35 hover:text-[#F5F5F2]"
              >
                Cancel
              </button>
            )}

            {existingSession && (
              <div className="pt-2">
                {confirmDelete ? (
                  <div className="flex items-center justify-between gap-2 rounded-[2px] border border-[#E07A6B]/30 bg-[#2B1917]/60 px-3 py-2">
                    <span className="text-[11px] text-[#F2CFC9]">Delete visit?</span>
                    <div className="flex items-center gap-1.5">
                      <button
                        type="button"
                        onClick={() => void handleDelete()}
                        disabled={deleting}
                        className="type-ui inline-flex h-8 items-center gap-1 rounded-[2px] bg-[#B84A39] px-2.5 text-[11px] font-semibold text-[#F5F5F2] hover:bg-[#CC5846] disabled:opacity-60"
                      >
                        {deleting && <Loader2 className="h-3 w-3 animate-spin" />}
                        <span>Delete</span>
                      </button>
                      <button
                        type="button"
                        onClick={() => setConfirmDelete(false)}
                        className="type-ui inline-flex h-8 items-center rounded-[2px] border border-[#F5F5F2]/[0.14] px-2 text-[11px] text-[#A1A1AA] hover:text-[#F5F5F2]"
                      >
                        Keep
                      </button>
                    </div>
                  </div>
                ) : (
                  <button
                    type="button"
                    onClick={() => setConfirmDelete(true)}
                    className="type-ui inline-flex w-full items-center justify-center gap-1.5 py-1.5 text-xs text-[#8B8B93] transition-colors hover:text-[#E07A6B]"
                  >
                    <Trash2 className="h-3.5 w-3.5" />
                    <span>Delete session</span>
                  </button>
                )}
              </div>
            )}
          </div>
        </aside>

        {/* Right Workspace: Search + Inline Track Selection + Quick Resume Crate */}
        <div className="min-w-0 space-y-8 lg:col-span-7 xl:col-span-8 xl:space-y-9">
          {mode === 'none' ? (
            <div className="flex flex-col items-start justify-center rounded-[2px] border border-dashed border-[#F5F5F2]/[0.16] bg-[#131313]/70 px-7 py-14 sm:px-10">
              <p className="font-mono text-[10px] uppercase tracking-[0.14em] text-[#A1A1AA]">
                Quiet visit
              </p>
              <h2 className="mt-2 type-display text-3xl font-medium text-[#F5F5F2]">
                No music logged
              </h2>
              <p className="mt-3 max-w-lg text-sm leading-relaxed text-[#A1A1AA]">
                Saving this entry records 1 gym visit and 0 album logs on{' '}
                {formatDisplayDate(dateStr)}. It still counts toward your attendance totals and
                streaks, marked by a hollow circle on your calendar.
              </p>
              <button
                type="button"
                onClick={() => setMode('music')}
                className="mt-6 font-mono text-xs text-[#B7F000] underline underline-offset-4 hover:text-[#C8F533]"
              >
                Switch back to music
              </button>
            </div>
          ) : (
            <>
              {/* Prominent Editorial Search Bar */}
              <section className="space-y-3" aria-label="Search album catalogue">
                <label
                  htmlFor="mb-search"
                  className="block font-mono text-[10px] uppercase tracking-[0.14em] text-[#A1A1AA]"
                >
                  Search album catalogue
                </label>
                <div className="relative flex items-center rounded-[2px] border border-[#F5F5F2]/[0.18] bg-[#131313] px-4 transition-colors focus-within:border-[#B7F000]">
                  <Search className="h-4 w-4 shrink-0 text-[#B7F000]" />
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
                    className="min-h-[54px] w-full bg-transparent px-3 text-[15px] text-[#F5F5F2] placeholder:text-[#71717A] focus:outline-none"
                  />
                  {searching ? (
                    <Loader2
                      className="h-4 w-4 shrink-0 animate-spin text-[#B7F000]"
                      aria-label="Searching albums"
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
                        className="inline-flex h-9 w-9 shrink-0 items-center justify-center text-[#71717A] hover:text-[#F5F5F2]"
                        aria-label="Clear search"
                      >
                        <X className="h-4 w-4" />
                      </button>
                    )
                  )}
                </div>

                {!isOnline && (
                  <p className="inline-flex items-center gap-1.5 font-mono text-[11px] text-[#EAB308]">
                    <WifiOff className="h-3.5 w-3.5" />
                    <span>Offline: online album search requires connectivity.</span>
                  </p>
                )}

                {searchError && (
                  <div
                    className="flex flex-wrap items-center justify-between gap-3 rounded-[2px] border border-[#E07A6B]/40 bg-[#2B1917] px-4 py-3 text-xs text-[#F2CFC9]"
                    role="alert"
                  >
                    <span className="leading-relaxed">{searchError.message}</span>
                    {searchError.retryable && query.trim().length >= 2 && (
                      <button
                        type="button"
                        onClick={handleRetrySearch}
                        disabled={searching}
                        className="type-ui inline-flex shrink-0 items-center gap-1.5 rounded-[2px] border border-[#E07A6B]/50 px-3 py-1.5 text-[11px] font-medium text-[#F5F5F2] transition-colors hover:border-[#B7F000] hover:text-[#B7F000] disabled:opacity-50"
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
                    <p className="py-4 text-xs text-[#A1A1AA]">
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
                    <div className="overflow-hidden rounded-[2px] border border-[#F5F5F2]/[0.12] bg-[#131313]">
                      {(isUpdating || sourceText) && (
                        <div
                          className="flex items-center justify-between gap-2 border-b border-[#F5F5F2]/[0.08] px-4 py-2 font-mono text-[10px] text-[#A1A1AA]"
                          aria-live="polite"
                        >
                          <span className="truncate">
                            {isUpdating
                              ? searching
                                ? `Updating results for "${query.trim()}"…`
                                : `Showing previous results for "${resultsQuery}"`
                              : `${searchResults.length} ${searchResults.length === 1 ? 'record found' : 'records found'}`}
                          </span>
                          <span className="shrink-0 text-[#71717A]">
                            {searching ? (
                              <span className="text-[#B7F000]">Loading</span>
                            ) : sourceText ? (
                              `${sourceText}${resultsFallbackUsed ? ' · fallback' : ''}`
                            ) : null}
                          </span>
                        </div>
                      )}
                      <ul
                        className={`max-h-[420px] divide-y divide-[#F5F5F2]/[0.07] overflow-y-auto transition-opacity duration-150 ${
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
                                className={`flex min-h-[78px] w-full items-center justify-between gap-3 px-4 py-3 text-left transition-colors ${
                                  isActiveInPanel
                                    ? 'bg-[#B7F000]/[0.14]'
                                    : isSelected
                                      ? 'bg-[#B7F000]/[0.07]'
                                      : 'hover:bg-[#1B1B1B]'
                                }`}
                              >
                                <div className="flex min-w-0 items-center gap-4">
                                  <div className="w-14 shrink-0">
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
                                    <p className="truncate type-display text-base font-medium text-[#F5F5F2]">
                                      {result.title}
                                    </p>
                                    <p className="truncate text-xs text-[#A1A1AA]">
                                      {result.artistName}
                                      {year ? ` · ${year}` : ''}
                                      {result.primaryType ? ` · ${result.primaryType}` : ''}
                                    </p>
                                    {progress?.status === 'in_progress' && (
                                      <p className="mt-1 font-mono text-[10px] text-[#B7F000] tabular-nums">
                                        In progress · {progress.completedCount}
                                        {progress.totalTracks !== null
                                          ? `/${progress.totalTracks} tracks`
                                          : ' tracks'}{' '}
                                        · Resume
                                      </p>
                                    )}
                                    {progress?.status === 'completed' && (
                                      <p className="mt-1 font-mono text-[10px] text-[#A1A1AA] tabular-nums">
                                        In collection · {progress.completedListenCount}{' '}
                                        {progress.completedListenCount === 1 ? 'listen' : 'listens'}
                                      </p>
                                    )}
                                  </div>
                                </div>

                                <span
                                  className={`flex h-9 w-9 shrink-0 items-center justify-center rounded-[2px] border transition-colors ${
                                    isActiveInPanel || isSelected
                                      ? 'border-[#B7F000] bg-[#B7F000] text-[#090909]'
                                      : 'border-[#F5F5F2]/[0.18] text-[#A1A1AA]'
                                  }`}
                                  aria-hidden="true"
                                >
                                  {isSelected ? (
                                    <Check className="h-4 w-4" strokeWidth={2.5} />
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
              </section>

              {/* Inline Track Selection Panel - shown directly BEFORE logging */}
              {activeTrackAlbum && (
                <div ref={trackPanelRef}>
                  <TrackSelectionPanel
                    album={activeTrackAlbum}
                    initialDraft={
                      selectedAlbums.find(
                        (a) =>
                          a.musicbrainzReleaseGroupId ===
                          activeTrackAlbum.musicbrainzReleaseGroupId,
                      ) ?? null
                    }
                    isInQueue={selectedIds.has(activeTrackAlbum.musicbrainzReleaseGroupId)}
                    otherQueuedCount={
                      selectedAlbums.filter(
                        (a) =>
                          a.musicbrainzReleaseGroupId !==
                          activeTrackAlbum.musicbrainzReleaseGroupId,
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

              {/* Continue Listening Shelf */}
              {inProgressSuggestions.length > 0 && (
                <section className="space-y-4">
                  <EditorialSectionHeader
                    kicker="Resume spinning"
                    title="In progress"
                  />
                  <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                    {inProgressSuggestions.map((item) => {
                      const isActive =
                        activeTrackAlbum?.musicbrainzReleaseGroupId ===
                          item.album.musicbrainzReleaseGroupId ||
                        selectedIds.has(item.album.musicbrainzReleaseGroupId);
                      const p = item.progress!;
                      const pct = p.percentComplete ?? 0;

                      return (
                        <button
                          key={item.album.musicbrainzReleaseGroupId}
                          type="button"
                          onClick={() => openTrackSelector(toAlbumInput(item.album))}
                          className={`group flex items-center gap-4 rounded-[2px] border p-3 text-left transition-colors ${
                            isActive
                              ? 'border-[#B7F000] bg-[#B7F000]/[0.10]'
                              : 'border-[#F5F5F2]/[0.12] bg-[#131313] hover:border-[#B7F000]/60'
                          }`}
                        >
                          <div className="w-16 shrink-0">
                            <AlbumArtwork
                              title={item.album.title}
                              artistName={item.album.artistName}
                              artworkUrl={item.album.artworkUrl}
                              releaseGroupId={item.album.musicbrainzReleaseGroupId}
                              releaseId={item.album.musicbrainzReleaseId}
                              releaseDate={item.album.releaseDate}
                              size="sm"
                              className="crate-shelf-surface border-0"
                            />
                          </div>
                          <div className="min-w-0 flex-1 space-y-1.5">
                            <p className="truncate type-display text-base font-medium text-[#F5F5F2] group-hover:text-[#B7F000]">
                              {item.album.title}
                            </p>
                            <p className="truncate text-xs text-[#A1A1AA]">
                              {item.album.artistName}
                            </p>
                            <div className="flex items-center gap-2.5 pt-0.5">
                              <div className="h-1 flex-1 overflow-hidden rounded-full bg-[#F5F5F2]/[0.09]">
                                <div
                                  className="h-full bg-[#B7F000]"
                                  style={{ width: `${Math.max(4, pct)}%` }}
                                />
                              </div>
                              <span className="shrink-0 font-mono text-[10px] text-[#B7F000] tabular-nums">
                                {p.completedCount}
                                {p.totalTracks !== null ? `/${p.totalTracks}` : ' trk'}
                              </span>
                            </div>
                          </div>
                        </button>
                      );
                    })}
                  </div>
                </section>
              )}

              {/* Quick Re-log Crate */}
              {completedSuggestions.length > 0 && (
                <section className="space-y-4">
                  <EditorialSectionHeader
                    kicker="Quick pull"
                    title="From your crate"
                  />
                  <div className="grid grid-cols-2 gap-4 sm:grid-cols-4">
                    {completedSuggestions.map((item) => {
                      const isActive =
                        activeTrackAlbum?.musicbrainzReleaseGroupId ===
                          item.album.musicbrainzReleaseGroupId ||
                        selectedIds.has(item.album.musicbrainzReleaseGroupId);

                      return (
                        <button
                          key={item.album.musicbrainzReleaseGroupId}
                          type="button"
                          onClick={() => openTrackSelector(toAlbumInput(item.album))}
                          className={`group text-left transition-transform duration-200 hover:-translate-y-0.5 ${
                            isActive ? 'ring-1 ring-[#B7F000] ring-offset-2 ring-offset-[#090909]' : ''
                          }`}
                        >
                          <div className="crate-shelf-surface relative overflow-hidden">
                            <AlbumArtwork
                              title={item.album.title}
                              artistName={item.album.artistName}
                              artworkUrl={item.album.artworkUrl}
                              releaseGroupId={item.album.musicbrainzReleaseGroupId}
                              releaseId={item.album.musicbrainzReleaseId}
                              releaseDate={item.album.releaseDate}
                              size="md"
                              className="border-0 transition-transform duration-300 group-hover:scale-[1.03]"
                            />
                            {isActive && (
                              <span className="absolute right-2 top-2 flex h-6 w-6 items-center justify-center rounded-full bg-[#B7F000] text-[#090909]">
                                <Check className="h-3.5 w-3.5" strokeWidth={2.5} />
                              </span>
                            )}
                          </div>
                          <p className="mt-2 truncate type-display text-sm font-medium text-[#F5F5F2] group-hover:text-[#B7F000]">
                            {item.album.title}
                          </p>
                          <p className="truncate text-xs text-[#A1A1AA]">
                            {item.album.artistName}
                          </p>
                        </button>
                      );
                    })}
                  </div>
                </section>
              )}
            </>
          )}
        </div>
      </div>
    </div>
  );
};
