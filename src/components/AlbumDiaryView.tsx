import React, { useMemo, useState } from 'react';
import { Plus, Search, X } from 'lucide-react';
import type { AlbumRecord, DiaryAlbumSummary } from '../types.ts';
import { getReleaseYear } from '../lib/date.ts';
import { VinylAlbum, VinylToggleButton } from './VinylAlbum.tsx';

type SortOption = 'recent' | 'alpha' | 'count';
type StatusFilter = 'all' | 'in_progress' | 'completed';

interface AlbumDiaryViewProps {
  diaryAlbums: DiaryAlbumSummary[];
  onOpenAlbum: (album: AlbumRecord) => void;
  onStartLog: () => void;
}

export const AlbumDiaryView: React.FC<AlbumDiaryViewProps> = ({
  diaryAlbums,
  onOpenAlbum,
  onStartLog,
}) => {
  const [search, setSearch] = useState('');
  const [artistFilter, setArtistFilter] = useState('all');
  const [statusFilter, setStatusFilter] = useState<StatusFilter>('all');
  const [sortBy, setSortBy] = useState<SortOption>('recent');
  const [revealedId, setRevealedId] = useState<string | null>(null);

  const toggleVinyl = (rgId: string) => {
    setRevealedId((prev) => (prev === rgId ? null : rgId));
  };

  const artistOptions = useMemo(() => {
    const names = Array.from(new Set(diaryAlbums.map((item) => item.album.artistName)));
    return names.sort((a, b) => a.localeCompare(b));
  }, [diaryAlbums]);

  const inProgressCount = useMemo(
    () => diaryAlbums.filter((item) => item.progress?.status === 'in_progress').length,
    [diaryAlbums],
  );

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    const rows = diaryAlbums.filter((item) => {
      if (artistFilter !== 'all' && item.album.artistName !== artistFilter) return false;
      if (statusFilter === 'in_progress' && item.progress?.status !== 'in_progress') return false;
      if (statusFilter === 'completed' && item.logCount <= 0) return false;
      if (!q) return true;
      return (
        item.album.title.toLowerCase().includes(q) ||
        item.album.artistName.toLowerCase().includes(q)
      );
    });

    const sorted = [...rows];
    if (sortBy === 'recent') {
      sorted.sort((a, b) => {
        if (a.lastLoggedDate !== b.lastLoggedDate) {
          return a.lastLoggedDate < b.lastLoggedDate ? 1 : -1;
        }
        return a.album.title.localeCompare(b.album.title);
      });
    } else if (sortBy === 'alpha') {
      sorted.sort((a, b) => a.album.title.localeCompare(b.album.title));
    } else {
      sorted.sort((a, b) => {
        if (b.logCount !== a.logCount) return b.logCount - a.logCount;
        return a.album.title.localeCompare(b.album.title);
      });
    }
    return sorted;
  }, [diaryAlbums, search, artistFilter, statusFilter, sortBy]);

  const totalLogs = useMemo(
    () => diaryAlbums.reduce((sum, item) => sum + item.logCount, 0),
    [diaryAlbums],
  );

  return (
    <div className="space-y-9">
      {/* Editorial Archive Masthead */}
      <header className="flex flex-col gap-5 border-b border-[#F0EDE6]/[0.14] pb-8 md:flex-row md:items-end md:justify-between">
        <div>
          <p className="font-mono text-[11px] text-[#9B9991] tabular-nums">
            {diaryAlbums.length} unique {diaryAlbums.length === 1 ? 'record' : 'records'}
            <span aria-hidden="true" className="mx-2 text-[#6C6B64]">
              /
            </span>
            {artistOptions.length} {artistOptions.length === 1 ? 'artist' : 'artists'}
            <span aria-hidden="true" className="mx-2 text-[#6C6B64]">
              /
            </span>
            {totalLogs} completed {totalLogs === 1 ? 'log' : 'logs'}
            {inProgressCount > 0 && (
              <>
                <span aria-hidden="true" className="mx-2 text-[#6C6B64]">
                  /
                </span>
                <span className="text-[#C9F23D]">{inProgressCount} in progress</span>
              </>
            )}
          </p>
          <h1 className="mt-3 type-display text-[clamp(2.5rem,6vw,4.75rem)] font-extrabold leading-[0.94] text-[#F0EDE6]">
            Album Diary
          </h1>
        </div>

        {diaryAlbums.length > 0 && (
          <button
            type="button"
            onClick={onStartLog}
            className="type-condensed inline-flex min-h-[46px] shrink-0 items-center justify-center gap-2 border border-[#F0EDE6]/25 px-5 text-sm font-bold text-[#F0EDE6] transition-colors hover:border-[#C9F23D] hover:bg-[#C9F23D] hover:text-[#0B0B0A] whitespace-nowrap"
          >
            <Plus className="h-4 w-4" strokeWidth={2.5} />
            <span>Log visit</span>
          </button>
        )}
      </header>

      {/* Hairline Filter & Sort Bar */}
      <div className="flex flex-col gap-4 border-b border-[#F0EDE6]/[0.1] pb-5 md:flex-row md:items-end md:justify-between">
        <div className="relative flex-1 md:max-w-md">
          <Search className="pointer-events-none absolute left-0 top-1/2 h-4 w-4 -translate-y-1/2 text-[#6C6B64]" />
          <input
            type="text"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Search album or artist…"
            aria-label="Search album or artist"
            className="min-h-[44px] w-full border-b border-[#F0EDE6]/[0.2] bg-transparent pl-7 pr-8 text-sm text-[#F0EDE6] placeholder:text-[#6C6B64] transition-colors focus:border-[#C9F23D] focus:outline-none"
          />
          {search && (
            <button
              type="button"
              onClick={() => setSearch('')}
              aria-label="Clear search"
              className="absolute right-0 top-1/2 inline-flex h-8 w-8 -translate-y-1/2 items-center justify-center text-[#6C6B64] transition-colors hover:text-[#F0EDE6]"
            >
              <X className="h-4 w-4" />
            </button>
          )}
        </div>

        <div className="flex flex-wrap items-center gap-4">
          <select
            value={artistFilter}
            onChange={(e) => setArtistFilter(e.target.value)}
            aria-label="Filter by artist"
            className="min-h-[44px] max-w-[220px] border-b border-[#F0EDE6]/[0.2] bg-[#0B0B0A] pr-6 text-sm text-[#F0EDE6] transition-colors hover:border-[#F0EDE6]/45 focus:border-[#C9F23D] focus:outline-none"
          >
            <option value="all">All artists</option>
            {artistOptions.map((artist) => (
              <option key={artist} value={artist}>
                {artist}
              </option>
            ))}
          </select>

          {inProgressCount > 0 && (
            <div
              className="flex items-center border border-[#F0EDE6]/[0.14]"
              role="group"
              aria-label="Filter by progress"
            >
              {(
                [
                  { id: 'all', label: 'All' },
                  { id: 'in_progress', label: 'In progress' },
                  { id: 'completed', label: 'Completed' },
                ] as const
              ).map((opt) => (
                <button
                  key={opt.id}
                  type="button"
                  onClick={() => setStatusFilter(opt.id)}
                  className={`type-condensed min-h-[40px] px-3 text-xs font-bold transition-colors whitespace-nowrap shrink-0 ${
                    statusFilter === opt.id
                      ? 'bg-[#C9F23D] text-[#0B0B0A]'
                      : 'bg-transparent text-[#9B9991] hover:text-[#F0EDE6]'
                  }`}
                >
                  {opt.label}
                </button>
              ))}
            </div>
          )}

          <div
            className="flex items-center border border-[#F0EDE6]/[0.14]"
            role="group"
            aria-label="Sort albums"
          >
            {(
              [
                { id: 'recent', label: 'Recent' },
                { id: 'alpha', label: 'A–Z' },
                { id: 'count', label: 'Most logged' },
              ] as const
            ).map((opt) => (
              <button
                key={opt.id}
                type="button"
                onClick={() => setSortBy(opt.id)}
                className={`type-condensed min-h-[40px] px-3.5 text-xs font-bold transition-colors whitespace-nowrap shrink-0 ${
                  sortBy === opt.id
                    ? 'bg-[#F0EDE6] text-[#0B0B0A]'
                    : 'bg-transparent text-[#9B9991] hover:text-[#F0EDE6]'
                }`}
              >
                {opt.label}
              </button>
            ))}
          </div>
        </div>
      </div>

      {/* Curated Vinyl Archive Grid */}
      {diaryAlbums.length === 0 ? (
        <div className="border border-dashed border-[#F0EDE6]/[0.16] bg-[#121210]/60 px-6 py-20 text-center">
          <p className="type-display text-2xl font-bold text-[#F0EDE6]">Your archive is empty</p>
          <p className="mx-auto mt-2 max-w-sm text-sm text-[#9B9991]">
            Log albums during a gym session and their square sleeves will populate this curated
            shelf.
          </p>
          <button
            type="button"
            onClick={onStartLog}
            className="type-condensed mt-7 inline-flex min-h-[48px] items-center justify-center gap-2 bg-[#C9F23D] px-6 text-sm font-bold text-[#0B0B0A] transition-colors hover:bg-[#D8FA5E]"
          >
            <Plus className="h-4 w-4" strokeWidth={2.5} />
            <span>Log a gym visit</span>
          </button>
        </div>
      ) : filtered.length === 0 ? (
        <div className="border border-[#F0EDE6]/[0.12] bg-[#121210] px-6 py-14 text-center">
          <p className="text-sm text-[#F0EDE6]">No records match your current search or filter.</p>
          <button
            type="button"
            onClick={() => {
              setSearch('');
              setArtistFilter('all');
            }}
            className="mt-3 font-mono text-xs text-[#C9F23D] underline underline-offset-4 hover:text-[#D8FA5E]"
          >
            Clear filters
          </button>
        </div>
      ) : (
        <div className="grid grid-cols-2 gap-x-5 gap-y-10 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-5 lg:gap-x-6 lg:gap-y-12">
          {filtered.map((item, idx) => {
            const year = getReleaseYear(item.album.releaseDate);
            const isRevealed = revealedId === item.album.musicbrainzReleaseGroupId;
            return (
              <article
                key={item.album.musicbrainzReleaseGroupId}
                className={`vinyl-card group flex flex-col ${
                  isRevealed ? 'vinyl-card--revealed' : ''
                }`}
              >
                <button
                  type="button"
                  onClick={() => onOpenAlbum(item.album)}
                  aria-label={`Open ${item.album.title} by ${item.album.artistName}`}
                  className="block w-full pr-[16%] text-left focus-visible:outline-offset-4"
                >
                  <VinylAlbum
                    title={item.album.title}
                    artistName={item.album.artistName}
                    artworkUrl={item.album.artworkUrl}
                    releaseGroupId={item.album.musicbrainzReleaseGroupId}
                    releaseId={item.album.musicbrainzReleaseId}
                    releaseDate={item.album.releaseDate}
                    size="lg"
                    revealed={isRevealed}
                  />
                </button>

                <div className="mt-3 flex items-center justify-between gap-1 border-t border-[#F0EDE6]/[0.1] pt-2">
                  <button
                    type="button"
                    onClick={() => onOpenAlbum(item.album)}
                    className="min-w-0 flex-1 text-left"
                  >
                    <div className="flex items-center justify-between gap-2 font-mono text-[10px] text-[#6C6B64] tabular-nums">
                      <span>{String(idx + 1).padStart(2, '0')}</span>
                      <span>
                        {year ? `${year} · ` : ''}
                        {item.progress?.status === 'in_progress' ? (
                          <span className="text-[#C9F23D]">
                            {item.progress.totalTracks
                              ? `${item.progress.completedCount}/${item.progress.totalTracks}`
                              : `${item.progress.completedCount} trk`}
                          </span>
                        ) : (
                          <span className="text-[#C9F23D]">×{item.logCount}</span>
                        )}
                      </span>
                    </div>
                    {item.progress?.status === 'in_progress' && (
                      <div className="mt-1.5 h-[2px] w-full bg-[#F0EDE6]/[0.1]">
                        <div
                          className="h-full bg-[#C9F23D]"
                          style={{ width: `${Math.max(5, item.progress.percentComplete ?? 0)}%` }}
                        />
                      </div>
                    )}
                    <p className="mt-1 truncate font-display text-[16px] font-bold leading-snug text-[#F0EDE6] transition-colors group-hover:text-[#C9F23D]">
                      {item.album.title}
                    </p>
                    <p className="truncate text-xs text-[#9B9991]">
                      {item.album.artistName}
                    </p>
                  </button>
                  <VinylToggleButton
                    albumTitle={item.album.title}
                    revealed={isRevealed}
                    onToggle={() => toggleVinyl(item.album.musicbrainzReleaseGroupId)}
                    className="-mr-2 self-end"
                  />
                </div>
              </article>
            );
          })}
        </div>
      )}
    </div>
  );
};
