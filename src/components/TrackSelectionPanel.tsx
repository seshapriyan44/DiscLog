import React, { useEffect, useMemo, useState } from 'react';
import {
  Album,
  Check,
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
import { triggerHaptic } from '../lib/haptics.ts';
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
    triggerHaptic('light');
    setLocalError(null);
    setSelectedKeys((prev) => {
      const next = new Set(prev);
      if (next.has(trackKey)) next.delete(trackKey);
      else next.add(trackKey);
      return next;
    });
  };

  const selectUpToTrack = (target: AlbumTrack) => {
    triggerHaptic('light');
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
    triggerHaptic('light');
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
    triggerHaptic('medium');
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
    triggerHaptic('light');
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
      return `${base} · Completes LP`;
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
      className="detail-enter overflow-hidden rounded-[2px] border border-[#B7F000]/40 bg-[#131313] shadow-[0_24px_60px_-28px_rgba(0,0,0,0.85)]"
      role="region"
      aria-label={`Select tracks for ${album.title}`}
    >
      {/* Clean Distraction-Free Logging Header */}
      <div className="border-b border-[#F5F5F2]/[0.10] bg-[#0E0E0E] p-5 sm:p-6">
        <div className="flex items-start justify-between gap-4">
          <div className="flex min-w-0 items-center gap-4">
            <div className="w-[72px] shrink-0 sm:w-20">
              <AlbumArtwork
                title={album.title}
                artistName={album.artistName}
                artworkUrl={album.artworkUrl}
                releaseGroupId={rgId}
                releaseId={releaseId}
                releaseDate={album.releaseDate}
                size="md"
              />
            </div>

            <div className="min-w-0 space-y-1.5">
              <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 font-mono text-[10px] uppercase tracking-[0.12em] tabular-nums">
                <span
                  className={
                    progress.status === 'in_progress'
                      ? 'text-[#B7F000]'
                      : progress.status === 'completed'
                        ? 'text-[#F5F5F2]'
                        : 'text-[#A1A1AA]'
                  }
                >
                  {statusLabel}
                </span>
                {progress.status === 'in_progress' && effectiveTotalTracks !== null && (
                  <span className="text-[#D4D4D8]">
                    · {progress.completedCount}/{effectiveTotalTracks} previously saved
                  </span>
                )}
                {progress.status === 'completed' && progress.completedListenCount > 0 && (
                  <span className="text-[#D4D4D8]">
                    · {progress.completedListenCount}{' '}
                    {progress.completedListenCount === 1 ? 'listen' : 'listens'}
                  </span>
                )}
              </div>

              <h3 className="type-display text-2xl font-medium leading-[1.06] text-[#F5F5F2] sm:text-3xl">
                {album.title}
              </h3>

              <p className="truncate text-sm text-[#D4D4D8]">
                {album.artistName}
                {year ? ` · ${year}` : ''}
                {effectiveTotalTracks ? ` · ${effectiveTotalTracks} tracks` : ''}
              </p>

              <p className="font-mono text-[11px] text-[#A1A1AA] tabular-nums">
                Entry date · {formatDisplayDate(sessionDate, { weekday: false })}
              </p>
            </div>
          </div>

          <div className="flex shrink-0 flex-col items-end gap-2">
            <button
              type="button"
              onClick={onClose}
              className="press-tactile inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-[2px] border border-[#F5F5F2]/[0.18] bg-[#141414] text-[#D4D4D8] transition-colors hover:border-[#F5F5F2]/45 hover:text-[#F5F5F2]"
              aria-label="Close track selector"
            >
              <X className="h-4 w-4" />
            </button>

            {effectiveTotalTracks !== null && effectiveTotalTracks > 0 && (
              <div className="hidden rounded-[2px] border border-[#F5F5F2]/[0.12] bg-[#131313] px-2.5 py-1.5 text-right font-mono tabular-nums sm:block">
                <p className="text-[12px] font-bold leading-none text-[#F5F5F2]">
                  {entryMode === 'full'
                    ? `${effectiveTotalTracks}/${effectiveTotalTracks}`
                    : `${preview.projectedCompleted}/${effectiveTotalTracks}`}
                </p>
                <p className="mt-1 text-[9px] uppercase tracking-[0.08em] text-[#8B8B93]">
                  tracks
                </p>
              </div>
            )}
          </div>
        </div>
      </div>

      {/* Mode Switch + Live Two-Tone Progress */}
      <div className="space-y-3 border-b border-[#F5F5F2]/[0.09] bg-[#0D0D0D] px-5 py-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div
            className="flex items-center overflow-hidden rounded-[2px] border border-[#F5F5F2]/[0.16] bg-[#141414]"
            role="radiogroup"
            aria-label="Logging mode for this album"
          >
            <button
              type="button"
              role="radio"
              aria-checked={entryMode === 'tracks'}
              onClick={() => {
                triggerHaptic('light');
                setEntryMode('tracks');
                setLocalError(null);
              }}
              className={`type-ui inline-flex min-h-[38px] items-center gap-1.5 px-3.5 text-[12px] font-medium transition-colors ${
                entryMode === 'tracks'
                  ? 'bg-[#B7F000] text-[#090909]'
                  : 'text-[#A1A1AA] hover:text-[#F5F5F2]'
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
                triggerHaptic('light');
                setEntryMode('full');
                setLocalError(null);
              }}
              className={`type-ui inline-flex min-h-[38px] items-center gap-1.5 border-l border-[#F5F5F2]/[0.14] px-3.5 text-[12px] font-medium transition-colors ${
                entryMode === 'full'
                  ? 'bg-[#F5F5F2] text-[#090909]'
                  : 'text-[#A1A1AA] hover:text-[#F5F5F2]'
              }`}
            >
              <Album className="h-3.5 w-3.5" />
              <span>Full album</span>
            </button>
          </div>

          <div className="font-mono text-[11px] tabular-nums">
            {entryMode === 'full' ? (
              <span className="text-[#F5F5F2]">
                {effectiveTotalTracks
                  ? `${effectiveTotalTracks}/${effectiveTotalTracks} tracks`
                  : 'Complete album listen'}
              </span>
            ) : (
              <span className="flex flex-wrap items-center gap-x-2 text-[#A1A1AA]">
                <span className="font-bold text-[#F5F5F2]">
                  {effectiveTotalTracks !== null
                    ? `${preview.projectedCompleted}/${effectiveTotalTracks} tracks`
                    : `${preview.selectedNewCount} selected`}
                </span>
                {preview.previousCount > 0 && (
                  <span className="text-[#8B8B93]">
                    ({preview.previousCount} saved + {preview.selectedNewCount} new)
                  </span>
                )}
                {preview.willCompleteAlbum && (
                  <span className="text-[#B7F000]">· Completes LP</span>
                )}
              </span>
            )}
          </div>
        </div>

        {/* Hairline Two-Tone Progress Bar (previously saved off-white vs newly selected lime) */}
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
            <div className="h-1.5 w-full overflow-hidden rounded-full bg-[#F5F5F2]/[0.08]">
              <div className="relative h-full w-full">
                {prevPct > 0 && (
                  <div
                    className="absolute inset-y-0 left-0 bg-[#F5F5F2]/45 transition-all duration-300"
                    style={{ width: `${prevPct}%` }}
                  />
                )}
                <div
                  className={`absolute inset-y-0 transition-all duration-300 ${
                    entryMode === 'full' ? 'bg-[#F5F5F2]' : 'bg-[#B7F000]'
                  }`}
                  style={{ left: `${prevPct}%`, width: `${activePct}%` }}
                />
              </div>
            </div>
          );
        })()}

        {partition.isCompletedIdle && entryMode === 'tracks' && (
          <p className="text-[11px] leading-relaxed text-[#A1A1AA]">
            Previously completed ({progress.completedListenCount}{' '}
            {progress.completedListenCount === 1 ? 'listen' : 'listens'}). Selecting tracks starts a
            new listening run without changing past dates.
          </p>
        )}

        {partition.hasActivePartialRun && entryMode === 'tracks' && (
          <p className="text-[11px] leading-relaxed text-[#A1A1AA]">
            Restored {partition.previousTrackKeys.size}{' '}
            {partition.previousTrackKeys.size === 1 ? 'track' : 'tracks'} already completed on
            earlier dates. Locked tracks will not be logged twice.
          </p>
        )}
      </div>

      {/* Tracklist Body */}
      {entryMode === 'full' ? (
        <div className="px-5 py-8">
          <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:gap-5">
            <span className="font-mono text-[10px] uppercase tracking-[0.14em] text-[#B7F000]">
              Full spin
            </span>
            <p className="max-w-xl text-sm leading-relaxed text-[#D4D4D8]">
              Logs <span className="font-medium text-[#F5F5F2]">{album.title}</span> as a complete
              album listen on {formatDisplayDate(sessionDate)}.{' '}
              {partition.isCompletedIdle
                ? 'Your previous listening sessions stay intact.'
                : 'Switch to Select tracks if you only finished part of the record.'}
            </p>
          </div>
        </div>
      ) : (
        <div className="space-y-3 p-4 sm:p-5">
          {!isOnline && tracks.length > 0 && (
            <p className="inline-flex items-center gap-1.5 font-mono text-[10px] text-[#EAB308]">
              <WifiOff className="h-3 w-3" />
              <span>Using cached tracklist offline.</span>
            </p>
          )}

          {loadingTracklist && displayTracks.length === 0 ? (
            <div className="flex min-h-[160px] items-center justify-center gap-2.5 text-xs text-[#A1A1AA]">
              <Loader2 className="h-4 w-4 animate-spin text-[#B7F000]" />
              <span>Reading tracklist from sleeve…</span>
            </div>
          ) : displayTracks.length === 0 ? (
            <div className="space-y-4 rounded-[2px] border border-dashed border-[#F5F5F2]/[0.16] p-5">
              <div className="space-y-1">
                <p className="text-sm font-medium text-[#F5F5F2]">
                  {tracklistMessage || 'Tracklist is unavailable for this release.'}
                </p>
                <p className="text-xs text-[#A1A1AA]">
                  You can retry, enter the album’s track count to select by track number, or switch
                  to Full album.
                </p>
              </div>
              <div className="flex flex-wrap items-center gap-2.5">
                {tracklistUnavailable && isOnline && (
                  <button
                    type="button"
                    onClick={() => setRetryNonce((n) => n + 1)}
                    className="type-ui inline-flex min-h-[38px] items-center gap-1.5 rounded-[2px] border border-[#F5F5F2]/[0.20] px-3.5 text-[12px] font-medium text-[#F5F5F2] hover:border-[#B7F000] hover:text-[#B7F000]"
                  >
                    <RotateCw className="h-3.5 w-3.5" />
                    <span>Retry</span>
                  </button>
                )}
                <div className="flex items-center gap-2">
                  <label
                    htmlFor="manual-track-count"
                    className="font-mono text-[10px] uppercase tracking-[0.08em] text-[#A1A1AA]"
                  >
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
                    className="h-9 w-24 rounded-[2px] border border-[#F5F5F2]/[0.20] bg-[#090909] px-2.5 font-mono text-xs text-[#F5F5F2] tabular-nums focus:border-[#B7F000] focus:outline-none"
                  />
                </div>
              </div>
            </div>
          ) : (
            <>
              {/* Quick selection toolbar */}
              <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[#F5F5F2]/[0.09] pb-2.5">
                <span className="font-mono text-[10px] uppercase tracking-[0.12em] text-[#A1A1AA]">
                  Tick only tracks listened to completely
                </span>
                <div className="flex items-center gap-4 font-mono text-[11px]">
                  {!allRemainingSelected && (
                    <button
                      type="button"
                      onClick={handleSelectRemaining}
                      className="text-[#B7F000] underline underline-offset-4 transition-colors hover:text-[#C8F533]"
                    >
                      {partition.previousTrackKeys.size > 0 ? 'Select remaining' : 'Select all'}
                    </button>
                  )}
                  {preview.selectedNewCount > 0 && (
                    <button
                      type="button"
                      onClick={handleClearSelection}
                      className="text-[#A1A1AA] underline underline-offset-4 transition-colors hover:text-[#F5F5F2]"
                    >
                      Clear
                    </button>
                  )}
                </div>
              </div>

              {/* Scrollable track list - `relative` keeps sr-only inputs anchored inside scroll container */}
              <div className="relative max-h-[380px] space-y-4 overflow-y-auto pr-1">
                {discGroups.map(([discNum, discTracks]) => (
                  <div key={discNum} className="space-y-1">
                    {hasMultipleDiscs && (
                      <p className="sticky top-0 z-10 border-b border-[#F5F5F2]/[0.10] bg-[#131313] py-1.5 font-mono text-[10px] uppercase tracking-[0.16em] text-[#B7F000]">
                        Disc {discNum}
                      </p>
                    )}
                    <ul className="divide-y divide-[#F5F5F2]/[0.06]">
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
                                ? 'bg-[#F5F5F2]/[0.025] text-[#71717A]'
                                : isSelected
                                  ? 'bg-[#B7F000]/[0.10] text-[#F5F5F2]'
                                  : 'text-[#F5F5F2] hover:bg-[#1B1B1B]'
                            }`}
                          >
                            <label
                              className={`relative flex min-h-[46px] flex-1 cursor-pointer items-center gap-3 px-2.5 py-2 ${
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
                                className={`flex h-5 w-5 shrink-0 items-center justify-center rounded-[2px] border transition-colors peer-focus-visible:ring-1 peer-focus-visible:ring-[#B7F000] peer-focus-visible:ring-offset-1 peer-focus-visible:ring-offset-[#131313] ${
                                  isPreviouslyCompleted
                                    ? 'border-[#F5F5F2]/20 bg-[#F5F5F2]/12 text-[#A1A1AA]'
                                    : isSelected
                                      ? 'check-pop border-[#B7F000] bg-[#B7F000] text-[#090909]'
                                      : 'border-[#F5F5F2]/25 bg-transparent text-transparent group-hover:border-[#B7F000]/75'
                                }`}
                                aria-hidden="true"
                              >
                                {isPreviouslyCompleted ? (
                                  <Check className="h-3.5 w-3.5" strokeWidth={2.5} />
                                ) : isSelected ? (
                                  <Check className="h-3.5 w-3.5" strokeWidth={2.8} />
                                ) : null}
                              </span>

                              <span className="w-6 shrink-0 text-right font-mono text-[11px] text-[#71717A] tabular-nums">
                                {String(track.trackNumber).padStart(2, '0')}
                              </span>

                              <span className="min-w-0 flex-1 truncate text-[13.5px] font-medium">
                                {track.title}
                              </span>

                              {isPreviouslyCompleted ? (
                                <span className="inline-flex shrink-0 items-center gap-1 font-mono text-[10px] text-[#A1A1AA] tabular-nums">
                                  <Lock className="h-2.5 w-2.5" />
                                  <span>{formatDisplayDate(prevDate, { includeYear: false })}</span>
                                </span>
                              ) : isSelected ? (
                                <span className="shrink-0 font-mono text-[10px] text-[#B7F000]">
                                  This visit
                                </span>
                              ) : durationStr ? (
                                <span className="shrink-0 font-mono text-[10px] text-[#71717A] tabular-nums">
                                  {durationStr}
                                </span>
                              ) : null}
                            </label>

                            {!isPreviouslyCompleted && !isSelected && (
                              <button
                                type="button"
                                onClick={() => selectUpToTrack(track)}
                                className="mr-2 hidden shrink-0 rounded-[2px] border border-[#F5F5F2]/[0.14] px-2 py-1 font-mono text-[10px] text-[#A1A1AA] transition-colors hover:border-[#B7F000] hover:text-[#B7F000] group-hover:inline-flex"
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
          className="mx-4 mb-3 rounded-[2px] border border-[#E07A6B]/40 bg-[#2B1917] px-3.5 py-2.5 text-xs text-[#F2CFC9] sm:mx-5"
          role="alert"
        >
          {localError}
        </div>
      )}

      {/* Footer Actions */}
      <div className="flex flex-wrap items-center justify-between gap-2.5 border-t border-[#F5F5F2]/[0.10] bg-[#0D0D0D] px-5 py-4">
        <div className="flex flex-wrap items-center gap-2.5">
          <button
            type="button"
            onClick={() => void handleLogClick()}
            disabled={primaryDisabled}
            className="press-tactile type-ui inline-flex min-h-[44px] items-center justify-center gap-2 rounded-[2px] bg-[#B7F000] px-5 text-[13px] font-semibold text-[#090909] transition-colors hover:bg-[#C8F533] disabled:cursor-not-allowed disabled:opacity-45"
          >
            {saving && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
            <span>{primaryButtonText}</span>
          </button>

          <button
            type="button"
            onClick={handleAddToQueueClick}
            disabled={primaryDisabled}
            className="press-tactile type-ui inline-flex min-h-[44px] items-center justify-center gap-1.5 rounded-[2px] border border-[#F5F5F2]/[0.20] px-4 text-[12px] font-medium text-[#F5F5F2] transition-colors hover:border-[#B7F000] hover:text-[#B7F000] disabled:cursor-not-allowed disabled:opacity-45"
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
          className="type-ui inline-flex min-h-[44px] items-center px-3 text-xs font-medium text-[#A1A1AA] transition-colors hover:text-[#F5F5F2]"
        >
          Back
        </button>
      </div>
    </div>
  );
};
