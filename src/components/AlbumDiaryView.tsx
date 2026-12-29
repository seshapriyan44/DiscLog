import React, { useMemo, useState } from 'react';
import { ArrowUpRight, LayoutGrid, List, Play, Plus, Search, X } from 'lucide-react';
import type { AlbumRecord, DiaryAlbumSummary } from '../types.ts';
import { formatDisplayDate, getReleaseYear } from '../lib/date.ts';
import { AlbumArtwork } from './AlbumArtwork.tsx';
import { VinylAlbum, VinylToggleButton } from './VinylAlbum.tsx';
import {
  CatalogMeta,
  EmptySleeveState,
  VinylProgressRing,
} from './ui/VinylPrimitives.tsx';

type SortOption = 'recent' | 'alpha' | 'count';
type StatusFilter = 'all' | 'in_progress' | 'completed';
type ViewMode = 'grid' | 'index';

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
  const [viewMode, setViewMode] = useState<ViewMode>('grid');
  const [revealedId, setRevealedId] = useState<string | null>(null);

  const toggleVinyl = (rgId: string) => {
    setRevealedId((prev) => (prev === rgId ? null : rgId));
  };

  const artistOptions = useMemo(() => {
    const names = Array.from(new Set(diaryAlbums.map((item) => item.album.artistName)));
    return names.sort((a, b) => a.localeCompare(b));
  }, [diaryAlbums]);

  const inProgressAlbums = useMemo(
    () => diaryAlbums.filter((item) => item.progress?.status === 'in_progress'),
    [diaryAlbums],
  );
  const inProgressCount = inProgressAlbums.length;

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

  const showSpotlight =
    inProgressCount > 0 && !search.trim() && artistFilter === 'all' && statusFilter === 'all';

  return (
    <div className="space-y-7 lg:space-y-9 2xl:space-y-11">
      {/* Editorial Crate Masthead */}
      <header className="flex flex-col gap-5 border-b border-[#F5F5F2]/[0.12] pb-5 sm:pb-6 lg:flex-row lg:items-end lg:justify-between 2xl:pb-7">
        <div>
          <p className="font-mono text-[11px] text-[#A1A1AA] tabular-nums">
            <CatalogMeta
              items={[
                'Digital record crate',
                `${artistOptions.length} ${artistOptions.length === 1 ? 'artist' : 'artists'}`,
                inProgressCount > 0 && (
                  <span key="prog" className="text-[#B7F000]">
                    {inProgressCount} in progress
                  </span>
                ),
              ]}
            />
          </p>
          <h1 className="mt-2 type-display text-[clamp(2rem,4.2vw,3.9rem)] font-medium leading-[0.98] text-[#F5F5F2]">
            Record <span className="type-editorial-italic text-[#B7F000]">Collection</span>
          </h1>
        </div>

        <div className="flex flex-wrap items-end gap-6 sm:gap-8">
          <div className="flex items-baseline gap-6 tabular-nums">
            <div>
              <p className="font-mono text-[10px] uppercase tracking-[0.1em] text-[#71717A]">
                Records
              </p>
              <p className="mt-1 type-display text-3xl font-medium leading-none text-[#F5F5F2]">
                {diaryAlbums.length}
              </p>
            </div>
            <div className="border-l border-[#F5F5F2]/[0.10] pl-6">
              <p className="font-mono text-[10px] uppercase tracking-[0.1em] text-[#71717A]">
                Listens
              </p>
              <p className="mt-1 type-display text-3xl font-medium leading-none text-[#B7F000]">
                {totalLogs}
              </p>
            </div>
          </div>

          {diaryAlbums.length > 0 && (
            <button
              type="button"
              onClick={onStartLog}
              className="type-ui press-tactile inline-flex min-h-[44px] shrink-0 items-center justify-center gap-2 rounded-[2px] bg-[#B7F000] px-5 text-sm font-semibold text-[#090909] whitespace-nowrap transition-colors hover:bg-[#C8F533]"
            >
              <Plus className="h-4 w-4" strokeWidth={2.5} />
              <span>Log visit</span>
            </button>
          )}
        </div>
      </header>

      {/* Active Rotations / In-Progress Crate Spotlight */}
      {showSpotlight && (
        <section
          aria-label="In progress records"
          className="rounded-[2px] border border-[#B7F000]/25 bg-[#131313] p-5 sm:p-6"
        >
          <div className="mb-5 flex flex-wrap items-baseline justify-between gap-2 border-b border-[#F5F5F2]/[0.08] pb-3">
            <div>
              <p className="font-mono text-[10px] uppercase tracking-[0.14em] text-[#B7F000]">
                Currently spinning
              </p>
              <h2 className="mt-0.5 type-display text-2xl font-medium text-[#F5F5F2]">
                Resume unfinished records
              </h2>
            </div>
            <span className="font-mono text-xs text-[#A1A1AA] tabular-nums">
              {inProgressCount} active
            </span>
          </div>

          <div className="grid grid-cols-1 gap-4 md:grid-cols-2 xl:grid-cols-3">
            {inProgressAlbums.slice(0, 3).map((item) => {
              const prog = item.progress!;
              return (
                <button
                  key={item.album.musicbrainzReleaseGroupId}
                  type="button"
                  onClick={() => onOpenAlbum(item.album)}
                  className="vinyl-card group flex items-center gap-4 rounded-[2px] border border-[#F5F5F2]/[0.10] bg-[#090909]/70 p-3.5 text-left transition-colors hover:border-[#B7F000]/60"
                >
                  <div className="w-[82px] shrink-0 pr-[22px]">
                    <VinylAlbum
                      key={item.album.musicbrainzReleaseGroupId}
                      title={item.album.title}
                      artistName={item.album.artistName}
                      artworkUrl={item.album.artworkUrl}
                      releaseGroupId={item.album.musicbrainzReleaseGroupId}
                      releaseId={item.album.musicbrainzReleaseId}
                      releaseDate={item.album.releaseDate}
                      size="sm"
                      polySleeve={false}
                    />
                  </div>
                  <div className="min-w-0 flex-1 space-y-1">
                    <p className="line-clamp-2 type-display text-[15px] font-medium leading-tight text-[#F5F5F2] transition-colors group-hover:text-[#B7F000]">
                      {item.album.title}
                    </p>
                    <p className="truncate text-xs text-[#A1A1AA]">{item.album.artistName}</p>
                    <p className="inline-flex items-center gap-1.5 font-mono text-[10px] text-[#B7F000] tabular-nums">
                      <Play className="h-2.5 w-2.5 fill-current" />
                      <span>
                        {prog.totalTracks
                          ? `${prog.completedCount}/${prog.totalTracks} tracks`
                          : `${prog.completedCount} logged`}
                      </span>
                    </p>
                  </div>
                  <VinylProgressRing
                    percent={Math.max(5, prog.percentComplete ?? 0)}
                    size={44}
                    strokeWidth={3}
                    label={`${prog.percentComplete ?? 0}%`}
                    ariaLabel={`${prog.percentComplete ?? 0} percent completed`}
                  />
                </button>
              );
            })}
          </div>
        </section>
      )}

      {/* Elegant Crate Filter, Sort & View Mode Bar */}
      <div className="flex flex-col gap-4 border-b border-[#F5F5F2]/[0.10] pb-5 xl:flex-row xl:items-end xl:justify-between">
        <div className="relative flex-1 xl:max-w-sm">
          <Search className="pointer-events-none absolute left-0 top-1/2 h-4 w-4 -translate-y-1/2 text-[#71717A]" />
          <input
            type="text"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Filter crate by title or artist…"
            aria-label="Search album or artist"
            className="min-h-[42px] w-full border-b border-[#F5F5F2]/[0.18] bg-transparent pl-7 pr-8 text-sm text-[#F5F5F2] placeholder:text-[#71717A] transition-colors focus:border-[#B7F000] focus:outline-none"
          />
          {search && (
            <button
              type="button"
              onClick={() => setSearch('')}
              aria-label="Clear search"
              className="absolute right-0 top-1/2 inline-flex h-8 w-8 -translate-y-1/2 items-center justify-center text-[#71717A] transition-colors hover:text-[#F5F5F2]"
            >
              <X className="h-4 w-4" />
            </button>
          )}
        </div>

        <div className="flex flex-wrap items-center gap-3">
          <select
            value={artistFilter}
            onChange={(e) => setArtistFilter(e.target.value)}
            aria-label="Filter by artist"
            className="min-h-[40px] max-w-[200px] border-b border-[#F5F5F2]/[0.18] bg-[#090909] pr-6 text-xs text-[#F5F5F2] transition-colors hover:border-[#F5F5F2]/40 focus:border-[#B7F000] focus:outline-none"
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
              className="flex items-center overflow-hidden rounded-[2px] border border-[#F5F5F2]/[0.14]"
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
                  className={`type-ui min-h-[38px] shrink-0 px-3 text-xs font-medium whitespace-nowrap transition-colors ${
                    statusFilter === opt.id
                      ? 'bg-[#B7F000] text-[#090909]'
                      : 'bg-transparent text-[#A1A1AA] hover:text-[#F5F5F2]'
                  }`}
                >
                  {opt.label}
                </button>
              ))}
            </div>
          )}

          <div
            className="flex items-center overflow-hidden rounded-[2px] border border-[#F5F5F2]/[0.14]"
            role="group"
            aria-label="Sort albums"
          >
            {(
              [
                { id: 'recent', label: 'Recent' },
                { id: 'alpha', label: 'A–Z' },
                { id: 'count', label: 'Most played' },
              ] as const
            ).map((opt) => (
              <button
                key={opt.id}
                type="button"
                onClick={() => setSortBy(opt.id)}
                className={`type-ui min-h-[38px] shrink-0 px-3 text-xs font-medium whitespace-nowrap transition-colors ${
                  sortBy === opt.id
                    ? 'bg-[#F5F5F2] text-[#090909]'
                    : 'bg-transparent text-[#A1A1AA] hover:text-[#F5F5F2]'
                }`}
              >
                {opt.label}
              </button>
            ))}
          </div>

          {/* Grid vs Index Toggle */}
          <div
            className="flex items-center overflow-hidden rounded-[2px] border border-[#F5F5F2]/[0.14]"
            role="group"
            aria-label="Display layout"
          >
            <button
              type="button"
              onClick={() => setViewMode('grid')}
              aria-pressed={viewMode === 'grid'}
              aria-label="Sleeve grid view"
              title="Sleeve grid"
              className={`inline-flex h-[38px] w-[38px] items-center justify-center transition-colors ${
                viewMode === 'grid'
                  ? 'bg-[#F5F5F2] text-[#090909]'
                  : 'text-[#A1A1AA] hover:text-[#F5F5F2]'
              }`}
            >
              <LayoutGrid className="h-4 w-4" />
            </button>
            <button
              type="button"
              onClick={() => setViewMode('index')}
              aria-pressed={viewMode === 'index'}
              aria-label="Catalog index view"
              title="Catalog index"
              className={`inline-flex h-[38px] w-[38px] items-center justify-center border-l border-[#F5F5F2]/[0.14] transition-colors ${
                viewMode === 'index'
                  ? 'bg-[#F5F5F2] text-[#090909]'
                  : 'text-[#A1A1AA] hover:text-[#F5F5F2]'
              }`}
            >
              <List className="h-4 w-4" />
            </button>
          </div>
        </div>
      </div>

      {/* Content */}
      {diaryAlbums.length === 0 ? (
        <EmptySleeveState
          title="Your crate is empty"
          description="Log albums during a gym session and their vinyl sleeves will fill this curated record collection."
          action={
            <button
              type="button"
              onClick={onStartLog}
              className="type-ui inline-flex min-h-[46px] items-center justify-center gap-2 rounded-[2px] bg-[#B7F000] px-6 text-sm font-semibold text-[#090909] transition-colors hover:bg-[#C8F533]"
            >
              <Plus className="h-4 w-4" strokeWidth={2.5} />
              <span>Log a gym visit</span>
            </button>
          }
        />
      ) : filtered.length === 0 ? (
        <div className="rounded-[2px] border border-[#F5F5F2]/[0.10] bg-[#131313] px-6 py-14 text-center">
          <p className="text-sm text-[#F5F5F2]">No records match your current search or filter.</p>
          <button
            type="button"
            onClick={() => {
              setSearch('');
              setArtistFilter('all');
              setStatusFilter('all');
            }}
            className="mt-3 font-mono text-xs text-[#B7F000] underline underline-offset-4 hover:text-[#C8F533]"
          >
            Clear filters
          </button>
        </div>
      ) : viewMode === 'grid' ? (
        /* Spacious Artwork-Dominant Record Crate Grid */
        <div className="grid grid-cols-2 gap-x-5 gap-y-8 sm:grid-cols-3 lg:gap-x-6 lg:gap-y-10 xl:grid-cols-4 xl:gap-x-7 xl:gap-y-12">
          {filtered.map((item, idx) => {
            const year = getReleaseYear(item.album.releaseDate);
            const isRevealed = revealedId === item.album.musicbrainzReleaseGroupId;
            const isInProgress = item.progress?.status === 'in_progress';
            return (
              <article
                key={item.album.musicbrainzReleaseGroupId}
                style={{ animationDelay: `${Math.min(idx * 30, 320)}ms` }}
                className={`vinyl-card sleeve-settle crate-shelf-surface group flex flex-col ${
                  isRevealed ? 'vinyl-card--revealed' : ''
                }`}
              >
                <button
                  type="button"
                  onClick={() => onOpenAlbum(item.album)}
                  aria-label={`Open ${item.album.title} by ${item.album.artistName}`}
                  className="press-tactile block w-full pr-[24%] text-left focus-visible:outline-offset-4"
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

                {isInProgress && item.progress && (
                  <div className="mt-3 h-[2px] w-[76%] overflow-hidden rounded-full bg-[#F5F5F2]/[0.12]">
                    <div
                      className="h-full rounded-full bg-[#B7F000]"
                      style={{ width: `${Math.max(6, item.progress.percentComplete ?? 0)}%` }}
                    />
                  </div>
                )}

                <div className="mt-2.5 flex items-start justify-between gap-1 pt-1">
                  <button
                    type="button"
                    onClick={() => onOpenAlbum(item.album)}
                    className="min-w-0 flex-1 text-left"
                  >
                    <div className="flex items-center justify-between gap-2 font-mono text-[10px] text-[#71717A] tabular-nums">
                      <span>
                        {String(idx + 1).padStart(2, '0')}
                        {year ? ` · ${year}` : ''}
                      </span>
                      <span>
                        {isInProgress && item.progress ? (
                          <span className="text-[#B7F000]">
                            {item.progress.totalTracks
                              ? `${item.progress.completedCount}/${item.progress.totalTracks}`
                              : `${item.progress.completedCount} trk`}
                          </span>
                        ) : (
                          <span className="text-[#F5F5F2]">×{item.logCount}</span>
                        )}
                      </span>
                    </div>
                    <p className="mt-1 truncate type-display text-[18px] font-medium leading-snug text-[#F5F5F2] transition-colors group-hover:text-[#B7F000]">
                      {item.album.title}
                    </p>
                    <p className="truncate text-xs text-[#A1A1AA]">{item.album.artistName}</p>
                  </button>
                  <VinylToggleButton
                    albumTitle={item.album.title}
                    revealed={isRevealed}
                    onToggle={() => toggleVinyl(item.album.musicbrainzReleaseGroupId)}
                    className="-mr-2 -mt-1"
                  />
                </div>
              </article>
            );
          })}
        </div>
      ) : (
        /* Editorial Catalog Index Table View */
        <ol className="divide-y divide-[#F5F5F2]/[0.08] border-y border-[#F5F5F2]/[0.12]">
          {filtered.map((item, idx) => {
            const year = getReleaseYear(item.album.releaseDate);
            const isInProgress = item.progress?.status === 'in_progress';
            return (
              <li key={item.album.musicbrainzReleaseGroupId}>
                <button
                  type="button"
                  onClick={() => onOpenAlbum(item.album)}
                  className="group flex w-full items-center gap-4 py-3.5 text-left transition-colors hover:bg-[#131313] sm:-mx-3 sm:px-3"
                >
                  <span className="hidden w-7 shrink-0 font-mono text-xs text-[#71717A] tabular-nums sm:inline">
                    {String(idx + 1).padStart(2, '0')}
                  </span>

                  <div className="w-12 shrink-0">
                    <AlbumArtwork
                      title={item.album.title}
                      artistName={item.album.artistName}
                      artworkUrl={item.album.artworkUrl}
                      releaseGroupId={item.album.musicbrainzReleaseGroupId}
                      releaseId={item.album.musicbrainzReleaseId}
                      size="xs"
                    />
                  </div>

                  <div className="min-w-0 flex-1">
                    <p className="truncate type-display text-lg font-medium text-[#F5F5F2] transition-colors group-hover:text-[#B7F000]">
                      {item.album.title}
                    </p>
                    <p className="truncate text-xs text-[#A1A1AA]">
                      {item.album.artistName}
                      {year ? ` · ${year}` : ''}
                    </p>
                  </div>

                  <div className="hidden shrink-0 text-right font-mono text-[11px] text-[#71717A] tabular-nums md:block">
                    {formatDisplayDate(item.lastLoggedDate, { includeYear: true })}
                  </div>

                  <div className="flex shrink-0 items-center justify-end gap-3 sm:min-w-[116px]">
                    {isInProgress && item.progress ? (
                      <span className="inline-flex items-center gap-2 font-mono text-xs text-[#B7F000] tabular-nums">
                        <VinylProgressRing
                          percent={Math.max(6, item.progress.percentComplete ?? 0)}
                          size={30}
                          strokeWidth={2.5}
                          ariaLabel={`${item.progress.completedCount} tracks completed`}
                        />
                        <span>
                          {item.progress.totalTracks
                            ? `${item.progress.completedCount}/${item.progress.totalTracks}`
                            : `${item.progress.completedCount}`}
                        </span>
                      </span>
                    ) : (
                      <span className="font-mono text-xs text-[#F5F5F2] tabular-nums">
                        ×{item.logCount}
                      </span>
                    )}
                    <ArrowUpRight className="h-4 w-4 text-[#52525B] transition-all group-hover:translate-x-0.5 group-hover:-translate-y-0.5 group-hover:text-[#B7F000]" />
                  </div>
                </button>
              </li>
            );
          })}
        </ol>
      )}
    </div>
  );
};
