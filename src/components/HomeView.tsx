import React, { useMemo, useState } from 'react';
import { ArrowUpRight, Plus, VolumeX } from 'lucide-react';
import type { AlbumRecord, DiaryAlbumSummary, GymSessionRecord } from '../types.ts';
import type { AlbumLogStats } from '../lib/stats.ts';
import {
  buildMonthGrid,
  formatDisplayDate,
  formatMonthTitle,
  formatRelativeDate,
  getReleaseYear,
  getTodayLocalDateStr,
  parseDateParts,
} from '../lib/date.ts';
import { collectCompletedListenEvents, formatTrackRangeLabel } from '../lib/progress.ts';
import { AlbumArtwork } from './AlbumArtwork.tsx';
import { VinylAlbum, VinylToggleButton } from './VinylAlbum.tsx';

interface HomeViewProps {
  sessions: GymSessionRecord[];
  diaryAlbums: DiaryAlbumSummary[];
  stats: AlbumLogStats;
  displayName: string;
  isGuest: boolean;
  onOpenSettings: () => void;
  onLogDate: (dateStr: string) => void;
  onOpenCalendarDate: (dateStr: string) => void;
  onOpenAlbum: (album: AlbumRecord) => void;
  onNavigateView: (view: 'diary' | 'calendar' | 'stats') => void;
}

const WEEKDAY_SHORT = ['M', 'T', 'W', 'T', 'F', 'S', 'S'];

