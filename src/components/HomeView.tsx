import React, { useMemo, useState } from 'react';
import {
  ArrowRight,
  ArrowUpRight,
  Disc3,
  Pause,
  Play,
  Plus,
  VolumeX,
} from 'lucide-react';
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
import {
  AmbientSleeveBackdrop,
  CatalogMeta,
  EditorialSectionHeader,
  EmptySleeveState,
  SessionDateStamp,
  VinylPlatterStats,
  VinylProgressRing,
} from './ui/VinylPrimitives.tsx';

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
  const [featuredSpinning, setFeaturedSpinning] = useState(true);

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
        if (s.logs.length > 0) musicVisits += 1;
        else noneVisits += 1;
      }
    }
    const albumLogs = collectCompletedListenEvents(sessions).filter((e) =>
      e.sessionDate.startsWith(mk),
    ).length;
    return { visits, musicVisits, noneVisits, albumLogs };
  }, [sessions, todayStr]);

  const recentSessions = useMemo(() => sessions.slice(0, 6), [sessions]);

  const recentlyLoggedAlbums = useMemo(() => {
    const seen = new Set<string>();
    const items: Array<{ album: AlbumRecord; dateStr: string; summary: DiaryAlbumSummary | null }> =
      [];
    const summaryMap = new Map(diaryAlbums.map((d) => [d.album.musicbrainzReleaseGroupId, d]));
    for (const session of sessions) {
      for (const log of session.logs) {
        const key = log.album.musicbrainzReleaseGroupId;
        if (!seen.has(key)) {
          seen.add(key);
          items.push({
            album: log.album,
            dateStr: session.sessionDate,
            summary: summaryMap.get(key) ?? null,
          });
          if (items.length >= 10) return items;
        }
      }
    }
    return items;
  }, [sessions, diaryAlbums]);

  // Prioritize active in-progress rotation on the main gatefold stage
  const activeInProgress = stats.inProgressAlbums[0] ?? null;
  const secondaryInProgress = stats.inProgressAlbums.slice(1, 4);
  const featuredItem = activeInProgress
    ? {
        album: activeInProgress.album,
        dateStr:
          activeInProgress.progress?.inProgressSessionDates[
            activeInProgress.progress.inProgressSessionDates.length - 1
          ] ?? activeInProgress.lastLoggedDate,
        summary: activeInProgress,
        isInProgress: true,
      }
    : recentlyLoggedAlbums[0]
      ? {
          album: recentlyLoggedAlbums[0].album,
          dateStr: recentlyLoggedAlbums[0].dateStr,
          summary: recentlyLoggedAlbums[0].summary,
          isInProgress: false,
        }
      : null;

  const firstName = displayName.trim().split(/\s+/)[0] || '';
  const hasNamedUser = Boolean(firstName && firstName.toLowerCase() !== 'guest');

  const musicSharePct =
    stats.totalGymVisits > 0 ? Math.round((stats.musicVisits / stats.totalGymVisits) * 100) : 0;
  const totalRecords = diaryAlbums.length;
  const completedSharePct =
    totalRecords > 0 ? Math.round((stats.uniqueAlbums / totalRecords) * 100) : 0;

  return (
    <div className="home-flow space-y-4 sm:space-y-8 xl:space-y-10 2xl:space-y-12">
      {/* Gym-First Masthead with Original DiscLog Identity & Tagline */}
      <header className="home-masthead space-y-3 border-b border-[#F5F5F2]/[0.12] pb-4 sm:space-y-4 sm:pb-5 2xl:space-y-5 2xl:pb-6">
        <div className="flex flex-wrap items-end justify-between gap-4">
          <div className="min-w-0 max-w-3xl">
            <p className="font-mono text-[10px] uppercase tracking-[0.1em] text-[#A1A1AA] tabular-nums sm:text-[11px] sm:tracking-[0.12em]">
              <CatalogMeta
                items={[
                  <span key="d" className="text-[#F5F5F2]">
                    {formatDisplayDate(todayStr, { weekday: true })}
                  </span>,
                  <span
                    key="s"
                    className={todaySession ? 'text-[#B7F000]' : 'text-[#A1A1AA]'}
                  >
                    {todaySession
                      ? todaySession.logs.length > 0
                        ? `Attended · ${todaySession.logs.length} ${todaySession.logs.length === 1 ? 'album' : 'albums'}`
                        : 'Attended · Logged as None'
                      : 'No gym visit logged today'}
                  </span>,
                  isGuest && (
                    <button
                      key="guest"
                      type="button"
                      onClick={onOpenSettings}
                      className="text-[#B7F000] underline decoration-[#B7F000]/40 underline-offset-4 hover:text-[#C8F533]"
                    >
                      Local guest · Sign in
                    </button>
                  ),
                ]}
              />
            </p>
            <h1 className="home-headline mt-1.5 type-display text-[clamp(1.75rem,3.6vw,3.25rem)] font-medium leading-[1.03] text-[#F5F5F2] sm:mt-2.5">
              Every session has a{' '}
              <span className="type-editorial-italic text-[#B7F000]">soundtrack.</span>
            </h1>
            <p className="home-desc mt-1.5 max-w-2xl text-[12.5px] leading-snug text-[#A1A1AA] sm:mt-2.5 sm:text-[13.5px] sm:leading-relaxed 2xl:mt-3 2xl:text-[14px]">
              A personal manual ledger for the albums that soundtrack your gym sessions - plus quiet
              days logged as None. No algorithms, no streams, just cover art and attendance.
            </p>
            {hasNamedUser && (
              <p className="home-owner mt-1.5 font-mono text-[10px] uppercase tracking-[0.12em] text-[#71717A] sm:mt-2">
                Ledger owner: {firstName}
              </p>
            )}
          </div>

          <div className="flex shrink-0 items-center gap-3">
            {diaryAlbums.length > 0 && (
              <button
                type="button"
                onClick={() => onNavigateView('diary')}
                className="type-ui hidden min-h-[42px] items-center gap-1.5 rounded-[2px] border border-[#F5F5F2]/[0.16] px-4 text-xs font-medium text-[#F5F5F2] whitespace-nowrap transition-colors hover:border-[#B7F000] hover:text-[#B7F000] sm:inline-flex"
              >
                <span>Collection ({diaryAlbums.length})</span>
                <ArrowUpRight className="h-3.5 w-3.5" />
              </button>
            )}
            <button
              type="button"
              onClick={() => onLogDate(todayStr)}
              className="type-ui press-tactile hidden min-h-[44px] items-center gap-2 rounded-[2px] bg-[#B7F000] px-5 text-[13px] font-semibold text-[#090909] whitespace-nowrap transition-colors hover:bg-[#C8F533] sm:inline-flex"
            >
              <Plus className="h-4 w-4" strokeWidth={2.5} />
              <span>{todaySession ? 'Edit Today' : 'Log Visit'}</span>
            </button>
          </div>
        </div>

        {/* Today's Gym Session Strip (compact horizontal record on mobile, full strip on desktop) */}
        <div
          className={`home-today atmo-surface atmo-border rounded-[2px] border px-3 py-2 sm:flex sm:flex-row sm:items-center sm:justify-between sm:gap-4 sm:px-5 sm:py-3.5 2xl:py-4 ${
            todaySession
              ? 'flex flex-col gap-1.5'
              : 'flex items-center justify-between gap-2.5'
          }`}
        >
          <div className="flex min-w-0 flex-1 items-center gap-2.5 sm:gap-3.5">
            {todaySession && todaySession.logs.length > 0 ? (
              <div className="flex shrink-0 items-center">
                {todaySession.logs.slice(0, 2).map((log, idx) => (
                  <div
                    key={log.id}
                    className={`home-today-thumb w-10 shrink-0 sm:w-12 ${idx > 0 ? '-ml-3 ring-2 ring-[#090909] sm:-ml-4' : ''}`}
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
              </div>
            ) : (
              <span
                className={`home-today-icon flex h-9 w-9 shrink-0 items-center justify-center rounded-[2px] border sm:h-12 sm:w-12 ${
                  todaySession
                    ? 'border-[#B7F000]/40 bg-[#B7F000]/[0.08] text-[#B7F000]'
                    : 'border-[#F5F5F2]/[0.12] bg-[#090909] text-[#71717A]'
                }`}
              >
                {todaySession ? (
                  <VolumeX className="h-3.5 w-3.5 sm:h-4 sm:w-4" strokeWidth={1.8} />
                ) : (
                  <Disc3 className="h-3.5 w-3.5 sm:h-4 sm:w-4" strokeWidth={1.8} />
                )}
              </span>
            )}
            <div className="min-w-0 flex-1">
              <p className="truncate font-mono text-[9px] uppercase tracking-[0.1em] text-[#B7F000] tabular-nums sm:text-[10px] sm:tracking-[0.12em]">
                <span className="sm:hidden">
                  Today · {formatDisplayDate(todayStr, { includeYear: false })} ·{' '}
                  {!todaySession
                    ? 'Not logged'
                    : todaySession.logs.length === 0
                      ? 'None'
                      : 'Attended'}
                </span>
                <span className="hidden sm:inline">
                  Today&apos;s session · {formatDisplayDate(todayStr, { includeYear: false })}
                </span>
              </p>
              <p className="mt-0.5 truncate type-display text-[15px] font-medium leading-tight text-[#F5F5F2] sm:text-lg sm:leading-normal">
                {!todaySession ? (
                  <>
                    <span className="sm:hidden">No visit logged yet</span>
                    <span className="hidden sm:inline">
                      Not logged yet - record your visit or mark None
                    </span>
                  </>
                ) : todaySession.logs.length === 0 ? (
                  <>
                    <span className="sm:hidden">Quiet session - None</span>
                    <span className="hidden sm:inline">
                      Gym visit logged - None (quiet session)
                    </span>
                  </>
                ) : (
                  todaySession.logs.map((l) => l.album.title).join(' · ')
                )}
              </p>
              {todaySession && todaySession.logs.length > 0 && (
                <p className="truncate text-[11px] leading-tight text-[#A1A1AA] sm:text-xs">
                  {todaySession.logs
                    .map((l) =>
                      l.isPartial && (l.trackCompletions?.length ?? 0) > 0
                        ? `${l.album.artistName} (${formatTrackRangeLabel(l.trackCompletions ?? [])})`
                        : l.album.artistName,
                    )
                    .join(' · ')}
                </p>
              )}
            </div>
          </div>

          <div
            className={`flex shrink-0 items-center gap-2 sm:gap-2.5 ${
              todaySession
                ? 'justify-end border-t border-[#F5F5F2]/[0.07] pt-1.5 sm:border-t-0 sm:pt-0'
                : ''
            }`}
          >
            {todaySession && (
              <button
                type="button"
                onClick={() => onOpenCalendarDate(todayStr)}
                className="type-ui inline-flex min-h-[32px] items-center rounded-[2px] border border-[#F5F5F2]/[0.14] px-3 text-[11px] font-medium text-[#D4D4D8] whitespace-nowrap transition-colors hover:border-[#B7F000] hover:text-[#B7F000] sm:min-h-[38px] sm:px-3.5 sm:text-xs"
              >
                View Entry
              </button>
            )}
            <button
              type="button"
              onClick={() => onLogDate(todayStr)}
              className="type-ui inline-flex min-h-[32px] items-center gap-1 rounded-[2px] border border-[#B7F000] bg-[#B7F000] px-3 text-[11px] font-semibold text-[#090909] whitespace-nowrap transition-colors hover:bg-[#C8F533] sm:min-h-[38px] sm:gap-1.5 sm:border-[#B7F000]/50 sm:bg-[#B7F000]/[0.10] sm:px-3.5 sm:text-xs sm:text-[#B7F000] sm:hover:bg-[#B7F000] sm:hover:text-[#090909]"
            >
              <span>{todaySession ? 'Edit Today' : 'Log Visit'}</span>
              <ArrowRight className="h-3 w-3 sm:h-3.5 sm:w-3.5" />
            </button>
          </div>
        </div>
      </header>

      {/* Primary Asymmetric Showcase + Attendance Pulse Spread */}
      <section className="grid grid-cols-1 gap-5 xl:grid-cols-12 xl:items-stretch xl:gap-6">
        {/* Featured Gatefold Stage (Left 8 cols) */}
        <div className="atmo-surface atmo-border relative rounded-[2px] border xl:col-span-8">
          {featuredItem ? (
            <>
              <AmbientSleeveBackdrop
                artworkUrl={featuredItem.album.artworkUrl}
                releaseGroupId={featuredItem.album.musicbrainzReleaseGroupId}
                releaseId={featuredItem.album.musicbrainzReleaseId}
                className="rounded-[2px]"
              />
              <div className="home-stage-grid relative z-10 grid h-full grid-cols-1 gap-3 p-3.5 sm:p-6 md:grid-cols-12 md:items-center md:gap-7 2xl:p-7 2xl:gap-8">
                {/* Mobile Top Status & Turntable Control Row */}
                <div className="flex items-center justify-between gap-2 md:hidden">
                  <span className="truncate font-mono text-[10px] uppercase tracking-[0.12em] text-[#B7F000] tabular-nums">
                    {featuredItem.isInProgress
                      ? 'In progress · Resume spin'
                      : `Latest spin · ${formatRelativeDate(featuredItem.dateStr, todayStr)}`}
                  </span>
                  <button
                    type="button"
                    onClick={() => setFeaturedSpinning((prev) => !prev)}
                    aria-label={featuredSpinning ? 'Pause disc spin' : 'Spin disc'}
                    aria-pressed={featuredSpinning}
                    className="inline-flex h-7 shrink-0 items-center gap-1.5 rounded-[2px] border border-[#F5F5F2]/[0.14] bg-[#090909]/70 px-2 font-mono text-[10px] text-[#A1A1AA] transition-colors hover:border-[#B7F000] hover:text-[#F5F5F2]"
                  >
                    {featuredSpinning ? (
                      <Pause className="h-3 w-3 text-[#B7F000]" />
                    ) : (
                      <Play className="h-3 w-3" />
                    )}
                    <span>{featuredSpinning ? '33 RPM' : 'Paused'}</span>
                  </button>
                </div>

                {/* Large Physical Vinyl Sleeve + Spinning Disc */}
                <div className="home-stage-vinyl mx-auto w-full max-w-[244px] md:col-span-6 md:mx-0 md:max-w-[340px] xl:max-w-none">
                  <button
                    type="button"
                    onClick={() => onOpenAlbum(featuredItem.album)}
                    aria-label={`Open ${featuredItem.album.title} by ${featuredItem.album.artistName}`}
                    className="press-tactile block w-full pr-[33%] text-left focus-visible:outline-offset-4 md:pr-[32%]"
                  >
                    <VinylAlbum
                      key={featuredItem.album.musicbrainzReleaseGroupId}
                      title={featuredItem.album.title}
                      artistName={featuredItem.album.artistName}
                      artworkUrl={featuredItem.album.artworkUrl}
                      releaseGroupId={featuredItem.album.musicbrainzReleaseGroupId}
                      releaseId={featuredItem.album.musicbrainzReleaseId}
                      releaseDate={featuredItem.album.releaseDate}
                      size="xl"
                      variant="detail"
                      spinning={featuredSpinning}
                      priority
                    />
                  </button>
                </div>

                {/* Editorial Sleeve Info & Progress */}
                <div className="home-stage-info flex min-w-0 flex-col justify-between gap-3 md:col-span-6 md:gap-5">
                  <div>
                    <div className="hidden flex-wrap items-center justify-between gap-2 md:flex">
                      <span className="font-mono text-[10px] uppercase tracking-[0.14em] text-[#B7F000] tabular-nums">
                        {featuredItem.isInProgress
                          ? 'In progress · Resume spin'
                          : `Latest spin · ${formatRelativeDate(featuredItem.dateStr, todayStr)}`}
                      </span>
                      <button
                        type="button"
                        onClick={() => setFeaturedSpinning((prev) => !prev)}
                        aria-label={featuredSpinning ? 'Pause disc spin' : 'Spin disc'}
                        aria-pressed={featuredSpinning}
                        className="inline-flex h-8 items-center gap-1.5 rounded-[2px] border border-[#F5F5F2]/[0.14] bg-[#090909]/70 px-2.5 font-mono text-[10px] text-[#A1A1AA] transition-colors hover:border-[#B7F000] hover:text-[#F5F5F2]"
                      >
                        {featuredSpinning ? (
                          <Pause className="h-3 w-3 text-[#B7F000]" />
                        ) : (
                          <Play className="h-3 w-3" />
                        )}
                        <span>{featuredSpinning ? '33 RPM' : 'Paused'}</span>
                      </button>
                    </div>

                    <h2 className="home-stage-title type-display text-[clamp(1.5rem,2.8vw,2.65rem)] font-medium leading-[1.06] text-[#F5F5F2] md:mt-3">
                      {featuredItem.album.title}
                    </h2>
                    <p className="mt-0.5 type-editorial-italic text-base text-[#D4D4D8] md:mt-1.5 md:text-lg">
                      {featuredItem.album.artistName}
                    </p>
                    <p className="mt-1 font-mono text-[10.5px] text-[#A1A1AA] tabular-nums md:mt-2 md:text-[11px]">
                      <CatalogMeta
                        items={[
                          getReleaseYear(featuredItem.album.releaseDate) || null,
                          featuredItem.album.primaryType || 'Album',
                          featuredItem.summary?.album.trackCount
                            ? `${featuredItem.summary.album.trackCount} tracks`
                            : null,
                          !featuredItem.isInProgress && (featuredItem.summary?.logCount ?? 0) > 0
                            ? `Logged ×${featuredItem.summary!.logCount}`
                            : null,
                        ]}
                      />
                    </p>
                  </div>

                  {/* In-progress Track Ring Card */}
                  {featuredItem.isInProgress && featuredItem.summary?.progress && (
                    <div className="home-stage-progress flex items-center gap-3 rounded-[2px] border border-[#B7F000]/30 bg-[#090909]/70 p-2.5 backdrop-blur-xs sm:gap-4 sm:p-3.5">
                      <VinylProgressRing
                        percent={Math.max(4, featuredItem.summary.progress.percentComplete ?? 0)}
                        size={52}
                        strokeWidth={3.5}
                        label={
                          featuredItem.summary.progress.totalTracks
                            ? `${featuredItem.summary.progress.completedCount}/${featuredItem.summary.progress.totalTracks}`
                            : `${featuredItem.summary.progress.completedCount}`
                        }
                        ariaLabel={`${featuredItem.summary.progress.completedCount} tracks completed`}
                      />
                      <div className="min-w-0 flex-1 space-y-1.5">
                        <div className="flex items-baseline justify-between gap-2 font-mono text-[11px] tabular-nums">
                          <span className="text-[#F5F5F2]">
                            {featuredItem.summary.progress.remainingCount !== null
                              ? `${featuredItem.summary.progress.remainingCount} tracks left`
                              : 'Partial session'}
                          </span>
                          <span className="text-[#B7F000]">
                            {featuredItem.summary.progress.percentComplete ?? 0}%
                          </span>
                        </div>
                        <div className="h-[3px] w-full overflow-hidden rounded-full bg-[#F5F5F2]/[0.12]">
                          <div
                            className="bar-reveal h-full rounded-full bg-[#B7F000]"
                            style={{
                              width: `${Math.max(4, featuredItem.summary.progress.percentComplete ?? 0)}%`,
                            }}
                          />
                        </div>
                        {featuredItem.summary.progress.nextTrack && (
                          <p className="truncate font-mono text-[10px] text-[#A1A1AA]">
                            Up next:{' '}
                            <span className="text-[#F5F5F2]">
                              {featuredItem.summary.progress.nextTrack.trackNumber}.{' '}
                              {featuredItem.summary.progress.nextTrack.title || 'Next track'}
                            </span>
                          </p>
                        )}
                      </div>
                    </div>
                  )}

                  <div className="flex flex-wrap items-center gap-3 pt-0.5 md:pt-1">
                    <button
                      type="button"
                      onClick={() => onOpenAlbum(featuredItem.album)}
                      className="type-ui press-tactile inline-flex min-h-[40px] items-center gap-2 rounded-[2px] bg-[#F5F5F2] px-4 text-[12.5px] font-semibold text-[#090909] transition-colors hover:bg-[#B7F000] sm:min-h-[44px] sm:px-5 sm:text-[13px]"
                    >
                      {featuredItem.isInProgress ? (
                        <>
                          <Play className="h-3.5 w-3.5 fill-current" />
                          <span>Resume Listening</span>
                        </>
                      ) : (
                        <>
                          <Disc3 className="h-4 w-4" />
                          <span>View Album</span>
                        </>
                      )}
                    </button>
                    <button
                      type="button"
                      onClick={() => onOpenCalendarDate(featuredItem.dateStr)}
                      className="type-ui inline-flex min-h-[40px] items-center gap-1.5 px-1.5 text-xs font-medium text-[#D4D4D8] underline decoration-[#F5F5F2]/25 underline-offset-4 transition-colors hover:text-[#B7F000] hover:decoration-[#B7F000] sm:min-h-[44px] sm:px-2"
                    >
                      <span>View journal entry</span>
                      <ArrowRight className="h-3.5 w-3.5" />
                    </button>
                  </div>
                </div>
              </div>
            </>
          ) : (
            <div className="flex h-full min-h-[340px] flex-col items-center justify-center p-8 text-center">
              <svg
                viewBox="0 0 180 180"
                className="mb-6 h-32 w-32 text-[#F5F5F2]/16 sm:h-40 sm:w-40"
                fill="none"
                aria-hidden="true"
              >
                <circle cx="90" cy="90" r="82" stroke="currentColor" strokeWidth="1" />
                <circle cx="90" cy="90" r="68" stroke="currentColor" strokeWidth="0.75" />
                <circle cx="90" cy="90" r="54" stroke="currentColor" strokeWidth="0.75" />
                <circle cx="90" cy="90" r="40" stroke="currentColor" strokeWidth="0.75" />
                <circle cx="90" cy="90" r="22" stroke="#B7F000" strokeOpacity="0.8" strokeWidth="1.25" />
                <circle cx="90" cy="90" r="4.5" fill="#B7F000" />
              </svg>
              <h2 className="type-display text-2xl font-medium text-[#F5F5F2] sm:text-3xl">
                The turntable is waiting
              </h2>
              <p className="mt-2 max-w-md text-sm leading-relaxed text-[#A1A1AA]">
                Search your first record to start building a physical vinyl shelf and track-by-track
                listening journal.
              </p>
              <button
                type="button"
                onClick={() => onLogDate(todayStr)}
                className="type-ui mt-6 inline-flex min-h-[46px] items-center gap-2 rounded-[2px] bg-[#B7F000] px-6 text-sm font-semibold text-[#090909] transition-colors hover:bg-[#C8F533]"
              >
                <Plus className="h-4 w-4" strokeWidth={2.5} />
                <span>Log your first session</span>
              </button>
            </div>
          )}
        </div>

        {/* Right Column: Attendance & Listening Pulse Dial (4 cols) */}
        <aside className="home-pulse atmo-surface atmo-border flex flex-col justify-between gap-5 rounded-[2px] border p-5 xl:col-span-4 xl:p-5 2xl:gap-6 2xl:p-6">
          <div className="home-pulse-head flex items-center justify-between border-b border-[#F5F5F2]/[0.09] pb-3.5">
            <span className="font-mono text-[10px] uppercase tracking-[0.14em] text-[#A1A1AA]">
              Attendance &amp; Pulse
            </span>
            <button
              type="button"
              onClick={() => onNavigateView('stats')}
              className="font-mono text-[10px] text-[#B7F000] transition-colors hover:text-[#C8F533]"
            >
              Statistics →
            </button>
          </div>

          <div className="flex flex-wrap items-center gap-4 sm:flex-nowrap 2xl:gap-5">
            <VinylPlatterStats
              musicPct={musicSharePct}
              repeatPct={stats.repeatStats.repeatRatePercent}
              completionRatioPct={completedSharePct}
              size={132}
              className="home-pulse-dial"
              centerLabel={`${musicSharePct}%`}
              centerSublabel="Music"
              ariaLabel={`${musicSharePct} percent of visits with music`}
            />
            <div className="min-w-[128px] flex-1 space-y-2.5">
              <div>
                <p className="font-mono text-[10px] uppercase tracking-[0.1em] text-[#A1A1AA]">
                  Current streak
                </p>
                <p className="home-pulse-streak mt-0.5 type-display text-4xl font-medium leading-none text-[#B7F000] tabular-nums">
                  {stats.currentStreak}
                  <span className="ml-1.5 font-mono text-[11px] font-normal text-[#A1A1AA]">
                    {stats.currentStreak === 1 ? 'day' : 'days'}
                  </span>
                </p>
              </div>
              <div className="space-y-1 border-t border-[#F5F5F2]/[0.08] pt-2.5 font-mono text-[10px] text-[#A1A1AA] tabular-nums">
                <p className="flex items-center justify-between">
                  <span className="inline-flex items-center gap-1.5">
                    <span className="h-1.5 w-1.5 rounded-full bg-[#B7F000]" aria-hidden="true" />
                    Music ratio
                  </span>
                  <span className="text-[#F5F5F2]">{musicSharePct}%</span>
                </p>
                <p className="flex items-center justify-between">
                  <span className="inline-flex items-center gap-1.5">
                    <span className="h-1.5 w-1.5 rounded-full bg-[#F5F5F2]" aria-hidden="true" />
                    Repeat rate
                  </span>
                  <span className="text-[#F5F5F2]">{stats.repeatStats.repeatRatePercent}%</span>
                </p>
                <p className="flex items-center justify-between">
                  <span className="inline-flex items-center gap-1.5">
                    <span
                      className="h-1.5 w-1.5 rounded-full"
                      style={{ backgroundColor: 'var(--atmo-accent, #A1A1AA)' }}
                      aria-hidden="true"
                    />
                    Completed
                  </span>
                  <span className="text-[#F5F5F2]">{completedSharePct}%</span>
                </p>
              </div>
            </div>
          </div>

          <div className="home-pulse-metrics grid grid-cols-2 gap-x-5 gap-y-3 border-t border-[#F5F5F2]/[0.09] pt-4 sm:grid-cols-3 xl:grid-cols-2">
            {[
              { label: 'Gym visits', value: stats.totalGymVisits },
              { label: 'Album logs', value: stats.totalAlbumLogs },
              { label: 'Unique albums', value: stats.uniqueAlbums },
              { label: 'Unique artists', value: stats.uniqueArtists },
              { label: 'Current streak', value: `${stats.currentStreak}d` },
              { label: 'Longest streak', value: `${stats.longestStreak}d` },
            ].map((m) => (
              <div key={m.label}>
                <p className="font-mono text-[9px] uppercase tracking-[0.08em] text-[#71717A] whitespace-nowrap">
                  {m.label}
                </p>
                <p className="home-pulse-value mt-1 type-display text-xl font-medium leading-none text-[#F5F5F2] tabular-nums">
                  {m.value}
                </p>
              </div>
            ))}
          </div>
        </aside>
      </section>

      {/* Secondary In-Progress Queue (only shown when > 1 unfinished albums exist) */}
      {secondaryInProgress.length > 0 && (
        <section aria-label="Also in progress">
          <div className="mb-4 flex items-baseline justify-between">
            <p className="font-mono text-[10px] uppercase tracking-[0.14em] text-[#A1A1AA]">
              Also in progress ({secondaryInProgress.length})
            </p>
            <button
              type="button"
              onClick={() => onNavigateView('diary')}
              className="font-mono text-[10px] text-[#A1A1AA] hover:text-[#B7F000]"
            >
              View all in crate →
            </button>
          </div>
          <div className="grid grid-cols-1 gap-3.5 md:grid-cols-2 xl:grid-cols-3">
            {secondaryInProgress.map((item) => {
              const prog = item.progress;
              return (
                <button
                  key={item.album.musicbrainzReleaseGroupId}
                  type="button"
                  onClick={() => onOpenAlbum(item.album)}
                  className="group flex items-center gap-4 rounded-[2px] border border-[#F5F5F2]/[0.11] bg-[#131313] p-3.5 text-left transition-colors hover:border-[#B7F000]/55"
                >
                  <div className="w-14 shrink-0">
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
                    <p className="truncate type-display text-base font-medium text-[#F5F5F2] transition-colors group-hover:text-[#B7F000]">
                      {item.album.title}
                    </p>
                    <p className="truncate text-xs text-[#A1A1AA]">{item.album.artistName}</p>
                    {prog?.nextTrack && (
                      <p className="mt-1 truncate font-mono text-[10px] text-[#B7F000]">
                        Next: {prog.nextTrack.trackNumber}. {prog.nextTrack.title || 'Next track'}
                      </p>
                    )}
                  </div>
                  <VinylProgressRing
                    percent={Math.max(4, prog?.percentComplete ?? 0)}
                    size={46}
                    strokeWidth={3}
                    label={
                      prog?.totalTracks
                        ? `${prog.completedCount}/${prog.totalTracks}`
                        : `${prog?.completedCount ?? 0}`
                    }
                    ariaLabel={`${prog?.completedCount ?? 0} tracks completed`}
                  />
                </button>
              );
            })}
          </div>
        </section>
      )}

      {/* Recent Gym Visits Timeline + Monthly Calendar (prioritized above collection shelf) */}
      <div className="grid grid-cols-1 gap-8 lg:grid-cols-12 lg:gap-6 xl:gap-10">
        {/* Left: Recent Gym Visits Timeline */}
        <section className="lg:col-span-7">
          <EditorialSectionHeader
            kicker="Attendance log"
            title="Recent gym visits"
            className="mb-4"
            aside={
              sessions.length > 0 && (
                <button
                  type="button"
                  onClick={() => onNavigateView('calendar')}
                  className="type-ui inline-flex min-h-[36px] shrink-0 items-center gap-1 text-sm font-medium text-[#A1A1AA] whitespace-nowrap transition-colors hover:text-[#B7F000]"
                >
                  <span>Full journal</span>
                  <ArrowUpRight className="h-4 w-4" />
                </button>
              )
            }
          />

          {recentSessions.length === 0 ? (
            <EmptySleeveState
              compact
              title="No sessions logged"
              description="Each gym visit creates a dated entry showing full albums, partial track runs, or quiet None days."
            />
          ) : (
            <ol className="divide-y divide-[#F5F5F2]/[0.08]">
              {recentSessions.map((session) => {
                const isNone = session.logs.length === 0;
                const hasPartial = session.logs.some((l) => l.isPartial);
                return (
                  <li key={session.sessionDate}>
                    <button
                      type="button"
                      onClick={() => onOpenCalendarDate(session.sessionDate)}
                      className="group flex w-full items-center gap-4 py-4 text-left transition-colors hover:bg-[#131313] sm:-mx-3 sm:px-3"
                    >
                      <SessionDateStamp
                        dateStr={session.sessionDate}
                        tone={isNone ? 'muted' : hasPartial ? 'accent' : 'neutral'}
                      />

                      {!isNone ? (
                        <div className="flex shrink-0 items-center">
                          {session.logs.slice(0, 2).map((log, idx) => (
                            <div
                              key={log.id}
                              className={`w-12 shrink-0 transition-transform duration-200 group-hover:-translate-y-0.5 ${
                                idx > 0 ? '-ml-4 ring-2 ring-[#090909]' : ''
                              }`}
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
                        </div>
                      ) : (
                        <span className="flex h-12 w-12 shrink-0 items-center justify-center rounded-[2px] border border-[#F5F5F2]/[0.10] bg-[#131313] text-[#71717A]">
                          <VolumeX className="h-4 w-4" strokeWidth={1.6} />
                        </span>
                      )}

                      <div className="min-w-0 flex-1">
                        <p className="font-mono text-[10px] uppercase tracking-[0.09em] tabular-nums">
                          <span className={isNone ? 'text-[#71717A]' : 'text-[#B7F000]'}>
                            {isNone
                              ? 'None · Quiet visit'
                              : hasPartial
                                ? `Partial · ${session.logs.length} ${session.logs.length === 1 ? 'album' : 'albums'}`
                                : `Completed · ${session.logs.length} ${session.logs.length === 1 ? 'album' : 'albums'}`}
                          </span>
                          {session.pendingSync && (
                            <span className="text-[#EAB308]"> · Pending sync</span>
                          )}
                        </p>
                        <p className="mt-1 truncate type-display text-[17px] font-medium text-[#F5F5F2] transition-colors group-hover:text-[#B7F000]">
                          {isNone
                            ? 'Gym visit without music'
                            : session.logs.map((l) => l.album.title).join(' · ')}
                        </p>
                        {!isNone && (
                          <p className="mt-0.5 truncate text-xs text-[#A1A1AA]">
                            {session.logs
                              .map((l) =>
                                l.isPartial && (l.trackCompletions?.length ?? 0) > 0
                                  ? `${l.album.artistName} (${formatTrackRangeLabel(l.trackCompletions ?? [])})`
                                  : l.album.artistName,
                              )
                              .join(' · ')}
                          </p>
                        )}
                      </div>

                      <ArrowUpRight className="h-4 w-4 shrink-0 text-[#52525B] transition-all group-hover:translate-x-0.5 group-hover:-translate-y-0.5 group-hover:text-[#B7F000]" />
                    </button>
                  </li>
                );
              })}
            </ol>
          )}
        </section>

        {/* Right: Monthly Snapshot + Heavy Rotation Trio */}
        <aside className="space-y-8 lg:col-span-5">
          {/* Monthly Matrix */}
          <section className="atmo-surface rounded-[2px] border border-[#F5F5F2]/[0.11] p-5">
            <div className="mb-4 flex items-end justify-between gap-3">
              <div>
                <p className="font-mono text-[10px] uppercase tracking-[0.14em] text-[#71717A]">
                  Monthly attendance
                </p>
                <h2 className="mt-0.5 type-display text-2xl font-medium text-[#F5F5F2]">
                  {formatMonthTitle(currentYear, currentMonth)}
                </h2>
              </div>
              <button
                type="button"
                onClick={() => onNavigateView('calendar')}
                className="font-mono text-[10px] text-[#A1A1AA] transition-colors hover:text-[#B7F000]"
              >
                Open →
              </button>
            </div>

            <div className="grid grid-cols-7 border-b border-[#F5F5F2]/[0.09] pb-1.5">
              {WEEKDAY_SHORT.map((d, i) => (
                <div key={i} className="text-center font-mono text-[10px] text-[#71717A]">
                  {d}
                </div>
              ))}
            </div>

            <div className="mt-1 grid grid-cols-7 gap-1">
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
                    className={`relative flex aspect-square min-h-[34px] flex-col items-center justify-center rounded-[2px] font-mono text-[11px] tabular-nums transition-colors sm:min-h-[38px] ${
                      !cell.inMonth
                        ? 'text-[#3F3F46] hover:bg-[#1A1A1A]'
                        : isToday
                          ? 'bg-[#B7F000]/18 font-bold text-[#F5F5F2] ring-1 ring-inset ring-[#B7F000]'
                          : hasMusic
                            ? 'bg-[#F5F5F2]/[0.05] text-[#F5F5F2] hover:bg-[#B7F000]/18'
                            : 'text-[#A1A1AA] hover:bg-[#1A1A1A]'
                    }`}
                  >
                    <span>{cell.day}</span>
                    {hasMusic && (
                      <span
                        aria-hidden="true"
                        className="mt-0.5 h-1.5 w-1.5 rounded-full bg-[#B7F000]"
                      />
                    )}
                    {isNone && (
                      <span
                        aria-hidden="true"
                        className="mt-0.5 h-1.5 w-1.5 rounded-full border border-[#A1A1AA]"
                      />
                    )}
                  </button>
                );
              })}
            </div>

            <div className="mt-4 flex flex-wrap items-center justify-between gap-2 border-t border-[#F5F5F2]/[0.08] pt-3 font-mono text-[10px] text-[#A1A1AA] tabular-nums">
              <span className="inline-flex items-center gap-3">
                <span className="inline-flex items-center gap-1.5">
                  <span className="h-1.5 w-1.5 rounded-full bg-[#B7F000]" aria-hidden="true" />
                  Music
                </span>
                <span className="inline-flex items-center gap-1.5">
                  <span
                    className="h-1.5 w-1.5 rounded-full border border-[#A1A1AA]"
                    aria-hidden="true"
                  />
                  None
                </span>
              </span>
              <span className="text-[#F5F5F2]">
                {monthSummary.visits} visits · {monthSummary.albumLogs} logs
              </span>
            </div>
          </section>

          {/* Heavy Rotation Top 3 Sleeves */}
          {stats.topAlbums.length > 0 && (
            <section className="atmo-surface rounded-[2px] border border-[#F5F5F2]/[0.11] p-5">
              <div className="mb-4 flex items-end justify-between gap-3">
                <div>
                  <p className="font-mono text-[10px] uppercase tracking-[0.14em] text-[#71717A]">
                    Heavy rotation
                  </p>
                  <h2 className="mt-0.5 type-display text-2xl font-medium text-[#F5F5F2]">
                    Most played
                  </h2>
                </div>
                <button
                  type="button"
                  onClick={() => onNavigateView('stats')}
                  className="font-mono text-[10px] text-[#A1A1AA] transition-colors hover:text-[#B7F000]"
                >
                  All rankings →
                </button>
              </div>
              <div className="grid grid-cols-3 gap-3.5">
                {stats.topAlbums.slice(0, 3).map((item, idx) => (
                  <button
                    key={item.album.musicbrainzReleaseGroupId}
                    type="button"
                    onClick={() => onOpenAlbum(item.album)}
                    className="group text-left"
                  >
                    <AlbumArtwork
                      title={item.album.title}
                      artistName={item.album.artistName}
                      artworkUrl={item.album.artworkUrl}
                      releaseGroupId={item.album.musicbrainzReleaseGroupId}
                      releaseId={item.album.musicbrainzReleaseId}
                      size="sm"
                      className="transition-transform duration-200 group-hover:-translate-y-0.5"
                    />
                    <p className="mt-2 font-mono text-[9px] text-[#B7F000] tabular-nums">
                      0{idx + 1} · ×{item.logCount}
                    </p>
                    <p className="truncate type-display text-[13px] font-medium text-[#F5F5F2] transition-colors group-hover:text-[#B7F000]">
                      {item.album.title}
                    </p>
                  </button>
                ))}
              </div>
            </section>
          )}
        </aside>
      </div>

      {/* Secondary Horizontal Record Rack - Collection Shelf */}
      <section className="crate-shelf-surface">
        <EditorialSectionHeader
          kicker="Recently played soundtracks"
          title="Off the rack"
          className="mb-6"
          aside={
            diaryAlbums.length > 0 && (
              <button
                type="button"
                onClick={() => onNavigateView('diary')}
                className="type-ui inline-flex min-h-[36px] shrink-0 items-center gap-1 text-sm font-medium text-[#A1A1AA] whitespace-nowrap transition-colors hover:text-[#B7F000]"
              >
                <span>Open collection ({diaryAlbums.length})</span>
                <ArrowUpRight className="h-4 w-4" />
              </button>
            )
          }
        />

        {recentlyLoggedAlbums.length === 0 ? (
          <EmptySleeveState
            compact
            title="No sleeves on the rack yet"
            description="Albums you log during workouts will sit here as playable record sleeves."
          />
        ) : (
          <div className="rack-scroll flex snap-x snap-mandatory gap-5 overflow-x-auto pb-4 lg:gap-7">
            {recentlyLoggedAlbums.map(({ album, dateStr, summary }, index) => {
              const year = getReleaseYear(album.releaseDate);
              const isRevealed = revealedId === album.musicbrainzReleaseGroupId;
              const isInProgress = summary?.progress?.status === 'in_progress';
              return (
                <article
                  key={album.musicbrainzReleaseGroupId}
                  style={{ animationDelay: `${Math.min(index * 45, 280)}ms` }}
                  className={`vinyl-card sleeve-settle group flex w-[186px] shrink-0 snap-start flex-col sm:w-[214px] lg:w-[228px] ${
                    isRevealed ? 'vinyl-card--revealed' : ''
                  }`}
                >
                  <button
                    type="button"
                    onClick={() => onOpenAlbum(album)}
                    aria-label={`Open ${album.title} by ${album.artistName}`}
                    className="press-tactile block w-full pr-[24%] text-left focus-visible:outline-offset-4"
                  >
                    <VinylAlbum
                      title={album.title}
                      artistName={album.artistName}
                      artworkUrl={album.artworkUrl}
                      releaseGroupId={album.musicbrainzReleaseGroupId}
                      releaseId={album.musicbrainzReleaseId}
                      releaseDate={album.releaseDate}
                      size="lg"
                      revealed={isRevealed}
                    />
                  </button>

                  {isInProgress && summary?.progress && (
                    <div className="mt-3 h-[2px] w-[76%] overflow-hidden rounded-full bg-[#F5F5F2]/[0.10]">
                      <div
                        className="h-full rounded-full bg-[#B7F000]"
                        style={{
                          width: `${Math.max(6, summary.progress.percentComplete ?? 0)}%`,
                        }}
                      />
                    </div>
                  )}

                  <div className="mt-2.5 flex items-start justify-between gap-1 pt-1">
                    <button
                      type="button"
                      onClick={() => onOpenAlbum(album)}
                      className="min-w-0 flex-1 text-left"
                    >
                      <p className="font-mono text-[10px] text-[#71717A] tabular-nums">
                        {String(index + 1).padStart(2, '0')} ·{' '}
                        {isInProgress && summary?.progress ? (
                          <span className="text-[#B7F000]">
                            {summary.progress.totalTracks
                              ? `${summary.progress.completedCount}/${summary.progress.totalTracks} trk`
                              : `${summary.progress.completedCount} trk`}
                          </span>
                        ) : (
                          <span>{formatRelativeDate(dateStr, todayStr)}</span>
                        )}
                      </p>
                      <p className="mt-0.5 truncate type-display text-[17px] font-medium leading-snug text-[#F5F5F2] transition-colors group-hover:text-[#B7F000]">
                        {album.title}
                      </p>
                      <p className="truncate text-xs text-[#A1A1AA]">
                        {album.artistName}
                        {year ? ` · ${year}` : ''}
                      </p>
                    </button>
                    <VinylToggleButton
                      albumTitle={album.title}
                      revealed={isRevealed}
                      onToggle={() => toggleVinyl(album.musicbrainzReleaseGroupId)}
                      className="-mr-2 -mt-1"
                    />
                  </div>
                </article>
              );
            })}
          </div>
        )}
      </section>
    </div>
  );
};
