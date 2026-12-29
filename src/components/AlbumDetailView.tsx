import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowLeft,
  ArrowUpRight,
  Check,
  ChevronLeft,
  ChevronRight,
  ImagePlus,
  Loader2,
  Pause,
  Play,
  Plus,
  RotateCw,
} from 'lucide-react';
import type {
  AlbumInput,
  AlbumRecord,
  AlbumTrack,
  DiaryAlbumSummary,
  GymSessionRecord,
  TrackCompletionInput,
} from '../types.ts';
import { fetchAlbumTracklistApi, fetchReleaseGroupDetailsApi } from '../lib/api.ts';
import { loadCachedTracklist, saveCachedTracklist } from '../lib/guestDb.ts';
import {
  formatResolutionLabel,
  isCustomArtworkDataUrl,
  isMusicBrainzUuid,
  parseAlbumSource,
} from '../lib/artwork.ts';
import {
  addDaysToDateStr,
  formatDisplayDate,
  getReleaseYear,
  getTodayLocalDateStr,
} from '../lib/date.ts';
import {
  computeAlbumProgress,
  formatAlbumStatusLabel,
  formatTrackDuration,
  makeTrackKey,
} from '../lib/progress.ts';
import { isNativePlatform, openExternalUrl } from '../lib/native.ts';
import type { ArtworkLoadInfo } from './AlbumArtwork.tsx';
import { VinylAlbum } from './VinylAlbum.tsx';
import { ReplaceArtworkModal } from './ReplaceArtworkModal.tsx';

interface AlbumDetailViewProps {
  album: AlbumRecord;
  summary: DiaryAlbumSummary | null;
  sessions: GymSessionRecord[];
  isOnline: boolean;
  onBack: () => void;
  onLogAgain: (album: AlbumInput) => void;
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
  onAlbumEnriched: (updated: Partial<AlbumRecord> & { musicbrainzReleaseGroupId: string }) => void;
  onSaveAlbumArtwork: (rgId: string, dataUrl: string) => Promise<void>;
  onResetAlbumArtwork: (rgId: string) => Promise<void>;
}

function toShortDate(dateStr: string): string {
  return formatDisplayDate(dateStr, { includeYear: false });
}