export const HomeView: React.FC<HomeViewProps> = ({
  sessions,
  diaryAlbums,
  stats,
  displayName,
  isGuest,
  onOpenSettings,
  onLogDate,
  onOpenCalendarDate,
  onOpenAlbum,
  onNavigateView,
}) => {
  const todayStr = getTodayLocalDateStr();
  const { year: currentYear, month: currentMonth } = parseDateParts(todayStr);
  const [revealedId, setRevealedId] = useState<string | null>(null);

  const toggleVinyl = (rgId: string) => {
    setRevealedId((prev) => (prev === rgId ? null : rgId));
  };

  const sessionByDate = useMemo(() => {
    const map = new Map<string, GymSessionRecord>();
    for (const s of sessions) {
      map.set(s.sessionDate, s);
    }
    return map;
  }, [sessions]);

  const todaySession = sessionByDate.get(todayStr) ?? null;

  const monthGrid = useMemo(
    () => buildMonthGrid(currentYear, currentMonth),
    [currentYear, currentMonth],
  );

  const monthSummary = useMemo(() => {
    const mk = todayStr.slice(0, 7);
    let visits = 0;
    let musicVisits = 0;
    let noneVisits = 0;
    for (const s of sessions) {
      if (s.sessionDate.startsWith(mk)) {
        visits += 1;
        if (s.logs.length > 0) {
          musicVisits += 1;
        } else {
          noneVisits += 1;
        }
      }
    }
    const albumLogs = collectCompletedListenEvents(sessions).filter((e) =>
      e.sessionDate.startsWith(mk),
    ).length;
    return { visits, musicVisits, noneVisits, albumLogs };
  }, [sessions, todayStr]);

  const recentSessions = useMemo(() => sessions.slice(0, 7), [sessions]);

  const recentlyLoggedAlbums = useMemo(() => {
    const seen = new Set<string>();
    const items: Array<{ album: AlbumRecord; dateStr: string }> = [];
    for (const session of sessions) {
      for (const log of session.logs) {
        const key = log.album.musicbrainzReleaseGroupId;
        if (!seen.has(key)) {
          seen.add(key);
          items.push({ album: log.album, dateStr: session.sessionDate });
          if (items.length >= 7) return items;
        }
      }
    }
    return items;
  }, [sessions]);

  const latestItem = recentlyLoggedAlbums[0] ?? null;
  const shelfItems = recentlyLoggedAlbums.slice(1, 7);
  const firstName = displayName.trim().split(/\s+/)[0] || '';
  const hasNamedUser = Boolean(firstName && firstName.toLowerCase() !== 'guest');

  const musicSharePct =
    stats.totalGymVisits > 0 ? Math.round((stats.musicVisits / stats.totalGymVisits) * 100) : 0;

  return (
    <div className="space-y-12 lg:space-y-16">
      {/* Asymmetric Editorial Masthead Hero */}
      <section className="grid grid-cols-1 gap-8 border-b border-[#F0EDE6]/[0.14] pb-10 lg:grid-cols-12 lg:items-end lg:gap-10 lg:pb-12">
        <div className="flex flex-col justify-between lg:col-span-8">
          <div className="flex flex-wrap items-center gap-x-3 gap-y-1 border-b border-[#F0EDE6]/[0.1] pb-4 font-mono text-[11px] text-[#9B9991] tabular-nums">
            <span className="text-[#F0EDE6]">{formatDisplayDate(todayStr, { weekday: true })}</span>
            <span aria-hidden="true" className="text-[#6C6B64]">
              /
            </span>
            <span>{todayStr}</span>
            <span aria-hidden="true" className="text-[#6C6B64]">
              /
            </span>
            <span>
              {todaySession
                ? todaySession.logs.length > 0
                  ? `${todaySession.logs.length} ${todaySession.logs.length === 1 ? 'record' : 'records'} logged today`
                  : 'Silent visit logged today'
                : 'No session logged today'}
            </span>
          </div>

          <div className="mt-7 lg:mt-9">
            <h1 className="type-display text-[clamp(2.6rem,6.5vw,5.25rem)] font-extrabold leading-[0.94] text-[#F0EDE6]">
              {hasNamedUser ? `${firstName}’s listening archive.` : 'The gym listening archive.'}
            </h1>
            <p className="mt-5 max-w-xl text-[15px] leading-relaxed text-[#9B9991]">
              A personal manual ledger for the albums that soundtrack your gym sessions—plus quiet
              days logged as None. No algorithms, no streams, just cover art and attendance.
            </p>
          </div>

          <div className="mt-8 flex flex-wrap items-center gap-5">
            <button
              type="button"
              onClick={() => onLogDate(todayStr)}
              className="type-condensed inline-flex min-h-[50px] items-center justify-center gap-2.5 bg-[#C9F23D] px-7 text-[15px] font-bold text-[#0B0B0A] transition-all duration-150 hover:bg-[#D8FA5E] active:translate-y-[1px] whitespace-nowrap"
            >
              <Plus className="h-4 w-4" strokeWidth={2.6} />
              <span>{todaySession ? "Edit Today's Gym Visit" : "Log Today's Gym Visit"}</span>
            </button>

            {isGuest && sessions.length === 0 ? (
              <button
                type="button"
                onClick={onOpenSettings}
                className="text-xs font-medium text-[#9B9991] underline decoration-[#F0EDE6]/25 underline-offset-4 transition-colors hover:text-[#F0EDE6] hover:decoration-[#C9F23D]"
              >
                Saved locally · Sign in for cloud sync
              </button>
            ) : diaryAlbums.length > 0 ? (
              <button
                type="button"
                onClick={() => onNavigateView('diary')}
                className="type-condensed inline-flex min-h-[44px] items-center gap-1.5 text-[14px] font-semibold text-[#F0EDE6] underline decoration-[#F0EDE6]/25 underline-offset-4 transition-colors hover:text-[#C9F23D] hover:decoration-[#C9F23D] whitespace-nowrap"
              >
                <span>Open Album Diary</span>
                <ArrowUpRight className="h-4 w-4" />
              </button>
            ) : null}
          </div>
        </div>

        {/* Right Editorial Feature Plate */}
        <div className="lg:col-span-4">
          {latestItem ? (
            <article
              className={`vinyl-card group border border-[#F0EDE6]/[0.14] bg-[#121210] p-4 transition-[border-color,box-shadow] duration-250 hover:border-[#F0EDE6]/35 hover:shadow-[0_12px_32px_rgba(0,0,0,0.45)] ${
                revealedId === latestItem.album.musicbrainzReleaseGroupId
                  ? 'vinyl-card--revealed'
                  : ''
              }`}
            >
              <button
                type="button"
                onClick={() => onOpenAlbum(latestItem.album)}
                aria-label={`Open ${latestItem.album.title} by ${latestItem.album.artistName}`}
                className="block w-full pr-[26%] text-left focus-visible:outline-offset-4"
              >
                <VinylAlbum
                  title={latestItem.album.title}
                  artistName={latestItem.album.artistName}
                  artworkUrl={latestItem.album.artworkUrl}
                  releaseGroupId={latestItem.album.musicbrainzReleaseGroupId}
                  releaseId={latestItem.album.musicbrainzReleaseId}
                  releaseDate={latestItem.album.releaseDate}
                  size="lg"
                  revealed={revealedId === latestItem.album.musicbrainzReleaseGroupId}
                  sleeveClassName="border-0"
                />
              </button>
              <div className="mt-4 flex items-center justify-between gap-2 border-t border-[#F0EDE6]/[0.1] pt-3">
                <button
                  type="button"
                  onClick={() => onOpenAlbum(latestItem.album)}
                  className="flex min-w-0 flex-1 items-center justify-between gap-2 text-left"
                >
                  <div className="min-w-0">
                    <p className="font-mono text-[10px] text-[#9B9991] tabular-nums">
                      Latest listen · {formatRelativeDate(latestItem.dateStr, todayStr)}
                    </p>
                    <p className="mt-1 truncate font-display text-base font-bold text-[#F0EDE6] transition-colors group-hover:text-[#C9F23D]">
                      {latestItem.album.title}
                    </p>
                    <p className="truncate text-xs text-[#9B9991]">{latestItem.album.artistName}</p>
                  </div>
                  <ArrowUpRight className="h-4 w-4 shrink-0 text-[#6C6B64] transition-transform duration-200 group-hover:translate-x-0.5 group-hover:-translate-y-0.5 group-hover:text-[#C9F23D]" />
                </button>
                <VinylToggleButton
                  albumTitle={latestItem.album.title}
                  revealed={revealedId === latestItem.album.musicbrainzReleaseGroupId}
                  onToggle={() => toggleVinyl(latestItem.album.musicbrainzReleaseGroupId)}
                  className="-mr-2"
                />
              </div>
            </article>
          ) : (
            <div className="flex aspect-[4/3] w-full flex-col justify-between border border-[#F0EDE6]/[0.14] bg-[#121210] p-6 lg:aspect-square">
              <div className="flex items-center justify-between font-mono text-[10px] text-[#6C6B64]">
                <span>Archive Index</span>
                <span>00 Records</span>
              </div>
              {/* Intentional geometric vinyl-press emblem */}
              <svg
                viewBox="0 0 180 180"
                className="mx-auto my-auto h-36 w-36 text-[#F0EDE6]/15 sm:h-40 sm:w-40"
                fill="none"
                aria-hidden="true"
              >
                <circle cx="90" cy="90" r="82" stroke="currentColor" strokeWidth="1" />
                <circle cx="90" cy="90" r="66" stroke="currentColor" strokeWidth="0.75" />
                <circle cx="90" cy="90" r="50" stroke="currentColor" strokeWidth="0.75" />
                <circle cx="90" cy="90" r="34" stroke="currentColor" strokeWidth="0.75" />
                <circle cx="90" cy="90" r="24" stroke="#C9F23D" strokeOpacity="0.65" strokeWidth="1" />
                <circle cx="90" cy="90" r="4" fill="#C9F23D" fillOpacity="0.85" />
              </svg>
              <p className="border-t border-[#F0EDE6]/[0.1] pt-3 text-xs text-[#9B9991]">
                Your first logged album sleeve will appear here.
              </p>
            </div>
          )}
        </div>
      </section>

      {/* Integrated Editorial Attendance Index — No Identical Card Boxes */}
      <section aria-label="Archive totals" className="border-b border-[#F0EDE6]/[0.14] pb-8">
        <div className="grid grid-cols-2 gap-y-6 sm:grid-cols-3 lg:grid-cols-6">
          {[
            { label: 'Gym visits', value: stats.totalGymVisits, accent: false, suffix: '' },
            { label: 'Album logs', value: stats.totalAlbumLogs, accent: false, suffix: '' },
            { label: 'Unique albums', value: stats.uniqueAlbums, accent: false, suffix: '' },
            { label: 'Unique artists', value: stats.uniqueArtists, accent: false, suffix: '' },
            {
              label: 'Current streak',
              value: stats.currentStreak,
              accent: true,
              suffix: stats.currentStreak === 1 ? 'day' : 'days',
            },
            {
              label: 'Longest streak',
              value: stats.longestStreak,
              accent: false,
              suffix: stats.longestStreak === 1 ? 'day' : 'days',
            },
          ].map((metric, idx) => (
            <div
              key={metric.label}
              className={`flex flex-col justify-between pr-4 ${
                idx > 0 ? 'lg:border-l lg:border-[#F0EDE6]/[0.1] lg:pl-6' : ''
              }`}
            >
              <span className="type-condensed text-xs font-semibold text-[#9B9991]">
                {metric.label}
              </span>
              <span
                className={`mt-2 type-display text-[36px] font-extrabold leading-none tabular-nums sm:text-[42px] ${
                  metric.accent ? 'text-[#C9F23D]' : 'text-[#F0EDE6]'
                }`}
              >
                {metric.value}
                {metric.suffix && (
                  <span className="ml-1.5 font-mono text-[11px] font-normal text-[#9B9991]">
                    {metric.suffix}
                  </span>
                )}
              </span>
            </div>
          ))}
        </div>

        {/* Restrained Music vs None hairline ratio */}
        {stats.totalGymVisits > 0 && (
          <div className="mt-7 flex flex-col gap-2 pt-5 border-t border-[#F0EDE6]/[0.08] sm:flex-row sm:items-center sm:justify-between">
            <div className="flex flex-1 items-center gap-4">
              <div className="h-[3px] w-full max-w-md bg-[#F0EDE6]/[0.1]">
                <div
                  className="h-full bg-[#C9F23D] transition-all duration-300"
                  style={{ width: `${musicSharePct}%` }}
                />
              </div>
              <span className="font-mono text-[11px] text-[#9B9991] tabular-nums whitespace-nowrap">
                {musicSharePct}% with music
              </span>
            </div>
            <p className="font-mono text-[11px] text-[#6C6B64] tabular-nums">
              {stats.musicVisits} music · {stats.noneVisits} None · streaks include None visits
            </p>
          </div>
        )}
      </section>

      {/* Continue Listening Resume Shelf */}
      {stats.inProgressAlbums.length > 0 && (
        <section aria-label="Continue listening">
          <div className="mb-5 flex items-end justify-between gap-4 border-b border-[#F0EDE6]/[0.12] pb-3.5">
            <h2 className="type-display text-2xl font-bold text-[#F0EDE6] sm:text-3xl">
              Continue listening
            </h2>
            <span className="font-mono text-xs text-[#C9F23D] tabular-nums">
              {stats.inProgressAlbums.length} in progress
            </span>
          </div>

          <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
            {stats.inProgressAlbums.slice(0, 4).map((item) => {
              const prog = item.progress;
              const pct = prog?.percentComplete ?? 0;
              const nextTrackLabel = prog?.nextTrack
                ? prog.nextTrack.title
                  ? `Next: ${prog.nextTrack.trackNumber}. ${prog.nextTrack.title}`
                  : `Next: Track ${prog.nextTrack.trackNumber}`
                : 'Continue track progress';
              return (
                <button
                  key={item.album.musicbrainzReleaseGroupId}
                  type="button"
                  onClick={() => onOpenAlbum(item.album)}
                  className="group flex items-center gap-4 border border-[#F0EDE6]/[0.14] bg-[#121210] p-3.5 text-left transition-colors hover:border-[#C9F23D]/60"
                >
                  <div className="w-16 shrink-0">
                    <AlbumArtwork
                      title={item.album.title}
                      artistName={item.album.artistName}
                      artworkUrl={item.album.artworkUrl}
                      releaseGroupId={item.album.musicbrainzReleaseGroupId}
                      releaseId={item.album.musicbrainzReleaseId}
                      size="sm"
                    />
                  </div>
                  <div className="min-w-0 flex-1">
                    <div className="flex items-baseline justify-between gap-2">
                      <p className="truncate font-display text-base font-bold text-[#F0EDE6] transition-colors group-hover:text-[#C9F23D]">
                        {item.album.title}
                      </p>
                      <span className="shrink-0 font-mono text-[11px] font-semibold text-[#C9F23D] tabular-nums">
                        {prog?.totalTracks
                          ? `${prog.completedCount}/${prog.totalTracks}`
                          : `${prog?.completedCount ?? 0} logged`}
                      </span>
                    </div>
                    <p className="truncate text-xs text-[#9B9991]">{item.album.artistName}</p>
                    <div className="mt-2.5 h-[3px] w-full bg-[#F0EDE6]/[0.1]">
                      <div
                        className="h-full bg-[#C9F23D] transition-all duration-300"
                        style={{ width: `${Math.max(4, pct)}%` }}
                      />
                    </div>
                    <div className="mt-1.5 flex items-center justify-between gap-2 font-mono text-[10px] text-[#9B9991]">
                      <span className="truncate">{nextTrackLabel}</span>
                      <span className="shrink-0 text-[#F0EDE6] group-hover:text-[#C9F23D]">
                        Resume →
                      </span>
                    </div>
                  </div>
                </button>
              );
            })}
          </div>
        </section>
      )}

      {/* Recent Album Artwork Shelf */}
      <section>
        <div className="mb-6 flex items-end justify-between gap-4 border-b border-[#F0EDE6]/[0.12] pb-3.5">
          <div>
            <h2 className="type-display text-2xl font-bold text-[#F0EDE6] sm:text-3xl">
              Recent sleeves
            </h2>
          </div>
          {diaryAlbums.length > 0 && (
            <button
              type="button"
              onClick={() => onNavigateView('diary')}
              className="type-condensed inline-flex min-h-[36px] items-center gap-1 text-sm font-semibold text-[#9B9991] transition-colors hover:text-[#C9F23D] whitespace-nowrap shrink-0"
            >
              <span>All {diaryAlbums.length}</span>
              <ArrowUpRight className="h-4 w-4" />
            </button>
          )}
        </div>

        {recentlyLoggedAlbums.length === 0 ? (
          <div className="border border-dashed border-[#F0EDE6]/[0.16] bg-[#121210]/60 px-6 py-12 text-center">
            <p className="type-display text-lg font-bold text-[#F0EDE6]">No sleeves archived yet</p>
            <p className="mx-auto mt-1.5 max-w-md text-sm text-[#9B9991]">
              Log your first gym visit to begin curating your visual record archive.
            </p>
          </div>
        ) : shelfItems.length === 0 && latestItem ? (
          <div className="grid grid-cols-2 gap-6 sm:grid-cols-3 lg:grid-cols-5">
            <article
              className={`vinyl-card group flex flex-col ${
                revealedId === latestItem.album.musicbrainzReleaseGroupId
                  ? 'vinyl-card--revealed'
                  : ''
              }`}
            >
              <button
                type="button"
                onClick={() => onOpenAlbum(latestItem.album)}
                aria-label={`Open ${latestItem.album.title} by ${latestItem.album.artistName}`}
                className="block w-full pr-[16%] text-left focus-visible:outline-offset-4"
              >
                <VinylAlbum
                  title={latestItem.album.title}
                  artistName={latestItem.album.artistName}
                  artworkUrl={latestItem.album.artworkUrl}
                  releaseGroupId={latestItem.album.musicbrainzReleaseGroupId}
                  releaseId={latestItem.album.musicbrainzReleaseId}
                  releaseDate={latestItem.album.releaseDate}
                  size="md"
                  revealed={revealedId === latestItem.album.musicbrainzReleaseGroupId}
                />
              </button>
              <div className="mt-2.5 flex items-center justify-between gap-1">
                <button
                  type="button"
                  onClick={() => onOpenAlbum(latestItem.album)}
                  className="min-w-0 flex-1 text-left"
                >
                  <p className="font-mono text-[10px] text-[#6C6B64] tabular-nums">
                    01 · {formatRelativeDate(latestItem.dateStr, todayStr)}
                  </p>
                  <p className="mt-0.5 truncate font-display text-sm font-bold text-[#F0EDE6] transition-colors group-hover:text-[#C9F23D]">
                    {latestItem.album.title}
                  </p>
                  <p className="truncate text-xs text-[#9B9991]">{latestItem.album.artistName}</p>
                </button>
                <VinylToggleButton
                  albumTitle={latestItem.album.title}
                  revealed={revealedId === latestItem.album.musicbrainzReleaseGroupId}
                  onToggle={() => toggleVinyl(latestItem.album.musicbrainzReleaseGroupId)}
                  className="-mr-2"
                />
              </div>
            </article>
          </div>
        ) : (
          <div className="grid grid-cols-2 gap-x-5 gap-y-8 sm:grid-cols-3 lg:grid-cols-6">
            {recentlyLoggedAlbums.slice(0, 6).map(({ album, dateStr }, index) => {
              const year = getReleaseYear(album.releaseDate);
              const isRevealed = revealedId === album.musicbrainzReleaseGroupId;
              return (
                <article
                  key={album.musicbrainzReleaseGroupId}
                  className={`vinyl-card group flex flex-col ${
                    isRevealed ? 'vinyl-card--revealed' : ''
                  }`}
                >
                  <button
                    type="button"
                    onClick={() => onOpenAlbum(album)}
                    aria-label={`Open ${album.title} by ${album.artistName}`}
                    className="block w-full pr-[16%] text-left focus-visible:outline-offset-4"
                  >
                    <VinylAlbum
                      title={album.title}
                      artistName={album.artistName}
                      artworkUrl={album.artworkUrl}
                      releaseGroupId={album.musicbrainzReleaseGroupId}
                      releaseId={album.musicbrainzReleaseId}
                      releaseDate={album.releaseDate}
                      size="md"
                      revealed={isRevealed}
                    />
                  </button>
                  <div className="mt-2.5 flex items-center justify-between gap-1">
                    <button
                      type="button"
                      onClick={() => onOpenAlbum(album)}
                      className="min-w-0 flex-1 text-left"
                    >
                      <div className="flex items-center justify-between gap-2 font-mono text-[10px] text-[#6C6B64] tabular-nums">
                        <span>{String(index + 1).padStart(2, '0')}</span>
                        <span>{year || formatRelativeDate(dateStr, todayStr)}</span>
                      </div>
                      <p className="mt-0.5 truncate font-display text-[15px] font-bold leading-snug text-[#F0EDE6] transition-colors group-hover:text-[#C9F23D]">
                        {album.title}
                      </p>
                      <p className="truncate text-xs text-[#9B9991]">{album.artistName}</p>
                    </button>
                    <VinylToggleButton
                      albumTitle={album.title}
                      revealed={isRevealed}
                      onToggle={() => toggleVinyl(album.musicbrainzReleaseGroupId)}
                      className="-mr-2"
                    />
                  </div>
                </article>
              );
            })}
          </div>
        )}
      </section>

      {/* Chronological Timeline + Compact Editorial Calendar */}
      <div className="grid grid-cols-1 gap-12 lg:grid-cols-12 lg:gap-0">
        {/* Left: Chronological Gym Session Timeline */}
        <section className="lg:col-span-7 lg:pr-10">
          <div className="mb-6 flex items-end justify-between gap-4 border-b border-[#F0EDE6]/[0.12] pb-3.5">
            <h2 className="type-display text-2xl font-bold text-[#F0EDE6] sm:text-3xl">
              Session timeline
            </h2>
            {sessions.length > 0 && (
              <button
                type="button"
                onClick={() => onNavigateView('stats')}
                className="type-condensed inline-flex min-h-[36px] items-center gap-1 text-sm font-semibold text-[#9B9991] transition-colors hover:text-[#C9F23D] whitespace-nowrap shrink-0"
              >
                <span>Statistics</span>
                <ArrowUpRight className="h-4 w-4" />
              </button>
            )}
          </div>

          {recentSessions.length === 0 ? (
            <div className="border border-dashed border-[#F0EDE6]/[0.16] bg-[#121210]/60 px-6 py-12 text-center">
              <p className="type-display text-base font-bold text-[#F0EDE6]">No gym visits logged</p>
              <p className="mt-1.5 text-xs text-[#9B9991]">
                Sessions are only created when you log them manually.
              </p>
            </div>
          ) : (
            <ol className="relative border-l border-[#F0EDE6]/[0.14] pl-6">
              {recentSessions.map((session) => {
                const isNone = session.logs.length === 0;
                return (
                  <li
                    key={session.sessionDate}
                    className="relative border-b border-[#F0EDE6]/[0.08] py-4 last:border-b-0"
                  >
                    <span
                      aria-hidden="true"
                      className={`absolute -left-[29px] top-6 h-[9px] w-[9px] border ${
                        isNone
                          ? 'border-[#9B9991] bg-[#0B0B0A]'
                          : 'border-[#C9F23D] bg-[#C9F23D]'
                      }`}
                    />
                    <button
                      type="button"
                      onClick={() => onOpenCalendarDate(session.sessionDate)}
                      className="group flex w-full items-center justify-between gap-4 text-left"
                    >
                      <div className="min-w-0 flex-1">
                        <div className="flex flex-wrap items-baseline gap-x-2.5 gap-y-0.5">
                          <span className="font-mono text-[11px] text-[#9B9991] tabular-nums">
                            {session.sessionDate}
                          </span>
                          <span aria-hidden="true" className="text-[#6C6B64]">
                            ·
                          </span>
                          <span
                            className={`font-mono text-[11px] tabular-nums ${
                              isNone ? 'text-[#9B9991]' : 'text-[#C9F23D]'
                            }`}
                          >
                            {isNone
                              ? 'None'
                              : `${session.logs.length} ${session.logs.length === 1 ? 'album' : 'albums'}`}
                          </span>
                          {session.pendingSync && (
                            <span className="font-mono text-[10px] text-amber-300">
                              Pending sync
                            </span>
                          )}
                        </div>
                        <p className="mt-1 font-display text-[17px] font-bold text-[#F0EDE6] transition-colors group-hover:text-[#C9F23D]">
                          {formatDisplayDate(session.sessionDate, {
                            weekday: true,
                            includeYear: false,
                          })}
                        </p>
                        <p className="mt-0.5 truncate text-xs text-[#9B9991]">
                          {isNone
                            ? 'Gym visit without music'
                            : session.logs
                                .map((l) =>
                                  l.isPartial && (l.trackCompletions?.length ?? 0) > 0
                                    ? `${l.album.title} (${formatTrackRangeLabel(l.trackCompletions ?? [])})`
                                    : l.album.title,
                                )
                                .join(' / ')}
                        </p>
                      </div>

                      <div className="flex shrink-0 items-center">
                        {isNone ? (
                          <span className="flex h-11 w-11 items-center justify-center border border-[#F0EDE6]/[0.12] bg-[#121210] text-[#6C6B64]">
                            <VolumeX className="h-4 w-4" strokeWidth={1.6} />
                          </span>
                        ) : (
                          <div className="flex items-center gap-1.5">
                            {session.logs.slice(0, 3).map((log) => (
                              <div
                                key={log.id}
                                className="w-11 shrink-0 transition-transform duration-200 group-hover:-translate-y-0.5"
                              >
                                <AlbumArtwork
                                  title={log.album.title}
                                  artistName={log.album.artistName}
                                  artworkUrl={log.album.artworkUrl}
                                  releaseGroupId={log.album.musicbrainzReleaseGroupId}
                                  releaseId={log.album.musicbrainzReleaseId}
                                  size="xs"
                                />
                              </div>
                            ))}
                            {session.logs.length > 3 && (
                              <span className="pl-1 font-mono text-[11px] text-[#9B9991] tabular-nums">
                                +{session.logs.length - 3}
                              </span>
                            )}
                          </div>
                        )}
                      </div>
                    </button>
                  </li>
                );
              })}
            </ol>
          )}
        </section>

        {/* Right: Compact Editorial Calendar Matrix */}
        <section className="lg:col-span-5 lg:border-l lg:border-[#F0EDE6]/[0.12] lg:pl-10">
          <div className="mb-6 flex items-end justify-between gap-4 border-b border-[#F0EDE6]/[0.12] pb-3.5">
            <h2 className="type-display text-2xl font-bold text-[#F0EDE6] sm:text-3xl">
              {formatMonthTitle(currentYear, currentMonth)}
            </h2>
            <button
              type="button"
              onClick={() => onNavigateView('calendar')}
              className="type-condensed inline-flex min-h-[36px] items-center gap-1 text-sm font-semibold text-[#9B9991] transition-colors hover:text-[#C9F23D] whitespace-nowrap shrink-0"
            >
              <span>Full view</span>
              <ArrowUpRight className="h-4 w-4" />
            </button>
          </div>

          <div className="border-t border-l border-[#F0EDE6]/[0.1]">
            <div className="grid grid-cols-7 bg-[#121210]">
              {WEEKDAY_SHORT.map((d, i) => (
                <div
                  key={i}
                  className="border-b border-r border-[#F0EDE6]/[0.1] py-2 text-center font-mono text-[10px] text-[#6C6B64]"
                >
                  {d}
                </div>
              ))}
            </div>

            <div className="grid grid-cols-7">
              {monthGrid.map((cell) => {
                const session = sessionByDate.get(cell.dateStr);
                const hasMusic = Boolean(session && session.logs.length > 0);
                const isNone = Boolean(session && session.logs.length === 0);
                const isToday = cell.dateStr === todayStr;

                return (
                  <button
                    key={cell.dateStr}
                    type="button"
                    onClick={() =>
                      session ? onOpenCalendarDate(cell.dateStr) : onLogDate(cell.dateStr)
                    }
                    title={
                      session
                        ? hasMusic
                          ? `${cell.dateStr}: ${session.logs.length} album(s)`
                          : `${cell.dateStr}: None`
                        : `${cell.dateStr}: No visit`
                    }
                    className={`relative flex aspect-square min-h-[42px] flex-col items-center justify-center border-b border-r border-[#F0EDE6]/[0.1] font-mono text-xs tabular-nums transition-colors ${
                      !cell.inMonth
                        ? 'text-[#3B3A35] hover:bg-[#121210]'
                        : isToday
                          ? 'bg-[#1A1A17] font-bold text-[#F0EDE6] ring-1 ring-inset ring-[#C9F23D]'
                          : 'text-[#C8C5BC] hover:bg-[#1A1A17]'
                    }`}
                  >
                    <span>{cell.day}</span>
                    {hasMusic && (
                      <span
                        aria-hidden="true"
                        className="mt-1 h-[3px] w-4 bg-[#C9F23D]"
                      />
                    )}
                    {isNone && (
                      <span
                        aria-hidden="true"
                        className="mt-1 h-[3px] w-4 bg-[#6C6B64]"
                      />
                    )}
                  </button>
                );
              })}
            </div>
          </div>

          <div className="mt-4 flex flex-wrap items-center justify-between gap-3 font-mono text-[11px] text-[#9B9991]">
            <div className="flex items-center gap-4">
              <span className="inline-flex items-center gap-2">
                <span className="h-[3px] w-3.5 bg-[#C9F23D]" aria-hidden="true" />
                <span>Music</span>
              </span>
              <span className="inline-flex items-center gap-2">
                <span className="h-[3px] w-3.5 bg-[#6C6B64]" aria-hidden="true" />
                <span>None</span>
              </span>
            </div>
            <span className="text-[#F0EDE6] tabular-nums">
              {monthSummary.visits} {monthSummary.visits === 1 ? 'visit' : 'visits'} /{' '}
              {monthSummary.albumLogs} {monthSummary.albumLogs === 1 ? 'log' : 'logs'}
            </span>
          </div>
        </section>
      </div>
    </div>
  );
};
