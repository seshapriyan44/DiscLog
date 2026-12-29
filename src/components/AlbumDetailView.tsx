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
import { triggerHaptic } from '../lib/haptics.ts';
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
import {
  AmbientSleeveBackdrop,
  CatalogMeta,
  EditorialSectionHeader,
  SessionDateStamp,
  VinylProgressRing,
} from './ui/VinylPrimitives.tsx';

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

  const [tracks, setTracks] = useState<AlbumTrack[]>([]);
  const [loadingTracklist, setLoadingTracklist] = useState(false);
  const [tracklistUnavailable, setTracklistUnavailable] = useState(false);
  const [tracklistMessage, setTracklistMessage] = useState<string | null>(null);
  const [tracklistRetryNonce, setTracklistRetryNonce] = useState(0);
  const [manualTotalDraft, setManualTotalDraft] = useState<string>(
    album.trackCount ? String(album.trackCount) : '',
  );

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

  useEffect(() => {
    setSessionDate(todayStr);
    setProgressError(null);
    setHighlightedTrackKey(null);
  }, [rgId, todayStr]);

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
        // Leave metadata as-is if lookup fails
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

  const existingLogOnDate = useMemo(() => {
    const session = sessions.find((s) => s.sessionDate === sessionDate);
    if (!session) return null;
    return session.logs.find((l) => l.album.musicbrainzReleaseGroupId === rgId) ?? null;
  }, [sessions, sessionDate, rgId]);

  useEffect(() => {
    if (existingLogOnDate?.isPartial && Array.isArray(existingLogOnDate.trackCompletions)) {
      setSelectedKeys(new Set(existingLogOnDate.trackCompletions.map((t) => t.trackKey)));
    } else {
      setSelectedKeys(new Set());
    }
    setProgressError(null);
  }, [existingLogOnDate, sessionDate, rgId]);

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
    triggerHaptic('light');
    setProgressError(null);
    setSelectedKeys((prev) => {
      const next = new Set(prev);
      if (next.has(trackKey)) next.delete(trackKey);
      else next.add(trackKey);
      return next;
    });
  };

  const handleMarkUpTo = (targetTrack: AlbumTrack) => {
    triggerHaptic('light');
    setProgressError(null);
    setSelectedKeys((prev) => {
      const next = new Set(prev);
      for (const t of displayTracks) {
        if (priorCompletedDateByKey.has(t.trackKey)) continue;
        const isBeforeOrSame =
          t.discNumber < targetTrack.discNumber ||
          (t.discNumber === targetTrack.discNumber && t.trackNumber <= targetTrack.trackNumber);
        if (isBeforeOrSame) next.add(t.trackKey);
      }
      return next;
    });
  };

  const handleSelectRemaining = () => {
    triggerHaptic('light');
    setProgressError(null);
    const next = new Set<string>();
    for (const t of displayTracks) {
      if (!priorCompletedDateByKey.has(t.trackKey)) next.add(t.trackKey);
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

    triggerHaptic('medium');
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
    <div key={rgId} className="detail-enter space-y-10">
      {/* Back breadcrumb */}
      <div className="flex items-center justify-between gap-4">
        <button
          type="button"
          onClick={onBack}
          className="type-ui inline-flex min-h-[38px] items-center gap-2 text-xs font-medium text-[#A1A1AA] transition-colors hover:text-[#F5F5F2]"
        >
          <ArrowLeft className="h-4 w-4" />
          <span>Back to Collection</span>
        </button>
        <div className="flex items-center gap-3 font-mono text-[10px] text-[#71717A]">
          <button
            type="button"
            onClick={() => setArtworkModalOpen(true)}
            className="inline-flex items-center gap-1.5 text-[#A1A1AA] transition-colors hover:text-[#B7F000]"
          >
            <ImagePlus className="h-3.5 w-3.5" />
            <span>{hasCustomArtwork ? 'Edit cover' : 'Replace cover'}</span>
          </button>
          <span aria-hidden="true">·</span>
          <button
            type="button"
            onClick={() => setIsSpinning((prev) => !prev)}
            aria-label={isSpinning ? 'Pause vinyl rotation' : 'Resume vinyl rotation'}
            aria-pressed={isSpinning}
            className="inline-flex items-center gap-1.5 text-[#A1A1AA] transition-colors hover:text-[#B7F000]"
          >
            {isSpinning ? <Pause className="h-3.5 w-3.5 text-[#B7F000]" /> : <Play className="h-3.5 w-3.5" />}
            <span>{isSpinning ? '33 RPM' : 'Paused'}</span>
          </button>
        </div>
      </div>

      {/* Full-Width Ambient Gatefold Monograph Hero */}
      <section className="relative overflow-hidden rounded-[2px] border border-[#F5F5F2]/[0.12] bg-[#131313]">
        <AmbientSleeveBackdrop
          artworkUrl={album.artworkUrl}
          releaseGroupId={rgId}
          releaseId={releaseId}
        />

        <div className="relative z-10 grid grid-cols-1 gap-6 p-5 sm:p-6 lg:grid-cols-12 lg:items-center lg:gap-8 lg:p-7 xl:gap-10 xl:p-8 2xl:gap-12 2xl:p-10">
          {/* Oversized Vinyl Sleeve + Spinning Disc */}
          <div className="mx-auto w-full max-w-[360px] lg:col-span-5 lg:mx-0 lg:max-w-none">
            <div className="pr-[33%]">
              <VinylAlbum
                key={rgId}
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
              />
            </div>
          </div>

          {/* Monograph Title, Status Ring & Actions */}
          <div className="space-y-6 lg:col-span-7">
            <div>
              <div className="font-mono text-[11px] text-[#A1A1AA]">
                <CatalogMeta
                  items={[
                    `${album.primaryType || 'Album'}${year ? ` · ${year}` : ''}`,
                    effectiveTotalTracks ? `${effectiveTotalTracks} tracks` : null,
                    <span
                      key="status"
                      className={
                        progress.status === 'in_progress'
                          ? 'font-semibold text-[#B7F000]'
                          : progress.status === 'completed'
                            ? 'text-[#F5F5F2]'
                            : 'text-[#71717A]'
                      }
                    >
                      {statusLabel}
                    </span>,
                  ]}
                />
              </div>

              <h1 className="mt-3 type-display text-[clamp(2rem,4.2vw,4rem)] font-medium leading-[0.98] text-[#F5F5F2]">
                {album.title}
              </h1>
              <p className="mt-2.5 type-editorial-italic text-xl text-[#D4D4D8] sm:text-2xl">
                {album.artistName}
              </p>
            </div>

            {/* Progress Ring + Completed Listens Spotlight */}
            <div className="flex flex-wrap items-center gap-6 rounded-[2px] border border-[#F5F5F2]/[0.12] bg-[#090909]/70 p-4 backdrop-blur-xs">
              <VinylProgressRing
                percent={
                  progress.status === 'in_progress'
                    ? Math.max(4, progressBarWidth)
                    : progress.status === 'completed'
                      ? 100
                      : 0
                }
                size={68}
                strokeWidth={4}
                label={
                  progress.totalTracks !== null
                    ? `${progress.completedCount}/${progress.totalTracks}`
                    : `${progress.completedCount}`
                }
                tone={progress.status === 'completed' ? 'ivory' : 'brass'}
                ariaLabel={`${progress.completedCount} tracks logged`}
              />
              <div className="min-w-[160px] flex-1 space-y-1.5">
                <div className="flex items-baseline justify-between gap-3">
                  <p className="font-mono text-xs text-[#F5F5F2] tabular-nums">
                    {progress.status === 'in_progress'
                      ? progress.remainingCount !== null
                        ? `${progress.remainingCount} tracks remaining`
                        : 'Session in progress'
                      : progress.status === 'completed'
                        ? `Completed · ×${completedListens}`
                        : 'Ready to listen'}
                  </p>
                  {progress.percentComplete !== null && (
                    <span className="font-mono text-xs text-[#B7F000] tabular-nums">
                      {progressBarWidth}%
                    </span>
                  )}
                </div>
                <div className="h-[3px] w-full overflow-hidden rounded-full bg-[#F5F5F2]/[0.12]">
                  <div
                    className="h-full rounded-full bg-[#B7F000] transition-all duration-500"
                    style={{
                      width: `${
                        progress.status === 'in_progress'
                          ? Math.max(4, progressBarWidth)
                          : progressBarWidth
                      }%`,
                    }}
                  />
                </div>
                {progress.status === 'in_progress' && progress.nextTrack && (
                  <p className="truncate font-mono text-[11px] text-[#A1A1AA]">
                    Up next:{' '}
                    <span className="text-[#F5F5F2]">
                      {progress.nextTrack.trackNumber}.{' '}
                      {progress.nextTrack.title || 'Next track'}
                    </span>
                  </p>
                )}
              </div>
            </div>

            {/* Primary Actions */}
            <div className="flex flex-wrap items-center gap-3">
              {progress.status === 'in_progress' ? (
                <>
                  <button
                    type="button"
                    onClick={handleResumeListening}
                    className="type-ui press-tactile inline-flex min-h-[48px] items-center justify-center gap-2 rounded-[2px] bg-[#B7F000] px-7 text-sm font-semibold text-[#090909] transition-colors hover:bg-[#C8F533]"
                  >
                    <Play className="h-4 w-4 fill-current" />
                    <span>Resume Listening</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => onLogAgain(toAlbumInputPayload())}
                    className="type-ui inline-flex min-h-[48px] items-center justify-center gap-2 rounded-[2px] border border-[#F5F5F2]/[0.24] bg-[#090909]/50 px-5 text-sm font-medium text-[#F5F5F2] transition-colors hover:border-[#B7F000] hover:text-[#B7F000]"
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
                    className="type-ui press-tactile inline-flex min-h-[48px] items-center justify-center gap-2 rounded-[2px] bg-[#B7F000] px-7 text-sm font-semibold text-[#090909] transition-colors hover:bg-[#C8F533]"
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
                    className="type-ui inline-flex min-h-[48px] items-center justify-center gap-2 rounded-[2px] border border-[#F5F5F2]/[0.24] bg-[#090909]/50 px-5 text-sm font-medium text-[#F5F5F2] transition-colors hover:border-[#B7F000] hover:text-[#B7F000]"
                  >
                    <span>Log track by track</span>
                  </button>
                </>
              )}
            </div>
          </div>
        </div>
      </section>

      {/* Two-Column Liner Notes Booklet Split */}
      <div className="grid grid-cols-1 gap-8 lg:grid-cols-12 lg:items-start lg:gap-7 xl:gap-10">
        {/* Left 7 cols: Printed Booklet Interactive Tracklist */}
        <section
          ref={tracklistSectionRef}
          id="tracklist-section"
          className="scroll-mt-6 space-y-5 lg:col-span-7"
        >
          <div className="flex flex-col gap-4 border-b border-[#F5F5F2]/[0.12] pb-4 sm:flex-row sm:items-end sm:justify-between">
            <div>
              <p className="font-mono text-[10px] uppercase tracking-[0.14em] text-[#71717A]">
                Liner notes · Track log
              </p>
              <h2 className="mt-1 type-display text-3xl font-medium text-[#F5F5F2]">Tracklist</h2>
            </div>

            <div className="flex flex-wrap items-center gap-1.5">
              <button
                type="button"
                onClick={() => setSessionDate((d) => addDaysToDateStr(d, -1))}
                aria-label="Previous session date"
                className="inline-flex h-[38px] w-[38px] items-center justify-center rounded-[2px] border border-[#F5F5F2]/[0.14] text-[#A1A1AA] transition-colors hover:border-[#F5F5F2]/35 hover:text-[#F5F5F2]"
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
                className="min-h-[38px] rounded-[2px] border border-[#F5F5F2]/[0.14] bg-[#131313] px-2.5 font-mono text-xs font-bold text-[#F5F5F2] tabular-nums focus:border-[#B7F000] focus:outline-none"
              />
              <button
                type="button"
                onClick={() => setSessionDate((d) => addDaysToDateStr(d, 1))}
                aria-label="Next session date"
                className="inline-flex h-[38px] w-[38px] items-center justify-center rounded-[2px] border border-[#F5F5F2]/[0.14] text-[#A1A1AA] transition-colors hover:border-[#F5F5F2]/35 hover:text-[#F5F5F2]"
              >
                <ChevronRight className="h-4 w-4" />
              </button>
              {sessionDate !== todayStr && (
                <button
                  type="button"
                  onClick={() => setSessionDate(todayStr)}
                  className="type-ui min-h-[38px] rounded-[2px] border border-[#F5F5F2]/[0.14] px-3 text-xs font-medium text-[#F5F5F2] hover:border-[#B7F000] hover:text-[#B7F000]"
                >
                  Today
                </button>
              )}
            </div>
          </div>

          <div className="flex flex-wrap items-center justify-between gap-3 font-mono text-[11px] text-[#A1A1AA]">
            <div className="flex flex-wrap items-center gap-x-2.5 gap-y-1 tabular-nums">
              <span>
                Session: <strong className="text-[#F5F5F2]">{toShortDate(sessionDate)}</strong>
              </span>
              {priorCompletedDateByKey.size > 0 && (
                <span className="text-[#B7F000]">
                  · {priorCompletedDateByKey.size} saved earlier
                </span>
              )}
              {existingLogOnDate && !existingLogOnDate.isPartial && (
                <span className="text-[#F5F5F2]">· Full album logged</span>
              )}
            </div>

            {displayTracks.length > 0 && (
              <div className="flex items-center gap-3">
                <button
                  type="button"
                  onClick={handleSelectRemaining}
                  className="text-[#A1A1AA] underline decoration-[#F5F5F2]/25 underline-offset-4 transition-colors hover:text-[#B7F000]"
                >
                  Select remaining
                </button>
                {selectedKeys.size > 0 && (
                  <button
                    type="button"
                    onClick={handleClearSelection}
                    className="text-[#A1A1AA] underline decoration-[#F5F5F2]/25 underline-offset-4 transition-colors hover:text-[#F5F5F2]"
                  >
                    Clear
                  </button>
                )}
              </div>
            )}
          </div>

          {loadingTracklist && tracks.length === 0 ? (
            <div className="flex items-center gap-3 rounded-[2px] border border-[#F5F5F2]/[0.10] bg-[#131313] px-5 py-10 text-sm text-[#A1A1AA]">
              <Loader2 className="h-4 w-4 animate-spin text-[#B7F000]" />
              <span>Loading tracklist…</span>
            </div>
          ) : null}

          {!loadingTracklist && tracks.length === 0 && (
            <div className="space-y-4 rounded-[2px] border border-dashed border-[#F5F5F2]/[0.16] bg-[#131313]/70 p-5">
              <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
                <div className="space-y-1">
                  <p className="type-display text-base font-medium text-[#F5F5F2]">
                    Track titles unavailable
                  </p>
                  <p className="text-xs leading-relaxed text-[#A1A1AA]">
                    {tracklistMessage ||
                      'Could not fetch track titles for this release. You can still log progress by track number or log the full album.'}
                  </p>
                </div>
                {isOnline && (
                  <button
                    type="button"
                    onClick={() => setTracklistRetryNonce((n) => n + 1)}
                    className="type-ui inline-flex min-h-[40px] shrink-0 items-center justify-center gap-1.5 rounded-[2px] border border-[#F5F5F2]/[0.20] px-4 text-xs font-medium text-[#F5F5F2] transition-colors hover:border-[#B7F000] hover:text-[#B7F000]"
                  >
                    <RotateCw className="h-3.5 w-3.5" />
                    <span>Retry</span>
                  </button>
                )}
              </div>

              {!trackCount && (
                <div className="flex flex-wrap items-center gap-3 border-t border-[#F5F5F2]/[0.08] pt-4">
                  <label
                    htmlFor="manual-track-count"
                    className="font-mono text-[11px] text-[#A1A1AA]"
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
                    className="min-h-[38px] w-24 rounded-[2px] border border-[#F5F5F2]/[0.20] bg-[#090909] px-3 font-mono text-xs text-[#F5F5F2] tabular-nums focus:border-[#B7F000] focus:outline-none"
                  />
                </div>
              )}

              {tracklistUnavailable && displayTracks.length === 0 && (
                <div className="pt-1">
                  <button
                    type="button"
                    onClick={() => onLogAgain(toAlbumInputPayload())}
                    className="type-ui inline-flex min-h-[42px] items-center justify-center gap-2 rounded-[2px] bg-[#B7F000] px-5 text-xs font-semibold text-[#090909] hover:bg-[#C8F533]"
                  >
                    <Plus className="h-3.5 w-3.5" strokeWidth={2.4} />
                    <span>Mark full album completed</span>
                  </button>
                </div>
              )}
            </div>
          )}

          {displayTracks.length > 0 && (
            <div className="space-y-6">
              {discs.map(({ discNumber, tracks: discTracks }) => (
                <div key={discNumber} className="space-y-1">
                  {discs.length > 1 && (
                    <h3 className="border-b border-[#F5F5F2]/[0.10] pb-2 font-mono text-[11px] uppercase tracking-[0.14em] text-[#B7F000]">
                      Disc {discNumber}
                    </h3>
                  )}
                  <ol className="divide-y divide-[#F5F5F2]/[0.07] border-b border-[#F5F5F2]/[0.12]">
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
                              ? 'bg-[#B7F000]/[0.18]'
                              : isCheckedThisDate
                                ? 'bg-[#B7F000]/[0.09]'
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
                              isLocked ? 'cursor-default opacity-65' : 'hover:bg-[#131313]'
                            }`}
                          >
                            <span
                              className={`flex h-5 w-5 shrink-0 items-center justify-center rounded-[2px] border transition-colors ${
                                isCheckedThisDate
                                  ? 'check-pop border-[#B7F000] bg-[#B7F000] text-[#090909]'
                                  : isLocked
                                    ? 'border-[#B7F000]/45 bg-[#B7F000]/15 text-[#B7F000]'
                                    : 'border-[#F5F5F2]/[0.24] bg-transparent group-hover:border-[#B7F000]/75'
                              }`}
                              aria-hidden="true"
                            >
                              {(isCheckedThisDate || isLocked) && (
                                <Check className="h-3.5 w-3.5" strokeWidth={2.8} />
                              )}
                            </span>

                            <span className="w-6 shrink-0 font-mono text-xs text-[#71717A] tabular-nums">
                              {String(track.trackNumber).padStart(2, '0')}
                            </span>

                            <span
                              className={`min-w-0 flex-1 truncate text-[15px] font-medium ${
                                isCheckedThisDate
                                  ? 'text-[#B7F000]'
                                  : isLocked
                                    ? 'text-[#A1A1AA]'
                                    : 'text-[#F5F5F2]'
                              }`}
                            >
                              {track.title}
                            </span>

                            <span className="shrink-0 font-mono text-[10px] tabular-nums text-[#A1A1AA]">
                              {completedEarlierDate ? (
                                <span className="text-[#B7F000]/80">
                                  {toShortDate(completedEarlierDate)}
                                </span>
                              ) : isCheckedThisDate ? (
                                <span className="text-[#B7F000]">{toShortDate(sessionDate)}</span>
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
                              className="mr-2 hidden shrink-0 font-mono text-[10px] text-[#71717A] underline decoration-[#F5F5F2]/15 underline-offset-4 transition-colors hover:text-[#B7F000] sm:inline-flex"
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
                  className="rounded-[2px] border border-[#E07A6B]/40 bg-[#2B1917] px-4 py-3 text-xs text-[#F2CFC9]"
                  role="alert"
                >
                  {progressError}
                </div>
              )}

              {/* Save Action Bar (sticky only when user has selected/changed tracks) */}
              <div
                className={`${
                  selectedKeys.size > 0 || hasChangesForDate
                    ? 'sticky bottom-[calc(70px+env(safe-area-inset-bottom,0px))] z-20 border-[#B7F000]/40 bg-[#131313]/95 shadow-[0_12px_36px_rgba(0,0,0,0.65)] backdrop-blur-xs lg:bottom-5'
                    : 'border-[#F5F5F2]/[0.10] bg-[#131313]'
                } flex flex-col gap-3 rounded-[2px] border p-4 sm:flex-row sm:items-center sm:justify-between`}
              >
                <div className="space-y-0.5 font-mono text-xs tabular-nums">
                  <p className="text-[#F5F5F2]">
                    {selectedKeys.size} {selectedKeys.size === 1 ? 'track' : 'tracks'} for{' '}
                    {toShortDate(sessionDate)}
                  </p>
                  <p className="text-[11px] text-[#A1A1AA]">
                    {willCompleteAlbum && selectedKeys.size > 0 ? (
                      <span className="text-[#B7F000]">
                        Completes all {projectedTotal} tracks
                      </span>
                    ) : projectedTotal !== null ? (
                      <>
                        {projectedCount}/{projectedTotal} total ·{' '}
                        {Math.max(0, projectedTotal - projectedCount)} left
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
                  className="type-ui press-tactile inline-flex min-h-[44px] shrink-0 items-center justify-center gap-2 rounded-[2px] bg-[#B7F000] px-6 text-sm font-semibold text-[#090909] transition-colors hover:bg-[#C8F533] disabled:opacity-45"
                >
                  {savingProgress && <Loader2 className="h-4 w-4 animate-spin" />}
                  <span>
                    {savingProgress
                      ? 'Saving…'
                      : selectedKeys.size === 0 && existingLogOnDate?.isPartial
                        ? `Clear ${toShortDate(sessionDate)}`
                        : willCompleteAlbum && selectedKeys.size > 0
                          ? 'Save & complete'
                          : `Save progress (${selectedKeys.size})`}
                  </span>
                </button>
              </div>
            </div>
          )}
        </section>

        {/* Right 5 cols: Sticky Archive Ledger + Session History */}
        <aside className="space-y-6 lg:sticky lg:top-6 lg:col-span-5 xl:space-y-8 2xl:top-8">
          {/* Listening History */}
          <section className="rounded-[2px] border border-[#F5F5F2]/[0.12] bg-[#131313] p-5 sm:p-6">
            <EditorialSectionHeader
              kicker="Session log"
              title="Listening history"
              className="mb-4"
              aside={
                <span className="font-mono text-xs text-[#A1A1AA] tabular-nums">
                  {sessionEntries.length} {sessionEntries.length === 1 ? 'entry' : 'entries'}
                </span>
              }
            />

            {sessionEntries.length === 0 ? (
              <p className="py-4 text-sm text-[#A1A1AA]">
                No gym sessions logged for this record yet.
              </p>
            ) : (
              <ol className="divide-y divide-[#F5F5F2]/[0.08]">
                {sessionEntries.map((entry, idx) => (
                  <li
                    key={`${entry.sessionDate}-${entry.isPartial ? 'p' : 'f'}-${idx}`}
                    className="flex flex-wrap items-center justify-between gap-3 py-3.5"
                  >
                    <button
                      type="button"
                      onClick={() => onOpenCalendarDate(entry.sessionDate)}
                      className="group flex min-w-0 flex-1 items-center gap-3.5 text-left"
                    >
                      <SessionDateStamp
                        dateStr={entry.sessionDate}
                        tone={entry.isPartial && !entry.completedRunOnDate ? 'accent' : 'neutral'}
                      />
                      <div className="min-w-0">
                        <p className="type-display text-[15px] font-medium text-[#F5F5F2] transition-colors group-hover:text-[#B7F000]">
                          {formatDisplayDate(entry.sessionDate, { weekday: false })}
                        </p>
                        <p className="mt-0.5 font-mono text-[10px] tabular-nums text-[#A1A1AA]">
                          <span>{entry.trackRangeLabel}</span>
                          {entry.isPartial ? (
                            <span className={entry.completedRunOnDate ? 'text-[#B7F000]' : ''}>
                              {' '}
                              · {entry.completedRunOnDate ? 'Completed' : 'Partial'}
                            </span>
                          ) : (
                            <span> · Full album</span>
                          )}
                        </p>
                      </div>
                    </button>

                    <div className="flex shrink-0 items-center gap-2.5 font-mono text-[10px]">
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
                          className="text-[#A1A1AA] underline decoration-[#F5F5F2]/25 underline-offset-4 transition-colors hover:text-[#B7F000]"
                        >
                          Edit
                        </button>
                      )}
                      <button
                        type="button"
                        onClick={() => onOpenCalendarDate(entry.sessionDate)}
                        aria-label={`Open calendar on ${entry.sessionDate}`}
                        className="text-[#71717A] transition-colors hover:text-[#B7F000]"
                      >
                        <ArrowUpRight className="h-4 w-4" />
                      </button>
                    </div>
                  </li>
                ))}
              </ol>
            )}
          </section>

          {/* Archive Edition Details Ledger */}
          <section className="rounded-[2px] border border-[#F5F5F2]/[0.12] bg-[#131313] p-5 sm:p-6">
            <p className="mb-3 font-mono text-[10px] uppercase tracking-[0.14em] text-[#71717A]">
              Pressing details
            </p>
            <dl className="divide-y divide-[#F5F5F2]/[0.08] border-t border-[#F5F5F2]/[0.10]">
              <div className="flex items-baseline justify-between gap-4 py-3">
                <dt className="font-mono text-[10px] uppercase tracking-[0.09em] text-[#A1A1AA]">
                  Completed listens
                </dt>
                <dd className="type-display text-2xl font-medium text-[#B7F000] tabular-nums">
                  {completedListens}
                </dd>
              </div>
              <div className="flex items-baseline justify-between gap-4 py-3">
                <dt className="font-mono text-[10px] uppercase tracking-[0.09em] text-[#A1A1AA]">
                  First logged
                </dt>
                <dd className="font-mono text-xs text-[#F5F5F2] tabular-nums">
                  {summary?.firstLoggedDate
                    ? formatDisplayDate(summary.firstLoggedDate, { includeYear: true })
                    : ' - '}
                </dd>
              </div>
              <div className="flex items-baseline justify-between gap-4 py-3">
                <dt className="font-mono text-[10px] uppercase tracking-[0.09em] text-[#A1A1AA]">
                  Last logged
                </dt>
                <dd className="font-mono text-xs text-[#F5F5F2] tabular-nums">
                  {summary?.lastLoggedDate
                    ? formatDisplayDate(summary.lastLoggedDate, { includeYear: true })
                    : ' - '}
                </dd>
              </div>
              <div className="flex items-baseline justify-between gap-4 py-3">
                <dt className="font-mono text-[10px] uppercase tracking-[0.09em] text-[#A1A1AA]">
                  Release date
                </dt>
                <dd className="font-mono text-xs text-[#F5F5F2] tabular-nums">
                  {releaseDate || ' - '}
                </dd>
              </div>
              <div className="flex items-baseline justify-between gap-4 py-3">
                <dt className="font-mono text-[10px] uppercase tracking-[0.09em] text-[#A1A1AA]">
                  Track count
                </dt>
                <dd className="font-mono text-xs text-[#F5F5F2] tabular-nums">
                  {loadingDetails ? (
                    <Loader2 className="h-3.5 w-3.5 animate-spin text-[#71717A]" />
                  ) : effectiveTotalTracks !== null ? (
                    effectiveTotalTracks
                  ) : (
                    ' - '
                  )}
                </dd>
              </div>
              <div className="flex items-baseline justify-between gap-4 py-3">
                <dt className="font-mono text-[10px] uppercase tracking-[0.09em] text-[#A1A1AA]">
                  Cover art
                </dt>
                <dd className="font-mono text-xs text-[#A1A1AA] tabular-nums">
                  {artworkInfo
                    ? formatResolutionLabel(
                        artworkInfo.width,
                        artworkInfo.height,
                        isCustomArtworkDataUrl(artworkInfo.src),
                      )
                    : hasCustomArtwork
                      ? 'Custom cover'
                      : ' - '}
                </dd>
              </div>
              <div className="flex items-baseline justify-between gap-4 py-3">
                <dt className="font-mono text-[10px] uppercase tracking-[0.09em] text-[#A1A1AA]">
                  Source
                </dt>
                <dd className="font-mono text-xs text-[#A1A1AA]">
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
                      className="inline-flex items-center gap-1 transition-colors hover:text-[#B7F000]"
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
          </section>
        </aside>
      </div>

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