export const AlbumDetailView: React.FC<AlbumDetailViewProps> = ({
  album,
  summary,
  sessions,
  isOnline,
  onBack,
  onLogAgain,
  onSavePartialProgress,
  onOpenCalendarDate,
  onAlbumEnriched,
  onSaveAlbumArtwork,
  onResetAlbumArtwork,
}) => {
  const todayStr = getTodayLocalDateStr();
  const rgId = album.musicbrainzReleaseGroupId;

  const [loadingDetails, setLoadingDetails] = useState(false);
  const [trackCount, setTrackCount] = useState<number | null>(album.trackCount);
  const [releaseId, setReleaseId] = useState<string | null>(album.musicbrainzReleaseId);
  const [releaseDate, setReleaseDate] = useState<string | null>(album.releaseDate);
  const [isSpinning, setIsSpinning] = useState(true);
  const [artworkModalOpen, setArtworkModalOpen] = useState(false);
  const [artworkInfo, setArtworkInfo] = useState<ArtworkLoadInfo | null>(null);

  // Tracklist loading & caching state
  const [tracks, setTracks] = useState<AlbumTrack[]>([]);
  const [loadingTracklist, setLoadingTracklist] = useState(false);
  const [tracklistUnavailable, setTracklistUnavailable] = useState(false);
  const [tracklistMessage, setTracklistMessage] = useState<string | null>(null);
  const [tracklistRetryNonce, setTracklistRetryNonce] = useState(0);
  const [manualTotalDraft, setManualTotalDraft] = useState<string>(
    album.trackCount ? String(album.trackCount) : '',
  );

  // Interactive track session draft state
  const [sessionDate, setSessionDate] = useState<string>(todayStr);
  const [selectedKeys, setSelectedKeys] = useState<Set<string>>(() => new Set());
  const [savingProgress, setSavingProgress] = useState(false);
  const [progressError, setProgressError] = useState<string | null>(null);
  const [highlightedTrackKey, setHighlightedTrackKey] = useState<string | null>(null);
  const tracklistSectionRef = useRef<HTMLElement | null>(null);

  const hasCustomArtwork = isCustomArtworkDataUrl(album.artworkUrl);
  const albumSource = parseAlbumSource(rgId);
  const isMbAlbum = isMusicBrainzUuid(rgId);

  useEffect(() => {
    setTrackCount(album.trackCount);
    setReleaseId(album.musicbrainzReleaseId);
    setReleaseDate(album.releaseDate);
    if (album.trackCount && !manualTotalDraft) {
      setManualTotalDraft(String(album.trackCount));
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [album]);

  // Reset session draft date when switching albums
  useEffect(() => {
    setSessionDate(todayStr);
    setProgressError(null);
    setHighlightedTrackKey(null);
  }, [rgId, todayStr]);

  // Lazily enrich track count / preferred release ID / best artwork from MusicBrainz if missing
  useEffect(() => {
    if (!isOnline || !isMbAlbum || album.trackCount !== null) return;
    let cancelled = false;
    setLoadingDetails(true);
    fetchReleaseGroupDetailsApi(rgId)
      .then((details) => {
        if (cancelled) return;
        setTrackCount(details.trackCount);
        setReleaseId(details.musicbrainzReleaseId);
        if (details.releaseDate) setReleaseDate(details.releaseDate);
        if (details.trackCount) {
          setManualTotalDraft((prev) => prev || String(details.trackCount));
        }
        onAlbumEnriched({
          musicbrainzReleaseGroupId: rgId,
          musicbrainzReleaseId: details.musicbrainzReleaseId,
          trackCount: details.trackCount,
          releaseDate: details.releaseDate ?? album.releaseDate,
          artworkUrl: hasCustomArtwork ? album.artworkUrl : details.artworkUrl,
        });
      })
      .catch(() => {
        // Leave metadata as-is if MusicBrainz lookup fails
      })
      .finally(() => {
        if (!cancelled) setLoadingDetails(false);
      });
    return () => {
      cancelled = true;
    };
  }, [
    rgId,
    album.trackCount,
    album.releaseDate,
    album.artworkUrl,
    hasCustomArtwork,
    isMbAlbum,
    isOnline,
    onAlbumEnriched,
  ]);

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
        setTrackCount((prev) => prev ?? cached.tracks.length);
        if (!isOnline && tracklistRetryNonce === 0) {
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
          setTrackCount((prev) => prev ?? resp.tracks.length);
          void saveCachedTracklist(rgId, resp);
          if (!album.trackCount) {
            onAlbumEnriched({
              musicbrainzReleaseGroupId: rgId,
              trackCount: resp.tracks.length,
            });
          }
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
            'Could not load the tracklist right now. You can retry or track by number below.',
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
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [rgId, releaseId, isOnline, tracklistRetryNonce]);

  const manualTotalCount = useMemo(() => {
    const parsed = Number.parseInt(manualTotalDraft.trim(), 10);
    return Number.isFinite(parsed) && parsed > 0 && parsed <= 500 ? parsed : null;
  }, [manualTotalDraft]);

  const effectiveTotalTracks = useMemo(() => {
    if (tracks.length > 0) return tracks.length;
    return trackCount ?? manualTotalCount ?? null;
  }, [tracks.length, trackCount, manualTotalCount]);

  // Fallback synthetic tracks when tracklist metadata is unavailable but a track count is known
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

  // Existing partial log specifically on the currently selected sessionDate
  const existingLogOnDate = useMemo(() => {
    const session = sessions.find((s) => s.sessionDate === sessionDate);
    if (!session) return null;
    return (
      session.logs.find((l) => l.album.musicbrainzReleaseGroupId === rgId) ?? null
    );
  }, [sessions, sessionDate, rgId]);

  // Sync draft checkboxes when changing sessionDate or when saved sessions update
  useEffect(() => {
    if (existingLogOnDate?.isPartial && Array.isArray(existingLogOnDate.trackCompletions)) {
      setSelectedKeys(new Set(existingLogOnDate.trackCompletions.map((t) => t.trackKey)));
    } else {
      setSelectedKeys(new Set());
    }
    setProgressError(null);
  }, [existingLogOnDate, sessionDate, rgId]);

  // Tracks already completed on OTHER dates in the active unfinished run
  const priorCompletedDateByKey = useMemo(() => {
    const map = new Map<string, string>();
    if (progress.status !== 'in_progress') return map;
    for (const [trackKey, dateStr] of Object.entries(progress.trackSessionDateMap)) {
      if (dateStr !== sessionDate) {
        map.set(trackKey, dateStr);
      }
    }
    return map;
  }, [progress.status, progress.trackSessionDateMap, sessionDate]);

  const displayTrackByKey = useMemo(() => {
    const map = new Map<string, AlbumTrack>();
    for (const t of displayTracks) {
      map.set(t.trackKey, t);
    }
    return map;
  }, [displayTracks]);

  // Projected totals combining already-completed tracks on other dates + current draft for sessionDate
  const projectedCompletedKeys = useMemo(() => {
    const next = new Set<string>(priorCompletedDateByKey.keys());
    for (const key of selectedKeys) {
      next.add(key);
    }
    return next;
  }, [priorCompletedDateByKey, selectedKeys]);

  const projectedCount = projectedCompletedKeys.size;
  const projectedTotal = effectiveTotalTracks;
  const willCompleteAlbum =
    projectedTotal !== null && projectedTotal > 0 && projectedCount >= projectedTotal;

  const discs = useMemo(() => {
    const map = new Map<number, AlbumTrack[]>();
    for (const t of displayTracks) {
      const list = map.get(t.discNumber) ?? [];
      list.push(t);
      map.set(t.discNumber, list);
    }
    return Array.from(map.entries())
      .sort((a, b) => a[0] - b[0])
      .map(([discNumber, items]) => ({ discNumber, tracks: items }));
  }, [displayTracks]);

  const hasChangesForDate = useMemo(() => {
    const savedKeys = new Set(
      existingLogOnDate?.isPartial
        ? (existingLogOnDate.trackCompletions ?? []).map((t) => t.trackKey)
        : [],
    );
    if (savedKeys.size !== selectedKeys.size) return true;
    for (const k of selectedKeys) {
      if (!savedKeys.has(k)) return true;
    }
    return false;
  }, [existingLogOnDate, selectedKeys]);

  const handleToggleTrack = (trackKey: string) => {
    if (priorCompletedDateByKey.has(trackKey)) return;
    setProgressError(null);
    setSelectedKeys((prev) => {
      const next = new Set(prev);
      if (next.has(trackKey)) {
        next.delete(trackKey);
      } else {
        next.add(trackKey);
      }
      return next;
    });
  };

  const handleMarkUpTo = (targetTrack: AlbumTrack) => {
    setProgressError(null);
    setSelectedKeys((prev) => {
      const next = new Set(prev);
      for (const t of displayTracks) {
        if (priorCompletedDateByKey.has(t.trackKey)) continue;
        const isBeforeOrSame =
          t.discNumber < targetTrack.discNumber ||
          (t.discNumber === targetTrack.discNumber && t.trackNumber <= targetTrack.trackNumber);
        if (isBeforeOrSame) {
          next.add(t.trackKey);
        }
      }
      return next;
    });
  };

  const handleSelectRemaining = () => {
    setProgressError(null);
    const next = new Set<string>();
    for (const t of displayTracks) {
      if (!priorCompletedDateByKey.has(t.trackKey)) {
        next.add(t.trackKey);
      }
    }
    setSelectedKeys(next);
  };

  const handleClearSelection = () => {
    setProgressError(null);
    setSelectedKeys(new Set());
  };

  const handleResumeListening = useCallback(() => {
    tracklistSectionRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' });
    if (progress.nextTrack) {
      const key = progress.nextTrack.trackKey;
      setHighlightedTrackKey(key);
      window.setTimeout(() => {
        const el = document.getElementById(`track-row-${key}`);
        el?.focus({ preventScroll: true });
      }, 420);
      window.setTimeout(() => {
        setHighlightedTrackKey((curr) => (curr === key ? null : curr));
      }, 2600);
    }
  }, [progress.nextTrack]);

  const toAlbumInputPayload = (): AlbumInput => ({
    musicbrainzReleaseGroupId: rgId,
    musicbrainzReleaseId: releaseId,
    title: album.title,
    artistName: album.artistName,
    releaseDate,
    artworkUrl: album.artworkUrl,
    trackCount: effectiveTotalTracks,
    primaryType: album.primaryType,
  });

  const handleSaveTrackProgress = async () => {
    if (savingProgress) return;
    if (selectedKeys.size === 0 && !existingLogOnDate?.isPartial) {
      setProgressError('Select at least one track you listened to completely before saving.');
      return;
    }

    setSavingProgress(true);
    setProgressError(null);
    try {
      const trackInputs: TrackCompletionInput[] = Array.from(selectedKeys).map((key) => {
        const meta = displayTrackByKey.get(key);
        if (meta) {
          return {
            trackKey: meta.trackKey,
            providerTrackId: meta.providerTrackId ?? null,
            discNumber: meta.discNumber,
            trackNumber: meta.trackNumber,
            trackTitle: meta.title,
            durationMs: meta.durationMs ?? null,
          };
        }
        const match = /^d(\d+):t(\d+)$/.exec(key);
        const discNumber = match ? Number(match[1]) : 1;
        const trackNumber = match ? Number(match[2]) : 1;
        return {
          trackKey: key,
          providerTrackId: null,
          discNumber,
          trackNumber,
          trackTitle: `Track ${trackNumber}`,
          durationMs: null,
        };
      });

      await onSavePartialProgress(sessionDate, toAlbumInputPayload(), {
        isPartial: true,
        totalTracksSnapshot: effectiveTotalTracks,
        tracks: trackInputs,
        completedAlbumNow: willCompleteAlbum && selectedKeys.size > 0,
      });

      if (willCompleteAlbum && selectedKeys.size > 0) {
        setSelectedKeys(new Set());
      }
    } catch (err) {
      setProgressError(
        err instanceof Error ? err.message : 'Could not save listening progress.',
      );
    } finally {
      setSavingProgress(false);
    }
  };

  const year = getReleaseYear(releaseDate);
  const statusLabel = formatAlbumStatusLabel(progress.status);
  const completedListens = progress.completedListenCount;
  const sessionEntries = progress.sessions;

  const progressBarWidth =
    progress.status === 'completed' && progress.totalTracks
      ? 100
      : progress.percentComplete ?? 0;

  return (
    <div key={rgId} className="detail-enter space-y-12">
      <div className="border-b border-[#F0EDE6]/[0.1] pb-4">
        <button
          type="button"
          onClick={onBack}
          className="type-condensed inline-flex min-h-[40px] items-center gap-2 text-sm font-semibold text-[#9B9991] transition-colors hover:text-[#F0EDE6]"
        >
          <ArrowLeft className="h-4 w-4" />
          <span>Back to Album Diary</span>
        </button>
      </div>

      {/* Monograph Split */}
      <section className="grid grid-cols-1 gap-10 lg:grid-cols-12 lg:items-start lg:gap-12">
        {/* Framed Vinyl Plinth */}
        <div className="mx-auto w-full max-w-[440px] border border-[#F0EDE6]/[0.14] bg-[#121210] p-5 sm:p-6 lg:col-span-5 lg:mx-0 lg:max-w-none">
          <div className="pr-[29%]">
            <VinylAlbum
              title={album.title}
              artistName={album.artistName}
              artworkUrl={album.artworkUrl}
              releaseGroupId={rgId}
              releaseId={releaseId}
              releaseDate={releaseDate}
              size="xl"
              variant="detail"
              spinning={isSpinning}
              priority
              onArtworkInfo={setArtworkInfo}
              sleeveClassName="border-0"
            />
          </div>
          <div className="mt-5 flex flex-wrap items-center justify-between gap-2 border-t border-[#F0EDE6]/[0.1] pt-3 font-mono text-[10px] text-[#6C6B64] tabular-nums">
            <span>
              {album.primaryType || 'Album'} · {year || 'Archive Edition'}
            </span>
            <div className="flex items-center gap-3.5">
              <button
                type="button"
                onClick={() => setArtworkModalOpen(true)}
                className="inline-flex items-center gap-1.5 text-[#9B9991] transition-colors hover:text-[#C9F23D]"
              >
                <ImagePlus className="h-3 w-3" />
                <span>{hasCustomArtwork ? 'Edit cover' : 'Replace cover'}</span>
              </button>
              <button
                type="button"
                onClick={() => setIsSpinning((prev) => !prev)}
                aria-label={isSpinning ? 'Pause vinyl rotation' : 'Resume vinyl rotation'}
                aria-pressed={isSpinning}
                className="inline-flex items-center gap-1.5 text-[#9B9991] transition-colors hover:text-[#C9F23D]"
              >
                {isSpinning ? (
                  <Pause className="h-3 w-3" />
                ) : (
                  <Play className="h-3 w-3" />
                )}
                <span>{isSpinning ? 'Spinning' : 'Paused'}</span>
              </button>
            </div>
          </div>
        </div>

        {/* Typographic Record Sheet */}
        <div className="flex flex-col justify-between lg:col-span-7">
          <div>
            <div className="flex flex-wrap items-center gap-x-3 gap-y-1 font-mono text-[11px]">
              <span className="text-[#9B9991]">
                {album.primaryType || 'Album'}
                {year ? ` · ${year}` : ''}
              </span>
              <span aria-hidden="true" className="text-[#6C6B64]">
                /
              </span>
              <span
                className={
                  progress.status === 'in_progress'
                    ? 'font-semibold text-[#C9F23D]'
                    : progress.status === 'completed'
                      ? 'text-[#F0EDE6]'
                      : 'text-[#6C6B64]'
                }
              >
                {statusLabel}
              </span>
            </div>

            <h1 className="mt-3 type-display text-[clamp(2.25rem,5vw,4.25rem)] font-extrabold leading-[0.96] text-[#F0EDE6]">
              {album.title}
            </h1>
            <p className="mt-3 font-display text-xl font-semibold text-[#9B9991] sm:text-2xl">
              {album.artistName}
            </p>

            {/* Progress Bar Readout */}
            {(progress.status === 'in_progress' || progress.status === 'completed') && (
              <div className="mt-6 max-w-lg border border-[#F0EDE6]/[0.12] bg-[#121210] p-4">
                <div className="flex items-baseline justify-between gap-3 font-mono text-xs tabular-nums">
                  <span
                    className={
                      progress.status === 'in_progress'
                        ? 'font-semibold text-[#C9F23D]'
                        : 'text-[#F0EDE6]'
                    }
                  >
                    {progress.totalTracks !== null
                      ? `${progress.completedCount}/${progress.totalTracks} tracks`
                      : `${progress.completedCount} tracks logged`}
                  </span>
                  <span className="text-[#9B9991]">
                    {progress.status === 'in_progress'
                      ? progress.remainingCount !== null
                        ? `${progress.remainingCount} remaining`
                        : 'In progress'
                      : 'All tracks complete'}
                  </span>
                </div>
                <div className="mt-2.5 h-[4px] w-full bg-[#F0EDE6]/[0.1]">
                  <div
                    className="h-full bg-[#C9F23D] transition-all duration-300"
                    style={{
                      width: `${progress.status === 'in_progress' ? Math.max(4, progressBarWidth) : progressBarWidth}%`,
                    }}
                  />
                </div>
                {progress.status === 'in_progress' && progress.nextTrack && (
                  <p className="mt-2 font-mono text-[11px] text-[#9B9991]">
                    Up next:{' '}
                    <span className="text-[#F0EDE6]">
                      {progress.nextTrack.title
                        ? `${progress.nextTrack.trackNumber}. ${progress.nextTrack.title}`
                        : `Track ${progress.nextTrack.trackNumber}`}
                    </span>
                  </p>
                )}
              </div>
            )}

            {/* Primary Actions */}
            <div className="mt-8 flex flex-wrap items-center gap-3">
              {progress.status === 'in_progress' ? (
                <>
                  <button
                    type="button"
                    onClick={handleResumeListening}
                    className="type-condensed inline-flex min-h-[48px] items-center justify-center gap-2 bg-[#C9F23D] px-7 text-sm font-bold text-[#0B0B0A] transition-colors hover:bg-[#D8FA5E] active:translate-y-[1px]"
                  >
                    <Play className="h-4 w-4" strokeWidth={2.5} />
                    <span>Resume Listening</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => onLogAgain(toAlbumInputPayload())}
                    className="type-condensed inline-flex min-h-[48px] items-center justify-center gap-2 border border-[#F0EDE6]/[0.22] px-5 text-sm font-semibold text-[#F0EDE6] transition-colors hover:border-[#C9F23D] hover:text-[#C9F23D]"
                  >
                    <Plus className="h-4 w-4" />
                    <span>Log full album</span>
                  </button>
                </>
              ) : (
                <>
                  <button
                    type="button"
                    onClick={() => onLogAgain(toAlbumInputPayload())}
                    className="type-condensed inline-flex min-h-[48px] items-center justify-center gap-2 bg-[#C9F23D] px-7 text-sm font-bold text-[#0B0B0A] transition-colors hover:bg-[#D8FA5E] active:translate-y-[1px]"
                  >
                    <Plus className="h-4 w-4" strokeWidth={2.5} />
                    <span>Log again</span>
                  </button>
                  <button
                    type="button"
                    onClick={() =>
                      tracklistSectionRef.current?.scrollIntoView({
                        behavior: 'smooth',
                        block: 'start',
                      })
                    }
                    className="type-condensed inline-flex min-h-[48px] items-center justify-center gap-2 border border-[#F0EDE6]/[0.22] px-5 text-sm font-semibold text-[#F0EDE6] transition-colors hover:border-[#C9F23D] hover:text-[#C9F23D]"
                  >
                    <span>Log track by track</span>
                  </button>
                </>
              )}
            </div>
          </div>

          {/* Ruled Accession Metadata Definition List */}
          <dl className="mt-10 divide-y divide-[#F0EDE6]/[0.1] border-y border-[#F0EDE6]/[0.14]">
            <div className="flex items-baseline justify-between gap-4 py-4">
              <dt className="type-condensed text-xs font-semibold text-[#9B9991]">
                Completed listens
              </dt>
              <dd className="type-display text-3xl font-extrabold text-[#C9F23D] tabular-nums">
                {completedListens}
              </dd>
            </div>
            <div className="flex items-baseline justify-between gap-4 py-3.5">
              <dt className="type-condensed text-xs font-semibold text-[#9B9991]">Status</dt>
              <dd
                className={`font-mono text-xs ${
                  progress.status === 'in_progress'
                    ? 'font-semibold text-[#C9F23D]'
                    : 'text-[#F0EDE6]'
                }`}
              >
                {statusLabel}
              </dd>
            </div>
            <div className="flex items-baseline justify-between gap-4 py-3.5">
              <dt className="type-condensed text-xs font-semibold text-[#9B9991]">Release date</dt>
              <dd className="font-mono text-xs text-[#F0EDE6] tabular-nums">
                {releaseDate || '—'}
              </dd>
            </div>
            <div className="flex items-baseline justify-between gap-4 py-3.5">
              <dt className="type-condensed text-xs font-semibold text-[#9B9991]">Track count</dt>
              <dd className="font-mono text-xs text-[#F0EDE6] tabular-nums">
                {loadingDetails ? (
                  <Loader2 className="h-3.5 w-3.5 animate-spin text-[#6C6B64]" />
                ) : effectiveTotalTracks !== null ? (
                  effectiveTotalTracks
                ) : (
                  '—'
                )}
              </dd>
            </div>
            <div className="flex items-baseline justify-between gap-4 py-3.5">
              <dt className="type-condensed text-xs font-semibold text-[#9B9991]">First logged</dt>
              <dd className="font-mono text-xs text-[#F0EDE6] tabular-nums">
                {summary?.firstLoggedDate
                  ? formatDisplayDate(summary.firstLoggedDate, { includeYear: true })
                  : '—'}
              </dd>
            </div>
            <div className="flex items-baseline justify-between gap-4 py-3.5">
              <dt className="type-condensed text-xs font-semibold text-[#9B9991]">Last logged</dt>
              <dd className="font-mono text-xs text-[#F0EDE6] tabular-nums">
                {summary?.lastLoggedDate
                  ? formatDisplayDate(summary.lastLoggedDate, { includeYear: true })
                  : '—'}
              </dd>
            </div>
            <div className="flex items-baseline justify-between gap-4 py-3.5">
              <dt className="type-condensed text-xs font-semibold text-[#9B9991]">Cover art</dt>
              <dd className="font-mono text-xs text-[#9B9991] tabular-nums">
                {artworkInfo
                  ? formatResolutionLabel(
                      artworkInfo.width,
                      artworkInfo.height,
                      isCustomArtworkDataUrl(artworkInfo.src),
                    )
                  : hasCustomArtwork
                    ? 'Custom cover'
                    : '—'}
              </dd>
            </div>
            <div className="flex items-baseline justify-between gap-4 py-3.5">
              <dt className="type-condensed text-xs font-semibold text-[#9B9991]">Source</dt>
              <dd className="font-mono text-xs text-[#9B9991]">
                {albumSource.externalUrl ? (
                  <a
                    href={albumSource.externalUrl}
                    target="_blank"
                    rel="noopener noreferrer"
                    onClick={(e) => {
                      if (isNativePlatform() && albumSource.externalUrl) {
                        e.preventDefault();
                        void openExternalUrl(albumSource.externalUrl);
                      }
                    }}
                    className="inline-flex items-center gap-1 transition-colors hover:text-[#C9F23D]"
                  >
                    <span>{albumSource.label}</span>
                    <ArrowUpRight className="h-3 w-3" />
                  </a>
                ) : (
                  albumSource.label
                )}
              </dd>
            </div>
          </dl>
        </div>
      </section>

      {/* Interactive Tracklist & Partial Session Logger */}
      <section
        ref={tracklistSectionRef}
        id="tracklist-section"
        className="scroll-mt-6 space-y-5 border-t border-[#F0EDE6]/[0.14] pt-10"
      >
        <div className="flex flex-col gap-4 sm:flex-row sm:items-end sm:justify-between">
          <div>
            <p className="font-mono text-[11px] text-[#9B9991]">
              Track-by-track listening log
            </p>
            <h2 className="mt-1 type-display text-2xl font-bold text-[#F0EDE6] sm:text-3xl">
              Tracklist
            </h2>
          </div>

          {/* Session date selector for partial listening */}
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={() => setSessionDate((d) => addDaysToDateStr(d, -1))}
              aria-label="Previous session date"
              className="inline-flex h-[40px] w-[40px] items-center justify-center border border-[#F0EDE6]/[0.16] text-[#9B9991] transition-colors hover:border-[#F0EDE6]/45 hover:text-[#F0EDE6]"
            >
              <ChevronLeft className="h-4 w-4" />
            </button>
            <input
              type="date"
              value={sessionDate}
              onChange={(e) => {
                if (e.target.value) setSessionDate(e.target.value);
              }}
              aria-label="Listening session date"
              className="min-h-[40px] border border-[#F0EDE6]/[0.16] bg-[#121210] px-3 font-mono text-xs font-bold text-[#F0EDE6] tabular-nums focus:border-[#C9F23D] focus:outline-none"
            />
            <button
              type="button"
              onClick={() => setSessionDate((d) => addDaysToDateStr(d, 1))}
              aria-label="Next session date"
              className="inline-flex h-[40px] w-[40px] items-center justify-center border border-[#F0EDE6]/[0.16] text-[#9B9991] transition-colors hover:border-[#F0EDE6]/45 hover:text-[#F0EDE6]"
            >
              <ChevronRight className="h-4 w-4" />
            </button>
            {sessionDate !== todayStr && (
              <button
                type="button"
                onClick={() => setSessionDate(todayStr)}
                className="type-condensed min-h-[40px] border border-[#F0EDE6]/[0.16] px-3 text-xs font-bold text-[#F0EDE6] hover:border-[#C9F23D] hover:text-[#C9F23D]"
              >
                Today
              </button>
            )}
          </div>
        </div>

        {/* Helpful session context bar */}
        <div className="flex flex-wrap items-center justify-between gap-3 border-y border-[#F0EDE6]/[0.1] py-3 font-mono text-[11px] text-[#9B9991]">
          <div className="flex flex-wrap items-center gap-x-3 gap-y-1 tabular-nums">
            <span>
              Logging for <strong className="text-[#F0EDE6]">{toShortDate(sessionDate)}</strong>
            </span>
            {priorCompletedDateByKey.size > 0 && (
              <>
                <span aria-hidden="true" className="text-[#6C6B64]">
                  ·
                </span>
                <span className="text-[#C9F23D]">
                  {priorCompletedDateByKey.size} already completed on earlier dates
                </span>
              </>
            )}
            {existingLogOnDate && !existingLogOnDate.isPartial && (
              <>
                <span aria-hidden="true" className="text-[#6C6B64]">
                  ·
                </span>
                <span className="text-[#F0EDE6]">Full album already logged on this date</span>
              </>
            )}
          </div>

          {displayTracks.length > 0 && (
            <div className="flex items-center gap-3">
              <button
                type="button"
                onClick={handleSelectRemaining}
                className="text-[#9B9991] underline decoration-[#F0EDE6]/25 underline-offset-4 transition-colors hover:text-[#C9F23D]"
              >
                Select remaining
              </button>
              {selectedKeys.size > 0 && (
                <button
                  type="button"
                  onClick={handleClearSelection}
                  className="text-[#9B9991] underline decoration-[#F0EDE6]/25 underline-offset-4 transition-colors hover:text-[#F0EDE6]"
                >
                  Clear
                </button>
              )}
            </div>
          )}
        </div>

        {loadingTracklist && tracks.length === 0 ? (
          <div className="flex items-center gap-3 border border-[#F0EDE6]/[0.1] bg-[#121210] px-5 py-8 text-sm text-[#9B9991]">
            <Loader2 className="h-4 w-4 animate-spin text-[#C9F23D]" />
            <span>Loading tracklist…</span>
          </div>
        ) : null}

        {/* Graceful unavailable notice (with retry + optional manual track count) */}
        {!loadingTracklist && tracks.length === 0 && (
          <div className="space-y-4 border border-dashed border-[#F0EDE6]/[0.18] bg-[#121210]/70 p-5">
            <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
              <div className="space-y-1">
                <p className="font-display text-base font-bold text-[#F0EDE6]">
                  Track titles unavailable
                </p>
                <p className="text-xs leading-relaxed text-[#9B9991]">
                  {tracklistMessage ||
                    'Could not fetch track titles for this release. You can still log progress by track number or log the full album.'}
                </p>
              </div>
              {isOnline && (
                <button
                  type="button"
                  onClick={() => setTracklistRetryNonce((n) => n + 1)}
                  className="type-condensed inline-flex min-h-[40px] shrink-0 items-center justify-center gap-1.5 border border-[#F0EDE6]/[0.2] px-4 text-xs font-bold text-[#F0EDE6] transition-colors hover:border-[#C9F23D] hover:text-[#C9F23D]"
                >
                  <RotateCw className="h-3.5 w-3.5" />
                  <span>Retry</span>
                </button>
              )}
            </div>

            {!trackCount && (
              <div className="flex flex-wrap items-center gap-3 border-t border-[#F0EDE6]/[0.08] pt-4">
                <label
                  htmlFor="manual-track-count"
                  className="font-mono text-[11px] text-[#9B9991]"
                >
                  Enter total tracks to log partially:
                </label>
                <input
                  id="manual-track-count"
                  type="number"
                  min={1}
                  max={200}
                  value={manualTotalDraft}
                  onChange={(e) => setManualTotalDraft(e.target.value)}
                  placeholder="e.g. 12"
                  className="min-h-[38px] w-24 border border-[#F0EDE6]/[0.2] bg-[#0B0B0A] px-3 font-mono text-xs text-[#F0EDE6] tabular-nums focus:border-[#C9F23D] focus:outline-none"
                />
              </div>
            )}

            {tracklistUnavailable && displayTracks.length === 0 && (
              <div className="pt-1">
                <button
                  type="button"
                  onClick={() => onLogAgain(toAlbumInputPayload())}
                  className="type-condensed inline-flex min-h-[42px] items-center justify-center gap-2 bg-[#C9F23D] px-5 text-xs font-bold text-[#0B0B0A] hover:bg-[#D8FA5E]"
                >
                  <Plus className="h-3.5 w-3.5" strokeWidth={2.5} />
                  <span>Mark full album completed</span>
                </button>
              </div>
            )}
          </div>
        )}

        {/* Track rows grouped by disc */}
        {displayTracks.length > 0 && (
          <div className="space-y-6">
            {discs.map(({ discNumber, tracks: discTracks }) => (
              <div key={discNumber} className="space-y-1">
                {discs.length > 1 && (
                  <h3 className="border-b border-[#F0EDE6]/[0.12] pb-2 font-mono text-[11px] uppercase tracking-wider text-[#9B9991]">
                    Disc {discNumber}
                  </h3>
                )}
                <ol className="divide-y divide-[#F0EDE6]/[0.08] border-b border-[#F0EDE6]/[0.12]">
                  {discTracks.map((track) => {
                    const completedEarlierDate = priorCompletedDateByKey.get(track.trackKey);
                    const isCheckedThisDate = selectedKeys.has(track.trackKey);
                    const isLocked = Boolean(completedEarlierDate);
                    const isHighlighted = highlightedTrackKey === track.trackKey;
                    const durationLabel = formatTrackDuration(track.durationMs);

                    return (
                      <li
                        key={track.trackKey}
                        className={`flex items-center gap-2 transition-colors ${
                          isHighlighted
                            ? 'bg-[#C9F23D]/[0.14]'
                            : isCheckedThisDate
                              ? 'bg-[#C9F23D]/[0.06]'
                              : ''
                        }`}
                      >
                        <button
                          id={`track-row-${track.trackKey}`}
                          type="button"
                          onClick={() => handleToggleTrack(track.trackKey)}
                          disabled={isLocked}
                          aria-pressed={isLocked || isCheckedThisDate}
                          className={`group flex min-h-[52px] min-w-0 flex-1 items-center gap-3.5 px-2 py-2.5 text-left transition-colors ${
                            isLocked
                              ? 'cursor-default opacity-70'
                              : 'hover:bg-[#121210]'
                          }`}
                        >
                          <span
                            className={`flex h-5 w-5 shrink-0 items-center justify-center border transition-colors ${
                              isCheckedThisDate
                                ? 'border-[#C9F23D] bg-[#C9F23D] text-[#0B0B0A]'
                                : isLocked
                                  ? 'border-[#C9F23D]/45 bg-[#C9F23D]/15 text-[#C9F23D]'
                                  : 'border-[#F0EDE6]/[0.25] bg-transparent group-hover:border-[#C9F23D]/70'
                            }`}
                            aria-hidden="true"
                          >
                            {(isCheckedThisDate || isLocked) && (
                              <Check className="h-3.5 w-3.5" strokeWidth={3} />
                            )}
                          </span>

                          <span className="w-7 shrink-0 font-mono text-xs text-[#6C6B64] tabular-nums">
                            {String(track.trackNumber).padStart(2, '0')}
                          </span>

                          <span
                            className={`min-w-0 flex-1 truncate font-display text-sm font-semibold sm:text-[15px] ${
                              isCheckedThisDate
                                ? 'text-[#C9F23D]'
                                : isLocked
                                  ? 'text-[#9B9991]'
                                  : 'text-[#F0EDE6]'
                            }`}
                          >
                            {track.title}
                          </span>

                          <span className="shrink-0 font-mono text-[10px] tabular-nums text-[#9B9991]">
                            {completedEarlierDate ? (
                              <span className="text-[#C9F23D]/80">
                                {toShortDate(completedEarlierDate)}
                              </span>
                            ) : isCheckedThisDate ? (
                              <span className="text-[#C9F23D]">
                                {toShortDate(sessionDate)}
                              </span>
                            ) : (
                              durationLabel
                            )}
                          </span>
                        </button>

                        {!isLocked && !isCheckedThisDate && (
                          <button
                            type="button"
                            onClick={() => handleMarkUpTo(track)}
                            title={`Mark uncompleted tracks up to Track ${track.trackNumber}`}
                            className="mr-2 hidden shrink-0 font-mono text-[10px] text-[#6C6B64] underline decoration-[#F0EDE6]/15 underline-offset-4 transition-colors hover:text-[#C9F23D] sm:inline-flex"
                          >
                            Up to {track.trackNumber}
                          </button>
                        )}
                      </li>
                    );
                  })}
                </ol>
              </div>
            ))}

            {progressError && (
              <div
                className="border border-red-500/40 bg-red-950/30 px-4 py-3 text-xs text-red-200"
                role="alert"
              >
                {progressError}
              </div>
            )}

            {/* Save Progress Footer */}
            <div className="flex flex-col gap-4 border border-[#F0EDE6]/[0.14] bg-[#121210] p-4 sm:flex-row sm:items-center sm:justify-between">
              <div className="space-y-0.5 font-mono text-xs tabular-nums">
                <p className="text-[#F0EDE6]">
                  {selectedKeys.size} {selectedKeys.size === 1 ? 'track' : 'tracks'} selected for{' '}
                  {toShortDate(sessionDate)}
                </p>
                <p className="text-[11px] text-[#9B9991]">
                  {willCompleteAlbum && selectedKeys.size > 0 ? (
                    <span className="text-[#C9F23D]">
                      All {projectedTotal} tracks complete — saving marks this album Completed.
                    </span>
                  ) : projectedTotal !== null ? (
                    <>
                      {projectedCount}/{projectedTotal} total ·{' '}
                      {Math.max(0, projectedTotal - projectedCount)} remaining
                    </>
                  ) : (
                    `${projectedCount} total logged`
                  )}
                </p>
              </div>

              <button
                type="button"
                onClick={() => void handleSaveTrackProgress()}
                disabled={savingProgress || (!hasChangesForDate && selectedKeys.size === 0)}
                className="type-condensed inline-flex min-h-[46px] shrink-0 items-center justify-center gap-2 bg-[#C9F23D] px-6 text-sm font-bold text-[#0B0B0A] transition-colors hover:bg-[#D8FA5E] disabled:opacity-50"
              >
                {savingProgress && <Loader2 className="h-4 w-4 animate-spin" />}
                <span>
                  {savingProgress
                    ? 'Saving…'
                    : selectedKeys.size === 0 && existingLogOnDate?.isPartial
                      ? `Clear ${toShortDate(sessionDate)}`
                      : willCompleteAlbum && selectedKeys.size > 0
                        ? 'Save & complete album'
                        : `Save progress (${selectedKeys.size})`}
                </span>
              </button>
            </div>
          </div>
        )}
      </section>

      {/* Listening History Ledger */}
      <section className="space-y-4">
        <div className="flex items-end justify-between border-b border-[#F0EDE6]/[0.12] pb-3.5">
          <h2 className="type-display text-2xl font-bold text-[#F0EDE6]">Listening history</h2>
          <span className="font-mono text-xs text-[#9B9991] tabular-nums">
            {sessionEntries.length} {sessionEntries.length === 1 ? 'session' : 'sessions'}
          </span>
        </div>

        {sessionEntries.length === 0 ? (
          <p className="py-6 text-sm text-[#9B9991]">
            This record has no recorded gym sessions yet.
          </p>
        ) : (
          <ol className="divide-y divide-[#F0EDE6]/[0.08] border-b border-[#F0EDE6]/[0.12]">
            {sessionEntries.map((entry, idx) => (
              <li
                key={`${entry.sessionDate}-${entry.isPartial ? 'p' : 'f'}-${idx}`}
                className="flex flex-wrap items-center justify-between gap-4 py-3.5"
              >
                <button
                  type="button"
                  onClick={() => onOpenCalendarDate(entry.sessionDate)}
                  className="group flex min-w-0 flex-1 items-center gap-5 text-left"
                >
                  <span className="w-6 shrink-0 font-mono text-xs text-[#6C6B64] tabular-nums">
                    {String(idx + 1).padStart(2, '0')}
                  </span>
                  <div className="min-w-0">
                    <p className="font-display text-base font-semibold text-[#F0EDE6] transition-colors group-hover:text-[#C9F23D]">
                      {formatDisplayDate(entry.sessionDate, { weekday: true })}
                    </p>
                    <p className="mt-0.5 font-mono text-[11px] tabular-nums text-[#9B9991]">
                      <span>{entry.trackRangeLabel}</span>
                      {entry.isPartial ? (
                        <span className={entry.completedRunOnDate ? 'text-[#C9F23D]' : ''}>
                          {' '}
                          · {entry.completedRunOnDate ? 'Completed album' : 'Partial session'}
                        </span>
                      ) : (
                        <span> · Full album</span>
                      )}
                    </p>
                  </div>
                </button>

                <div className="flex shrink-0 items-center gap-3 font-mono text-xs text-[#9B9991] tabular-nums">
                  {entry.isPartial && (
                    <button
                      type="button"
                      onClick={() => {
                        setSessionDate(entry.sessionDate);
                        tracklistSectionRef.current?.scrollIntoView({
                          behavior: 'smooth',
                          block: 'start',
                        });
                      }}
                      className="text-[11px] text-[#9B9991] underline decoration-[#F0EDE6]/25 underline-offset-4 transition-colors hover:text-[#C9F23D]"
                    >
                      Edit tracks
                    </button>
                  )}
                  <span>{entry.sessionDate}</span>
                  <button
                    type="button"
                    onClick={() => onOpenCalendarDate(entry.sessionDate)}
                    aria-label={`Open calendar on ${entry.sessionDate}`}
                    className="text-[#6C6B64] transition-colors hover:text-[#C9F23D]"
                  >
                    <ArrowUpRight className="h-4 w-4" />
                  </button>
                </div>
              </li>
            ))}
          </ol>
        )}
      </section>

      <ReplaceArtworkModal
        open={artworkModalOpen}
        albumTitle={album.title}
        artistName={album.artistName}
        hasCustomArtwork={hasCustomArtwork}
        onClose={() => setArtworkModalOpen(false)}
        onSaveCustomArtwork={(dataUrl) => onSaveAlbumArtwork(rgId, dataUrl)}
        onResetToArchive={() => onResetAlbumArtwork(rgId)}
      />
    </div>
  );
};
