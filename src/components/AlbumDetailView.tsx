import React, { useEffect, useState } from 'react';
import { ArrowLeft, ArrowUpRight, ImagePlus, Loader2, Pause, Play, Plus } from 'lucide-react';
import type { AlbumInput, AlbumRecord, DiaryAlbumSummary } from '../types.ts';
import { fetchReleaseGroupDetailsApi } from '../lib/api.ts';
import {
  formatResolutionLabel,
  isCustomArtworkDataUrl,
  isMusicBrainzUuid,
  parseAlbumSource,
} from '../lib/artwork.ts';
import { formatDisplayDate, getReleaseYear } from '../lib/date.ts';
import { isNativePlatform, openExternalUrl } from '../lib/native.ts';
import type { ArtworkLoadInfo } from './AlbumArtwork.tsx';
import { VinylAlbum } from './VinylAlbum.tsx';
import { ReplaceArtworkModal } from './ReplaceArtworkModal.tsx';

interface AlbumDetailViewProps {
  album: AlbumRecord;
  summary: DiaryAlbumSummary | null;
  isOnline: boolean;
  onBack: () => void;
  onLogAgain: (album: AlbumInput) => void;
  onOpenCalendarDate: (dateStr: string) => void;
  onAlbumEnriched: (updated: Partial<AlbumRecord> & { musicbrainzReleaseGroupId: string }) => void;
  onSaveAlbumArtwork: (rgId: string, dataUrl: string) => Promise<void>;
  onResetAlbumArtwork: (rgId: string) => Promise<void>;
}

