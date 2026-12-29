import React, { useEffect, useMemo, useState } from 'react';
import {
  Check,
  Disc3,
  ListChecks,
  Loader2,
  Lock,
  Plus,
  RotateCw,
  WifiOff,
  X,
} from 'lucide-react';
import type {
  AlbumInput,
  AlbumTrack,
  GymSessionRecord,
  TrackCompletionInput,
} from '../types.ts';
import { fetchAlbumTracklistApi } from '../lib/api.ts';
import { loadCachedTracklist, saveCachedTracklist } from '../lib/guestDb.ts';
import { formatDisplayDate, getReleaseYear } from '../lib/date.ts';
import {
  computeAlbumProgress,
  computeSelectionPreview,
  formatAlbumStatusLabel,
  formatTrackDuration,
  makeTrackKey,
  partitionTrackKeysForSessionDate,
} from '../lib/progress.ts';
import { AlbumArtwork } from './AlbumArtwork.tsx';

export type TrackPanelMode = 'tracks' | 'full';

export interface TrackSelectionSubmitPayload {
  album: AlbumInput;
  isPartial: boolean;
  totalTracksSnapshot: number | null;
  tracks: TrackCompletionInput[];
  completedAlbumNow: boolean;
}

interface TrackSelectionPanelProps {
  /** Candidate album (already mapped to canonical RG ID if matched to an existing diary entry). */
  album: AlbumInput;
  /** Initial queued draft when editing an album already in the visit queue. */
  initialDraft?: AlbumInput | null;
  /** Whether the album is already in the visit queue. */
  isInQueue?: boolean;
  /** Number of OTHER albums currently in the visit queue (controls single-album direct save vs queue hint). */
  otherQueuedCount: number;
  sessionDate: string;
  sessions: GymSessionRecord[];
  isOnline: boolean;
  saving?: boolean;
  /** Direct save action (Log Listening). Saves immediately for the selected sessionDate. */
  onLogListening: (payload: TrackSelectionSubmitPayload) => Promise<void>;
  /** Secondary action: stage this album + selected tracks in the visit queue for multi-album visits. */
  onAddToQueue: (payload: TrackSelectionSubmitPayload) => void;
  onClose: () => void;
}

export const TrackSelectionPanel: React.FC<TrackSelectionPanelProps> = ({
  album,
  initialDraft,
  isInQueue = false,
  otherQueuedCount,
  sessionDate,
  sessions,
  isOnline,
  saving = false,
  onLogListening,
  onAddToQueue,
  onClose,
}) => {
  const rgId = album.musicbrainzReleaseGroupId;
  const releaseId = album.musicbrainzReleaseId ?? null;

  const [tracks, setTracks] = useState<AlbumTrack[]>([]);
  const [loadingTracklist, setLoadingTracklist] = useState(true);
  const [tracklistUnavailable, setTracklistUnavailable] = useState(false);
  const [tracklistMessage, setTracklistMessage] = useState<string | null>(null);
  const [retryNonce, setRetryNonce] = useState(0);
  const [knownTrackCount, setKnownTrackCount] = useState<number | null>(
    album.trackCount ?? initialDraft?.totalTracksSnapshot ?? null,
  );
  const [manualTotalDraft, setManualTotalDraft] = useState('');
  const [entryMode, setEntryMode] = useState<TrackPanelMode>('tracks');
  const [selectedKeys, setSelectedKeys] = useState<Set<string>>(new Set());
  const [localError, setLocalError] = useState<string | null>(null);

  useEffect(() => {
    setKnownTrackCount(album.trackCount ?? initialDraft?.totalTracksSnapshot ?? null);
  }, [rgId, album.trackCount, initialDraft?.totalTracksSnapshot]);

  // Load cached tracklist immediately, then fetch fresh tracklist when online
  useEffect(() => {
    let cancelled = false;
    const controller = new AbortController();

    setTracks([]);
    setTracklistUnavailable(false);
    setTracklistMessage(null);
    setLoadingTracklist(true);

    const run = async () => {
      const cached = await loadCachedTracklist(rgId);
      if (cancelled) return;
      if (cached && cached.tracks.length > 0) {
        setTracks(cached.tracks);
        setTracklistUnavailable(false);
        setTracklistMessage(null);
        setKnownTrackCount((prev) => prev ?? cached.tracks.length);
        if (!isOnline && retryNonce === 0) {
          setLoadingTracklist(false);
          return;
        }
      }

      if (!isOnline) {
        if (!cached || cached.tracks.length === 0) {
          setTracklistUnavailable(true);
          setTracklistMessage(
            'You are offline and no cached tracklist is saved for this album yet.',
          );
        }
        setLoadingTracklist(false);
        return;
      }

      try {
        const resp = await fetchAlbumTracklistApi(rgId, releaseId, controller.signal);
        if (cancelled) return;
        if (resp.tracks.length > 0) {
          setTracks(resp.tracks);
          setTracklistUnavailable(false);
          setTracklistMessage(null);
          setKnownTrackCount((prev) => prev ?? resp.tracks.length);
          void saveCachedTracklist(rgId, resp);
        } else if (!cached || cached.tracks.length === 0) {
          setTracklistUnavailable(true);
          setTracklistMessage(
            resp.message || 'Tracklist is not available for this release right now.',
          );
        }
      } catch {
        if (cancelled || controller.signal.aborted) return;
        if (!cached || cached.tracks.length === 0) {
          setTracklistUnavailable(true);
          setTracklistMessage(
            'Could not load the tracklist right now. You can retry, enter a track count, or log the full album.',
          );
        }
      } finally {
        if (!cancelled) setLoadingTracklist(false);
      }
    };

    void run();
    return () => {
      cancelled = true;
      controller.abort();
    };
  }, [rgId, releaseId, isOnline, retryNonce]);

  const manualTotalCount = useMemo(() => {
    const parsed = Number.parseInt(manualTotalDraft.trim(), 10);
    return Number.isFinite(parsed) && parsed > 0 && parsed <= 500 ? parsed : null;
  }, [manualTotalDraft]);

  const effectiveTotalTracks = useMemo(() => {
    if (tracks.length > 0) return tracks.length;
    return knownTrackCount ?? manualTotalCount ?? null;
  }, [tracks.length, knownTrackCount, manualTotalCount]);

  // Fallback numbered tracks when track titles are unavailable but total track count is known
  const displayTracks: AlbumTrack[] = useMemo(() => {
    if (tracks.length > 0) return tracks;
    if (effectiveTotalTracks && effectiveTotalTracks > 0 && effectiveTotalTracks <= 200) {
      return Array.from({ length: effectiveTotalTracks }, (_, i) => ({
        trackKey: makeTrackKey(1, i + 1),
        providerTrackId: null,
        discNumber: 1,
        trackNumber: i + 1,
        title: `Track ${i + 1}`,
        durationMs: null,
      }));
    }
    return [];
  }, [tracks, effectiveTotalTracks]);

  const progress = useMemo(
    () =>
      computeAlbumProgress(rgId, sessions, {
        knownTrackCount: effectiveTotalTracks,
        tracklist: tracks.length > 0 ? tracks : undefined,
      }),
    [rgId, sessions, effectiveTotalTracks, tracks],
  );

  const partition = useMemo(
    () => partitionTrackKeysForSessionDate(progress, sessionDate, sessions, rgId),
    [progress, sessionDate, sessions, rgId],
  );

  // Initialize selection and mode when album or target visit date changes
  useEffect(() => {
    setLocalError(null);
    if (initialDraft) {
      if (initialDraft.isPartial && Array.isArray(initialDraft.trackCompletions)) {
        setEntryMode('tracks');
        setSelectedKeys(
          new Set(
            initialDraft.trackCompletions
              .map((t) => t.trackKey)
              .filter((k) => !partition.previousTrackKeys.has(k)),
          ),
        );
        return;
      }
      if (initialDraft.isPartial === false) {
        setEntryMode('full');
        setSelectedKeys(new Set());
        return;
      }
    }

    if (partition.currentDateTrackKeys.size > 0) {
      setEntryMode('tracks');
      setSelectedKeys(new Set(partition.currentDateTrackKeys));
      return;
    }

    // Default to track selection so users always see and tick tracks BEFORE logging.
    setEntryMode('tracks');
    setSelectedKeys(new Set());
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [rgId, sessionDate]);

  const validTrackKeySet = useMemo(
    () => (displayTracks.length > 0 ? new Set(displayTracks.map((t) => t.trackKey)) : null),
    [displayTracks],
  );

  const preview = useMemo(
    () =>
      computeSelectionPreview({
        previousKeys: partition.previousTrackKeys,
        selectedKeys,
        validTrackKeys: validTrackKeySet,
        totalTracks: effectiveTotalTracks,
      }),
    [partition.previousTrackKeys, selectedKeys, validTrackKeySet, effectiveTotalTracks],
  );

  const tracksByKey = useMemo(() => {
    const map = new Map<string, AlbumTrack>();
    for (const t of displayTracks) {
      map.set(t.trackKey, t);
    }
    return map;
  }, [displayTracks]);

  const discGroups = useMemo(() => {
    const groups = new Map<number, AlbumTrack[]>();
    for (const t of displayTracks) {
      const disc = Math.max(1, t.discNumber || 1);
      const list = groups.get(disc) ?? [];
      list.push(t);
      groups.set(disc, list);
    }
    return Array.from(groups.entries()).sort((a, b) => a[0] - b[0]);
  }, [displayTracks]);

  const hasMultipleDiscs = discGroups.length > 1;

  const toggleTrack = (trackKey: string) => {
    if (partition.previousTrackKeys.has(trackKey)) return;
    setLocalError(null);
    setSelectedKeys((prev) => {
      const next = new Set(prev);
      if (next.has(trackKey)) next.delete(trackKey);
      else next.add(trackKey);
      return next;
    });
  };

  const selectUpToTrack = (target: AlbumTrack) => {
    setLocalError(null);
    const next = new Set<string>(selectedKeys);
    for (const t of displayTracks) {
      if (partition.previousTrackKeys.has(t.trackKey)) continue;
      if (
        t.discNumber < target.discNumber ||
        (t.discNumber === target.discNumber && t.trackNumber <= target.trackNumber)
      ) {
        next.add(t.trackKey);
      }
    }
    setSelectedKeys(next);
  };

  const handleSelectRemaining = () => {
    setLocalError(null);
    const next = new Set<string>();
    for (const t of displayTracks) {
      if (!partition.previousTrackKeys.has(t.trackKey)) {
        next.add(t.trackKey);
      }
    }
    setSelectedKeys(next);
  };

  const handleClearSelection = () => {
    setLocalError(null);
    setSelectedKeys(new Set());
  };

  const buildPayload = (): TrackSelectionSubmitPayload | null => {
    const enrichedAlbum: AlbumInput = {
      ...album,
      trackCount: album.trackCount ?? effectiveTotalTracks ?? null,
    };

    if (entryMode === 'full') {
      // Full-album log without touching any historical partial run
      return {
        album: {
          ...enrichedAlbum,
          isPartial: false,
          totalTracksSnapshot: effectiveTotalTracks,
          trackCompletions: [],
        },
        isPartial: false,
        totalTracksSnapshot: effectiveTotalTracks,
        tracks: [],
        completedAlbumNow: true,
      };
    }

    // Track-by-track submission: ONLY include tracks newly selected (or edited) for sessionDate.
    // Previously completed tracks from other dates are NEVER re-logged.
    const orderedKeys = displayTracks
      .map((t) => t.trackKey)
      .filter((k) => selectedKeys.has(k) && !partition.previousTrackKeys.has(k));

    if (orderedKeys.length === 0) {
      setLocalError(
        partition.hasActivePartialRun
          ? 'Select at least 1 new track you listened to on this visit (previously completed tracks are already saved).'
          : 'Select at least 1 track you listened to completely, or switch to Full album.',
      );
      return null;
    }

    const trackInputs: TrackCompletionInput[] = orderedKeys.map((key) => {
      const meta = tracksByKey.get(key)!;
      return {
        trackKey: meta.trackKey,
        providerTrackId: meta.providerTrackId ?? null,
        discNumber: meta.discNumber,
        trackNumber: meta.trackNumber,
        trackTitle: meta.title,
        durationMs: meta.durationMs ?? null,
      };
    });

    // If a brand-new run selected EVERY single track on day 1, mark it cleanly as a completed full album listen
    // while keeping every track completion record intact.
    const isCompleteSingleDay =
      partition.previousTrackKeys.size === 0 &&
      effectiveTotalTracks !== null &&
      effectiveTotalTracks > 0 &&
      trackInputs.length >= effectiveTotalTracks;

    const isPartial = !isCompleteSingleDay;

    return {
      album: {
        ...enrichedAlbum,
        isPartial,
        totalTracksSnapshot: effectiveTotalTracks,
        trackCompletions: trackInputs,
      },
      isPartial,
      totalTracksSnapshot: effectiveTotalTracks,
      tracks: trackInputs,
      completedAlbumNow: isCompleteSingleDay || preview.willCompleteAlbum,
    };
  };

  const handleLogClick = async () => {
    const payload = buildPayload();
    if (!payload) return;
    setLocalError(null);
    try {
      await onLogListening(payload);
    } catch (err) {
      setLocalError(err instanceof Error ? err.message : 'Could not save listening session.');
    }
  };

  const handleAddToQueueClick = () => {
    const payload = buildPayload();
    if (!payload) return;
    setLocalError(null);
    onAddToQueue(payload);
  };

  const year = getReleaseYear(album.releaseDate);
  const statusLabel = formatAlbumStatusLabel(progress.status);
  const currentBarPercent =
    entryMode === 'full'
      ? 100
      : preview.percentAfter ??
        (progress.percentComplete !== null ? progress.percentComplete : 0);

  const primaryDisabled =
    saving || (entryMode === 'tracks' && preview.selectedNewCount === 0);

  const primaryButtonText = (() => {
    if (saving) return 'Logging…';
    if (entryMode === 'full') {
      return partition.isCompletedIdle ? 'Log full album again' : 'Log full album';
    }
    if (preview.selectedNewCount === 0) {
      return 'Select tracks to log';
    }
    const base = `Log Listening (${preview.selectedNewCount} ${
      preview.selectedNewCount === 1 ? 'track' : 'tracks'
    })`;
    if (preview.willCompleteAlbum) {
      return `${base} · Completes album`;
    }
    return base;
  })();

  const allRemainingSelected =
    displayTracks.length > 0 &&
    displayTracks
      .filter((t) => !partition.previousTrackKeys.has(t.trackKey))
      .every((t) => selectedKeys.has(t.trackKey));

  return (
    <div
      className="border border-[#C9F23D]/45 bg-[#121210]"
      role="region"
      aria-label={`Select tracks for ${album.title}`}
    >
      {/* Album Header */}
      <div className="flex items-start justify-between gap-4 border-b border-[#F0EDE6]/[0.1] p-4 sm:p-5">
        <div className="flex min-w-0 items-start gap-4">
          <div className="w-16 shrink-0 sm:w-20">
            <AlbumArtwork
              title={album.title}
              artistName={album.artistName}
              artworkUrl={album.artworkUrl}
              releaseGroupId={rgId}
              releaseId={releaseId}
              releaseDate={album.releaseDate}
              size="sm"
            />
          </div>
          <div className="min-w-0 space-y-1">
            <div className="flex flex-wrap items-center gap-x-2.5 gap-y-1 font-mono text-[10px] uppercase tracking-wider tabular-nums">
              <span
                className={
                  progress.status === 'in_progress'
                    ? 'text-[#C9F23D]'
                    : progress.status === 'completed'
                      ? 'text-[#F0EDE6]'
                      : 'text-[#9B9991]'
                }
              >
                {statusLabel}
              </span>
              {progress.status === 'in_progress' && effectiveTotalTracks !== null && (
                <span className="text-[#9B9991]">
                  · {progress.completedCount}/{effectiveTotalTracks} previously saved
                </span>
              )}
              {progress.status === 'completed' && progress.completedListenCount > 0 && (
                <span className="text-[#9B9991]">
                  · {progress.completedListenCount}{' '}
                  {progress.completedListenCount === 1 ? 'listen' : 'listens'}
                </span>
              )}
            </div>
            <h3 className="font-display text-lg font-extrabold leading-tight text-[#F0EDE6] sm:text-xl">
              {album.title}
            </h3>
            <p className="truncate text-xs text-[#9B9991]">
              {album.artistName}
              {year ? ` · ${year}` : ''}
              {effectiveTotalTracks ? ` · ${effectiveTotalTracks} tracks` : ''}
            </p>
            <p className="font-mono text-[11px] text-[#6C6B64] tabular-nums">
              Logging for {formatDisplayDate(sessionDate, { weekday: false })}
            </p>
          </div>
        </div>

        <button
          type="button"
          onClick={onClose}
          className="inline-flex h-9 w-9 shrink-0 items-center justify-center border border-[#F0EDE6]/[0.14] text-[#9B9991] transition-colors hover:border-[#F0EDE6]/40 hover:text-[#F0EDE6]"
          aria-label="Close track selector"
        >
          <X className="h-4 w-4" />
        </button>
      </div>

      {/* Mode Switch + Live Progress */}
      <div className="space-y-3 border-b border-[#F0EDE6]/[0.1] bg-[#0B0B0A]/60 px-4 py-3.5 sm:px-5">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center border border-[#F0EDE6]/[0.14]" role="radiogroup" aria-label="Logging mode for this album">
            <button
              type="button"
              role="radio"
              aria-checked={entryMode === 'tracks'}
              onClick={() => {
                setEntryMode('tracks');
                setLocalError(null);
              }}
              className={`type-condensed inline-flex min-h-[36px] items-center gap-1.5 px-3.5 text-[11px] font-bold transition-colors ${
                entryMode === 'tracks'
                  ? 'bg-[#C9F23D] text-[#0B0B0A]'
                  : 'text-[#9B9991] hover:text-[#F0EDE6]'
              }`}
            >
              <ListChecks className="h-3.5 w-3.5" />
              <span>Select tracks</span>
            </button>
            <button
              type="button"
              role="radio"
              aria-checked={entryMode === 'full'}
              onClick={() => {
                setEntryMode('full');
                setLocalError(null);
              }}
              className={`type-condensed inline-flex min-h-[36px] items-center gap-1.5 border-l border-[#F0EDE6]/[0.14] px-3.5 text-[11px] font-bold transition-colors ${
                entryMode === 'full'
                  ? 'bg-[#F0EDE6] text-[#0B0B0A]'
                  : 'text-[#9B9991] hover:text-[#F0EDE6]'
              }`}
            >
              <Disc3 className="h-3.5 w-3.5" />
              <span>Full album</span>
            </button>
          </div>

          <div className="font-mono text-[11px] tabular-nums">
            {entryMode === 'full' ? (
              <span className="text-[#F0EDE6]">
                {effectiveTotalTracks ? `${effectiveTotalTracks}/${effectiveTotalTracks} tracks` : 'Full album listen'}
              </span>
            ) : (
              <span className="flex flex-wrap items-center gap-x-2 text-[#9B9991]">
                <span className="font-bold text-[#F0EDE6]">
                  {effectiveTotalTracks !== null
                    ? `${preview.projectedCompleted}/${effectiveTotalTracks} tracks`
                    : `${preview.selectedNewCount} selected`}
                </span>
                {preview.previousCount > 0 && (
                  <span className="text-[#6C6B64]">
                    ({preview.previousCount} saved + {preview.selectedNewCount} new)
                  </span>
                )}
                {preview.willCompleteAlbum && (
                  <span className="text-[#C9F23D]">· Completes album</span>
                )}
              </span>
            )}
          </div>
        </div>

        {/* Hairline Progress Bar */}
        {effectiveTotalTracks !== null && effectiveTotalTracks > 0 && (() => {
          const prevPct =
            entryMode === 'tracks' && preview.previousCount > 0
              ? Math.min(100, Math.round((preview.previousCount / effectiveTotalTracks) * 100))
              : 0;
          const activePct =
            entryMode === 'full'
              ? 100
              : prevPct > 0
                ? Math.max(
                    0,
                    Math.min(
                      100 - prevPct,
                      Math.round((preview.selectedNewCount / effectiveTotalTracks) * 100),
                    ),
                  )
                : currentBarPercent;
          return (
            <div className="h-1.5 w-full overflow-hidden bg-[#F0EDE6]/[0.08]">
              <div className="relative h-full w-full">
                {prevPct > 0 && (
                  <div
                    className="absolute inset-y-0 left-0 bg-[#F0EDE6]/40 transition-all duration-200"
                    style={{ width: `${prevPct}%` }}
                  />
                )}
                <div
                  className={`absolute inset-y-0 transition-all duration-200 ${
                    entryMode === 'full' ? 'bg-[#F0EDE6]' : 'bg-[#C9F23D]'
                  }`}
                  style={{ left: `${prevPct}%`, width: `${activePct}%` }}
                />
              </div>
            </div>
          );
        })()}

        {partition.isCompletedIdle && entryMode === 'tracks' && (
          <p className="text-[11px] leading-relaxed text-[#9B9991]">
            Previously completed ({progress.completedListenCount}{' '}
            {progress.completedListenCount === 1 ? 'listen' : 'listens'}). Selecting tracks starts a
            new listening run without changing past dates.
          </p>
        )}

        {partition.hasActivePartialRun && entryMode === 'tracks' && (
          <p className="text-[11px] leading-relaxed text-[#9B9991]">
            Restored {partition.previousTrackKeys.size}{' '}
            {partition.previousTrackKeys.size === 1 ? 'track' : 'tracks'} already completed on
            earlier dates. Checked & locked tracks will not be logged again.
          </p>
        )}
      </div>

      {/* Tracklist Body */}
      {entryMode === 'full' ? (
        <div className="px-4 py-6 sm:px-5">
          <p className="max-w-xl text-sm leading-relaxed text-[#9B9991]">
            Logs <span className="text-[#F0EDE6]">{album.title}</span> as a complete full-album
            listen on {formatDisplayDate(sessionDate)}.{' '}
            {partition.isCompletedIdle
              ? 'Your previous listening sessions are kept intact.'
              : 'Switch to Select tracks if you only listened to part of it.'}
          </p>
        </div>
      ) : (
        <div className="space-y-3 p-4 sm:p-5">
          {!isOnline && tracks.length > 0 && (
            <p className="inline-flex items-center gap-1.5 font-mono text-[10px] text-amber-300">
              <WifiOff className="h-3 w-3" />
              <span>Using cached tracklist offline.</span>
            </p>
          )}

          {loadingTracklist && displayTracks.length === 0 ? (
            <div className="flex min-h-[140px] items-center justify-center gap-2.5 text-xs text-[#9B9991]">
              <Loader2 className="h-4 w-4 animate-spin text-[#C9F23D]" />
              <span>Loading tracklist…</span>
            </div>
          ) : displayTracks.length === 0 ? (
            <div className="space-y-4 border border-dashed border-[#F0EDE6]/[0.16] p-4">
              <div className="space-y-1">
                <p className="text-xs font-medium text-[#F0EDE6]">
                  {tracklistMessage || 'Tracklist is unavailable for this release.'}
                </p>
                <p className="text-[11px] text-[#9B9991]">
                  You can retry, enter the album’s track count to select by track number, or switch
                  to Full album.
                </p>
              </div>
              <div className="flex flex-wrap items-center gap-2">
                {tracklistUnavailable && isOnline && (
                  <button
                    type="button"
                    onClick={() => setRetryNonce((n) => n + 1)}
                    className="type-condensed inline-flex min-h-[36px] items-center gap-1.5 border border-[#F0EDE6]/[0.2] px-3 text-[11px] font-bold text-[#F0EDE6] hover:border-[#C9F23D] hover:text-[#C9F23D]"
                  >
                    <RotateCw className="h-3.5 w-3.5" />
                    <span>Retry</span>
                  </button>
                )}
                <div className="flex items-center gap-2">
                  <label htmlFor="manual-track-count" className="font-mono text-[10px] text-[#9B9991]">
                    Track count
                  </label>
                  <input
                    id="manual-track-count"
                    type="number"
                    min={1}
                    max={200}
                    inputMode="numeric"
                    value={manualTotalDraft}
                    onChange={(e) => setManualTotalDraft(e.target.value)}
                    placeholder="e.g. 22"
                    className="h-9 w-24 border border-[#F0EDE6]/[0.2] bg-[#0B0B0A] px-2.5 font-mono text-xs text-[#F0EDE6] tabular-nums focus:border-[#C9F23D] focus:outline-none"
                  />
                </div>
              </div>
            </div>
          ) : (
            <>
              {/* Quick selection toolbar */}
              <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[#F0EDE6]/[0.08] pb-2.5">
                <span className="font-mono text-[10px] uppercase tracking-wider text-[#9B9991]">
                  Tick only tracks listened to completely
                </span>
                <div className="flex items-center gap-3 font-mono text-[11px]">
                  {!allRemainingSelected && (
                    <button
                      type="button"
                      onClick={handleSelectRemaining}
                      className="text-[#C9F23D] underline underline-offset-4 hover:text-[#D8FA5E]"
                    >
                      {partition.previousTrackKeys.size > 0 ? 'Select remaining' : 'Select all'}
                    </button>
                  )}
                  {preview.selectedNewCount > 0 && (
                    <button
                      type="button"
                      onClick={handleClearSelection}
                      className="text-[#9B9991] underline underline-offset-4 hover:text-[#F0EDE6]"
                    >
                      Clear
                    </button>
                  )}
                </div>
              </div>

              {/* Scrollable track list */}
              <div className="relative max-h-[360px] space-y-4 overflow-y-auto pr-1">
                {discGroups.map(([discNum, discTracks]) => (
                  <div key={discNum} className="space-y-1">
                    {hasMultipleDiscs && (
                      <p className="sticky top-0 z-10 border-b border-[#F0EDE6]/[0.08] bg-[#121210] py-1 font-mono text-[10px] uppercase tracking-widest text-[#9B9991]">
                        Disc {discNum}
                      </p>
                    )}
                    <ul className="divide-y divide-[#F0EDE6]/[0.06]">
                      {discTracks.map((track) => {
                        const prevDate = partition.previousTrackDateMap[track.trackKey];
                        const isPreviouslyCompleted = Boolean(prevDate);
                        const isSelected = selectedKeys.has(track.trackKey);
                        const isChecked = isPreviouslyCompleted || isSelected;
                        const durationStr = formatTrackDuration(track.durationMs);

                        return (
                          <li
                            key={track.trackKey}
                            className={`group flex items-center justify-between gap-2 transition-colors ${
                              isPreviouslyCompleted
                                ? 'bg-[#F0EDE6]/[0.02] text-[#6C6B64]'
                                : isSelected
                                  ? 'bg-[#C9F23D]/[0.08] text-[#F0EDE6]'
                                  : 'text-[#F0EDE6] hover:bg-[#1A1A17]'
                            }`}
                          >
                            <label
                              className={`relative flex min-h-[44px] flex-1 cursor-pointer items-center gap-3 px-2 py-2 ${
                                isPreviouslyCompleted ? 'cursor-default' : ''
                              }`}
                            >
                              <input
                                type="checkbox"
                                checked={isChecked}
                                disabled={isPreviouslyCompleted}
                                onChange={() => toggleTrack(track.trackKey)}
                                className="peer sr-only left-2 top-1/2 -translate-y-1/2"
                              />
                              <span
                                className={`flex h-5 w-5 shrink-0 items-center justify-center border transition-colors peer-focus-visible:ring-1 peer-focus-visible:ring-[#C9F23D] peer-focus-visible:ring-offset-1 peer-focus-visible:ring-offset-[#121210] ${
                                  isPreviouslyCompleted
                                    ? 'border-[#F0EDE6]/25 bg-[#F0EDE6]/15 text-[#9B9991]'
                                    : isSelected
                                      ? 'border-[#C9F23D] bg-[#C9F23D] text-[#0B0B0A]'
                                      : 'border-[#F0EDE6]/25 bg-transparent text-transparent group-hover:border-[#F0EDE6]/55'
                                }`}
                                aria-hidden="true"
                              >
                                {isPreviouslyCompleted ? (
                                  <Check className="h-3.5 w-3.5" strokeWidth={2.5} />
                                ) : isSelected ? (
                                  <Check className="h-3.5 w-3.5" strokeWidth={2.8} />
                                ) : null}
                              </span>

                              <span className="w-6 shrink-0 text-right font-mono text-[11px] text-[#6C6B64] tabular-nums">
                                {String(track.trackNumber).padStart(2, '0')}
                              </span>

                              <span className="min-w-0 flex-1 truncate text-[13px] font-medium">
                                {track.title}
                              </span>

                              {isPreviouslyCompleted ? (
                                <span className="inline-flex shrink-0 items-center gap-1 font-mono text-[10px] text-[#9B9991] tabular-nums">
                                  <Lock className="h-2.5 w-2.5" />
                                  <span>{formatDisplayDate(prevDate, { includeYear: false })}</span>
                                </span>
                              ) : isSelected ? (
                                <span className="shrink-0 font-mono text-[10px] text-[#C9F23D]">
                                  This visit
                                </span>
                              ) : durationStr ? (
                                <span className="shrink-0 font-mono text-[10px] text-[#6C6B64] tabular-nums">
                                  {durationStr}
                                </span>
                              ) : null}
                            </label>

                            {!isPreviouslyCompleted && !isSelected && (
                              <button
                                type="button"
                                onClick={() => selectUpToTrack(track)}
                                className="mr-2 hidden shrink-0 border border-[#F0EDE6]/[0.14] px-2 py-1 font-mono text-[10px] text-[#9B9991] transition-colors hover:border-[#C9F23D] hover:text-[#C9F23D] group-hover:inline-flex"
                                title={`Select tracks through ${track.trackNumber}`}
                              >
                                Up to {track.trackNumber}
                              </button>
                            )}
                          </li>
                        );
                      })}
                    </ul>
                  </div>
                ))}
              </div>
            </>
          )}
        </div>
      )}

      {localError && (
        <div
          className="mx-4 mb-3 border border-red-500/40 bg-red-950/30 px-3.5 py-2.5 text-xs text-red-200 sm:mx-5"
          role="alert"
        >
          {localError}
        </div>
      )}

      {/* Footer Actions */}
      <div className="flex flex-wrap items-center justify-between gap-2.5 border-t border-[#F0EDE6]/[0.1] bg-[#0B0B0A]/60 px-4 py-3.5 sm:px-5">
        <div className="flex flex-wrap items-center gap-2.5">
          <button
            type="button"
            onClick={() => void handleLogClick()}
            disabled={primaryDisabled}
            className="type-condensed inline-flex min-h-[44px] items-center justify-center gap-2 bg-[#C9F23D] px-5 text-xs font-bold text-[#0B0B0A] transition-colors hover:bg-[#D8FA5E] disabled:cursor-not-allowed disabled:opacity-45"
          >
            {saving && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
            <span>{primaryButtonText}</span>
          </button>

          <button
            type="button"
            onClick={handleAddToQueueClick}
            disabled={primaryDisabled}
            className="type-condensed inline-flex min-h-[44px] items-center justify-center gap-1.5 border border-[#F0EDE6]/[0.2] px-4 text-xs font-bold text-[#F0EDE6] transition-colors hover:border-[#C9F23D] hover:text-[#C9F23D] disabled:cursor-not-allowed disabled:opacity-45"
          >
            <Plus className="h-3.5 w-3.5" />
            <span>
              {isInQueue
                ? 'Update in visit'
                : otherQueuedCount > 0
                  ? 'Add to visit'
                  : 'Queue & add more'}
            </span>
          </button>
        </div>

        <button
          type="button"
          onClick={onClose}
          className="type-condensed inline-flex min-h-[44px] items-center px-3 text-xs text-[#9B9991] transition-colors hover:text-[#F0EDE6]"
        >
          Back
        </button>
      </div>
    </div>
  );
};