export const AlbumDetailView: React.FC<AlbumDetailViewProps> = ({
  album,
  summary,
  isOnline,
  onBack,
  onLogAgain,
  onOpenCalendarDate,
  onAlbumEnriched,
  onSaveAlbumArtwork,
  onResetAlbumArtwork,
}) => {
  const [loadingDetails, setLoadingDetails] = useState(false);
  const [trackCount, setTrackCount] = useState<number | null>(album.trackCount);
  const [releaseId, setReleaseId] = useState<string | null>(album.musicbrainzReleaseId);
  const [releaseDate, setReleaseDate] = useState<string | null>(album.releaseDate);
  const [isSpinning, setIsSpinning] = useState(true);
  const [artworkModalOpen, setArtworkModalOpen] = useState(false);
  const [artworkInfo, setArtworkInfo] = useState<ArtworkLoadInfo | null>(null);

  const hasCustomArtwork = isCustomArtworkDataUrl(album.artworkUrl);
  const albumSource = parseAlbumSource(album.musicbrainzReleaseGroupId);
  const isMbAlbum = isMusicBrainzUuid(album.musicbrainzReleaseGroupId);

  useEffect(() => {
    setTrackCount(album.trackCount);
    setReleaseId(album.musicbrainzReleaseId);
    setReleaseDate(album.releaseDate);
  }, [album]);

  // Lazily enrich track count / preferred release ID / best artwork from MusicBrainz if missing
  useEffect(() => {
    if (!isOnline || !isMbAlbum || album.trackCount !== null) return;
    let cancelled = false;
    setLoadingDetails(true);
    fetchReleaseGroupDetailsApi(album.musicbrainzReleaseGroupId)
      .then((details) => {
        if (cancelled) return;
        setTrackCount(details.trackCount);
        setReleaseId(details.musicbrainzReleaseId);
        if (details.releaseDate) setReleaseDate(details.releaseDate);
        onAlbumEnriched({
          musicbrainzReleaseGroupId: album.musicbrainzReleaseGroupId,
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
    album.musicbrainzReleaseGroupId,
    album.trackCount,
    album.releaseDate,
    album.artworkUrl,
    hasCustomArtwork,
    isMbAlbum,
    isOnline,
    onAlbumEnriched,
  ]);

  const dates = summary?.dates ?? [];
  const logCount = summary?.logCount ?? dates.length;
  const year = getReleaseYear(releaseDate);

  return (
    <div key={album.musicbrainzReleaseGroupId} className="detail-enter space-y-12">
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
              releaseGroupId={album.musicbrainzReleaseGroupId}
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
            <p className="font-mono text-[11px] text-[#9B9991]">
              {album.primaryType || 'Album'}
              {year ? ` · ${year}` : ''}
            </p>
            <h1 className="mt-3 type-display text-[clamp(2.25rem,5vw,4.25rem)] font-extrabold leading-[0.96] text-[#F0EDE6]">
              {album.title}
            </h1>
            <p className="mt-3 font-display text-xl font-semibold text-[#9B9991] sm:text-2xl">
              {album.artistName}
            </p>

            {/* Primary Action */}
            <div className="mt-8">
              <button
                type="button"
                onClick={() =>
                  onLogAgain({
                    musicbrainzReleaseGroupId: album.musicbrainzReleaseGroupId,
                    musicbrainzReleaseId: releaseId,
                    title: album.title,
                    artistName: album.artistName,
                    releaseDate,
                    artworkUrl: album.artworkUrl,
                    trackCount,
                    primaryType: album.primaryType,
                  })
                }
                className="type-condensed inline-flex min-h-[48px] items-center justify-center gap-2 bg-[#C9F23D] px-7 text-sm font-bold text-[#0B0B0A] transition-colors hover:bg-[#D8FA5E] active:translate-y-[1px]"
              >
                <Plus className="h-4 w-4" strokeWidth={2.5} />
                <span>Log again</span>
              </button>
            </div>
          </div>

          {/* Ruled Accession Metadata Definition List */}
          <dl className="mt-10 divide-y divide-[#F0EDE6]/[0.1] border-y border-[#F0EDE6]/[0.14]">
            <div className="flex items-baseline justify-between gap-4 py-4">
              <dt className="type-condensed text-xs font-semibold text-[#9B9991]">
                Times logged at gym
              </dt>
              <dd className="type-display text-3xl font-extrabold text-[#C9F23D] tabular-nums">
                {logCount}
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
                ) : trackCount !== null ? (
                  trackCount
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

      {/* Listening History Ledger */}
      <section className="space-y-4">
        <div className="flex items-end justify-between border-b border-[#F0EDE6]/[0.12] pb-3.5">
          <h2 className="type-display text-2xl font-bold text-[#F0EDE6]">Listening history</h2>
          <span className="font-mono text-xs text-[#9B9991] tabular-nums">
            {dates.length} {dates.length === 1 ? 'session' : 'sessions'}
          </span>
        </div>

        {dates.length === 0 ? (
          <p className="py-6 text-sm text-[#9B9991]">
            This record has no recorded gym sessions yet.
          </p>
        ) : (
          <ol className="divide-y divide-[#F0EDE6]/[0.08] border-b border-[#F0EDE6]/[0.12]">
            {dates.map((dateStr, idx) => (
              <li key={`${dateStr}-${idx}`}>
                <button
                  type="button"
                  onClick={() => onOpenCalendarDate(dateStr)}
                  className="group flex min-h-[58px] w-full items-center justify-between gap-4 py-3 text-left transition-colors hover:bg-[#121210] px-2 -mx-2"
                >
                  <div className="flex items-center gap-5">
                    <span className="w-6 font-mono text-xs text-[#6C6B64] tabular-nums">
                      {String(idx + 1).padStart(2, '0')}
                    </span>
                    <span className="font-display text-base font-semibold text-[#F0EDE6] transition-colors group-hover:text-[#C9F23D]">
                      {formatDisplayDate(dateStr, { weekday: true })}
                    </span>
                  </div>
                  <div className="flex items-center gap-3 font-mono text-xs text-[#9B9991] tabular-nums">
                    <span>{dateStr}</span>
                    <ArrowUpRight className="h-4 w-4 text-[#6C6B64] transition-transform duration-200 group-hover:translate-x-0.5 group-hover:-translate-y-0.5 group-hover:text-[#C9F23D]" />
                  </div>
                </button>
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
        onSaveCustomArtwork={(dataUrl) =>
          onSaveAlbumArtwork(album.musicbrainzReleaseGroupId, dataUrl)
        }
        onResetToArchive={() => onResetAlbumArtwork(album.musicbrainzReleaseGroupId)}
      />
    </div>
  );
};
