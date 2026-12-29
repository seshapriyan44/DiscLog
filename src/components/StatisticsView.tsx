import React, { useEffect, useMemo, useState } from 'react';
import type { AlbumRecord } from '../types.ts';
import type { AlbumLogStats } from '../lib/stats.ts';
import { formatDisplayDate, formatMonthKeyShort } from '../lib/date.ts';
import {
  markStatsCountedOnce,
  shouldAnimateStatsNow,
  useCountUp,
} from '../hooks/useCountUpOnce.ts';
import { AlbumArtwork } from './AlbumArtwork.tsx';
import { VinylAlbum } from './VinylAlbum.tsx';
import {
  AmbientSleeveBackdrop,
  EditorialSectionHeader,
  EmptySleeveState,
  VinylPlatterStats,
} from './ui/VinylPrimitives.tsx';

interface StatisticsViewProps {
  stats: AlbumLogStats;
  onOpenAlbum: (album: AlbumRecord) => void;
}

export const StatisticsView: React.FC<StatisticsViewProps> = ({ stats, onOpenAlbum }) => {
  const [hoveredMonthKey, setHoveredMonthKey] = useState<string | null>(null);
  const [hoveredAlbumMonthKey, setHoveredAlbumMonthKey] = useState<string | null>(null);

  const monthlyChronological = useMemo(
    () => [...stats.monthly].slice(0, 12).reverse(),
    [stats.monthly],
  );

  const maxMonthlyVisits = Math.max(1, ...monthlyChronological.map((m) => m.visits));
  const maxMonthlyAlbums = Math.max(1, ...monthlyChronological.map((m) => m.albumLogs));
  const maxAlbumLogs = Math.max(1, ...stats.topAlbums.map((a) => a.logCount));
  const maxArtistLogs = Math.max(1, ...stats.topArtists.map((a) => a.logCount));
  const hasAnyData = stats.totalGymVisits > 0;
  const [animateStats] = useState(() => hasAnyData && shouldAnimateStatsNow());

  useEffect(() => {
    if (animateStats) {
      markStatsCountedOnce();
    }
  }, [animateStats]);

  const displayedVisits = useCountUp(stats.totalGymVisits, animateStats, 620);
  const displayedLogs = useCountUp(stats.totalAlbumLogs, animateStats, 680);
  const displayedCurrentStreak = useCountUp(stats.currentStreak, animateStats, 580);
  const displayedLongestStreak = useCountUp(stats.longestStreak, animateStats, 640);
  const displayedUniqueAlbums = useCountUp(stats.uniqueAlbums, animateStats, 600);
  const displayedUniqueArtists = useCountUp(stats.uniqueArtists, animateStats, 600);

  const musicPct =
    stats.totalGymVisits > 0 ? Math.round((stats.musicVisits / stats.totalGymVisits) * 100) : 0;
  const totalTrackedAlbums = stats.uniqueAlbums + stats.inProgressAlbumsCount;
  const completionRatioPct =
    totalTrackedAlbums > 0 ? Math.round((stats.uniqueAlbums / totalTrackedAlbums) * 100) : 0;

  const topRecord = stats.topAlbums[0] ?? null;
  const podiumAlbums = stats.topAlbums.slice(0, 3);
  const runnerUpAlbums = stats.topAlbums.slice(3, 10);

  // Map each top artist to their lead real album sleeve from stats.topAlbums
  const artistLeadAlbumMap = useMemo(() => {
    const map = new Map<string, AlbumRecord>();
    for (const item of stats.topAlbums) {
      const key = item.album.artistName.trim().toLowerCase();
      if (!map.has(key)) {
        map.set(key, item.album);
      }
    }
    return map;
  }, [stats.topAlbums]);

  const activeHoveredVisitMonth =
    monthlyChronological.find((m) => m.monthKey === hoveredMonthKey) ?? null;
  const activeHoveredAlbumMonth =
    monthlyChronological.find((m) => m.monthKey === hoveredAlbumMonthKey) ?? null;

  return (
    <div className="space-y-9 lg:space-y-12 2xl:space-y-16">
      <header className="flex flex-wrap items-end justify-between gap-4 border-b border-[#F5F5F2]/[0.12] pb-5 2xl:pb-6">
        <div>
          <p className="font-mono text-[10px] uppercase tracking-[0.14em] text-[#B7F000]">
            Archive ledger · Edition stats
          </p>
          <h1 className="mt-1.5 type-display text-[clamp(2rem,4.2vw,4rem)] font-medium leading-[0.98] text-[#F5F5F2]">
            Listening <span className="type-editorial-italic text-[#B7F000]">Statistics</span>
          </h1>
        </div>
        <p className="max-w-md text-xs leading-relaxed text-[#A1A1AA]">
          Totals, streaks, and repeat listening calculated directly from your logged visits. None
          and partial sessions count toward attendance; completed albums count toward album logs.
        </p>
      </header>

      {!hasAnyData ? (
        <EmptySleeveState
          title="No data recorded yet"
          description="Start logging gym visits to reveal your attendance streaks, monthly rhythm, and most played records."
        />
      ) : (
        <>
          {/* Magazine Cover Spread: Giant Figures + 3-Ring LP Dial + #1 Featured Record */}
          <section
            aria-label="Core listening overview"
            className="atmo-surface atmo-border relative overflow-hidden rounded-[2px] border p-6 sm:p-8"
          >
            {topRecord && (
              <AmbientSleeveBackdrop
                artworkUrl={topRecord.album.artworkUrl}
                releaseGroupId={topRecord.album.musicbrainzReleaseGroupId}
                releaseId={topRecord.album.musicbrainzReleaseId}
              />
            )}

            <div className="relative grid grid-cols-1 gap-8 md:grid-cols-2 xl:grid-cols-12 xl:items-center xl:gap-6 2xl:gap-9">
              {/* Left: Monumental Typographic Figures */}
              <div className="min-w-0 space-y-6 xl:col-span-5 xl:space-y-7">
                <div>
                  <p className="font-mono text-[10px] uppercase tracking-[0.14em] text-[#B7F000]">
                    Total gym visits
                  </p>
                  <p className="mt-1 type-display text-[clamp(3.25rem,6.5vw,6.25rem)] font-medium leading-[0.88] text-[#F5F5F2] tabular-nums">
                    {displayedVisits}
                  </p>
                </div>

                <div className="grid grid-cols-3 gap-4 border-t border-[#F5F5F2]/[0.12] pt-5">
                  <div>
                    <p className="font-mono text-[9px] uppercase tracking-[0.1em] text-[#A1A1AA]">
                      Album logs
                    </p>
                    <p className="mt-1 type-display text-3xl font-medium text-[#F5F5F2] tabular-nums">
                      {displayedLogs}
                    </p>
                  </div>
                  <div className="border-l border-[#F5F5F2]/[0.10] pl-4">
                    <p className="font-mono text-[9px] uppercase tracking-[0.1em] text-[#A1A1AA]">
                      Current streak
                    </p>
                    <p className="mt-1 type-display text-3xl font-medium text-[#B7F000] tabular-nums">
                      {displayedCurrentStreak}
                      <span className="ml-1 font-mono text-[10px] text-[#A1A1AA]">d</span>
                    </p>
                    {stats.currentStreakStart && stats.currentStreakEnd && (
                      <p className="mt-1 font-mono text-[9px] text-[#71717A] tabular-nums">
                        {formatDisplayDate(stats.currentStreakStart, { includeYear: false })}–
                        {formatDisplayDate(stats.currentStreakEnd, { includeYear: false })}
                      </p>
                    )}
                  </div>
                  <div className="border-l border-[#F5F5F2]/[0.10] pl-4">
                    <p className="font-mono text-[9px] uppercase tracking-[0.1em] text-[#A1A1AA]">
                      Longest
                    </p>
                    <p className="mt-1 type-display text-3xl font-medium text-[#F5F5F2] tabular-nums">
                      {displayedLongestStreak}
                      <span className="ml-1 font-mono text-[10px] text-[#A1A1AA]">d</span>
                    </p>
                    {stats.longestStreakStart && stats.longestStreakEnd && (
                      <p className="mt-1 font-mono text-[9px] text-[#71717A] tabular-nums">
                        {formatDisplayDate(stats.longestStreakStart, { includeYear: false })}–
                        {formatDisplayDate(stats.longestStreakEnd, { includeYear: false })}
                      </p>
                    )}
                  </div>
                </div>
              </div>

              {/* Center: Concentric LP Groove Dial */}
              <div className="flex min-w-0 flex-col items-center gap-4 xl:col-span-3 xl:border-x xl:border-[#F5F5F2]/[0.10] xl:px-4 2xl:px-5">
                <VinylPlatterStats
                  musicPct={musicPct}
                  repeatPct={stats.repeatStats.repeatRatePercent}
                  completionRatioPct={completionRatioPct}
                  size={186}
                  className="max-w-[164px] 2xl:max-w-none"
                  centerLabel={`${musicPct}%`}
                  centerSublabel="Music ratio"
                  ariaLabel={`${musicPct}% visits with music, ${stats.repeatStats.repeatRatePercent}% repeat rate, ${completionRatioPct}% album completion ratio`}
                />
                <div className="grid w-full max-w-[220px] grid-cols-3 gap-2 text-center font-mono text-[10px] tabular-nums">
                  <div>
                    <span className="inline-block h-1.5 w-3 rounded-full bg-[#B7F000]" />
                    <p className="mt-0.5 text-[#F5F5F2]">{musicPct}%</p>
                    <p className="text-[8px] uppercase tracking-[0.06em] text-[#8B8B93]">Music</p>
                  </div>
                  <div>
                    <span className="inline-block h-1.5 w-3 rounded-full bg-[#F5F5F2]" />
                    <p className="mt-0.5 text-[#F5F5F2]">{stats.repeatStats.repeatRatePercent}%</p>
                    <p className="text-[8px] uppercase tracking-[0.06em] text-[#8B8B93]">Repeat</p>
                  </div>
                  <div>
                    <span
                      className="inline-block h-1.5 w-3 rounded-full"
                      style={{ backgroundColor: 'var(--atmo-accent, #A1A1AA)' }}
                    />
                    <p className="mt-0.5 text-[#F5F5F2]">{completionRatioPct}%</p>
                    <p className="text-[8px] uppercase tracking-[0.06em] text-[#8B8B93]">Done</p>
                  </div>
                </div>
              </div>

              {/* Right: #1 Most Played Featured Vinyl */}
              <div className="min-w-0 md:col-span-2 xl:col-span-4 xl:pl-2">
                {topRecord ? (
                  <button
                    type="button"
                    onClick={() => onOpenAlbum(topRecord.album)}
                    className="vinyl-card group flex w-full flex-col items-start gap-4 text-left sm:flex-row sm:items-center xl:flex-col xl:items-start"
                  >
                    <p className="font-mono text-[10px] uppercase tracking-[0.14em] text-[#B7F000] tabular-nums">
                      #01 Heavy rotation · ×{topRecord.logCount}
                    </p>
                    <div className="w-44 shrink-0 pr-[28%] sm:w-48 xl:w-48 2xl:w-52">
                      <VinylAlbum
                        key={topRecord.album.musicbrainzReleaseGroupId}
                        title={topRecord.album.title}
                        artistName={topRecord.album.artistName}
                        artworkUrl={topRecord.album.artworkUrl}
                        releaseGroupId={topRecord.album.musicbrainzReleaseGroupId}
                        releaseId={topRecord.album.musicbrainzReleaseId}
                        size="md"
                        variant="card"
                        revealed={false}
                        spinning
                      />
                    </div>
                    <div className="min-w-0">
                      <p className="type-display text-2xl font-medium leading-tight text-[#F5F5F2] transition-colors group-hover:text-[#B7F000]">
                        {topRecord.album.title}
                      </p>
                      <p className="mt-0.5 text-sm text-[#D4D4D8]">
                        {topRecord.album.artistName}
                      </p>
                    </div>
                  </button>
                ) : (
                  <p className="text-sm text-[#A1A1AA]">No completed albums yet.</p>
                )}
              </div>
            </div>
          </section>

          {/* Editorial Habit Figures (whitespace + single bottom hairline, zero boxed columns) */}
          <section className="grid grid-cols-2 gap-x-6 gap-y-6 border-b border-[#F5F5F2]/[0.12] pb-8 sm:grid-cols-3 xl:grid-cols-6 xl:gap-x-8 xl:gap-y-7 2xl:pb-9">
            {[
              { label: 'Unique albums', value: displayedUniqueAlbums, note: 'Completed records' },
              { label: 'Unique artists', value: displayedUniqueArtists, note: 'Distinct creators' },
              {
                label: 'In progress',
                value: stats.inProgressAlbumsCount,
                note:
                  stats.partialSessionCount > 0
                    ? `${stats.totalTracksLogged} tracks logged`
                    : 'All finished',
              },
              {
                label: 'Repeat rate',
                value: `${stats.repeatStats.repeatRatePercent}%`,
                note: `${stats.repeatStats.albumsLoggedMultiple} spun 2+ times`,
              },
              {
                label: 'Avg logs / LP',
                value: stats.repeatStats.avgLogsPerUniqueAlbum,
                note: `${stats.repeatStats.totalRepeatLogs} repeat logs`,
              },
              {
                label: 'Albums / visit',
                value: stats.repeatStats.avgAlbumsPerMusicVisit,
                note: `${stats.musicVisits} music visits`,
              },
            ].map((item) => (
              <div key={item.label}>
                <p className="font-mono text-[10px] uppercase tracking-[0.1em] text-[#A1A1AA]">
                  {item.label}
                </p>
                <p className="mt-1.5 type-display text-4xl font-medium leading-none text-[#F5F5F2] tabular-nums">
                  {item.value}
                </p>
                <p className="mt-1.5 font-mono text-[10px] text-[#71717A] tabular-nums">
                  {item.note}
                </p>
              </div>
            ))}
          </section>

          {/* Interactive Vertical Column Monthly Charts */}
          <div className="grid grid-cols-1 gap-10 lg:grid-cols-2">
            {/* Monthly Attendance Stacked Vertical Columns */}
            <section className="rounded-[2px] border border-[#F5F5F2]/[0.10] bg-[#131313] p-5 sm:p-6">
              <div className="mb-6 flex flex-wrap items-end justify-between gap-3">
                <div>
                  <p className="font-mono text-[10px] uppercase tracking-[0.12em] text-[#8B8B93]">
                    Monthly rhythm
                  </p>
                  <h2 className="mt-0.5 type-display text-2xl font-medium text-[#F5F5F2]">
                    Attendance
                  </h2>
                </div>
                <div className="font-mono text-[11px] tabular-nums">
                  {activeHoveredVisitMonth ? (
                    <span className="text-[#B7F000]">
                      {formatMonthKeyShort(activeHoveredVisitMonth.monthKey)} ·{' '}
                      {activeHoveredVisitMonth.visits} ({activeHoveredVisitMonth.musicVisits} music
                      / {activeHoveredVisitMonth.noneVisits} none)
                    </span>
                  ) : (
                    <div className="flex items-center gap-3 text-[10px] text-[#A1A1AA]">
                      <span className="inline-flex items-center gap-1.5">
                        <span className="h-2 w-2 rounded-full bg-[#B7F000]" />
                        Music
                      </span>
                      <span className="inline-flex items-center gap-1.5">
                        <span className="h-2 w-2 rounded-full bg-[#71717A]" />
                        None
                      </span>
                    </div>
                  )}
                </div>
              </div>

              <div className="flex h-52 items-end gap-2 border-b border-[#F5F5F2]/[0.14] pb-1 sm:gap-3">
                {monthlyChronological.map((row) => {
                  const totalH = Math.max(4, Math.round((row.visits / maxMonthlyVisits) * 100));
                  const musicShare = row.visits > 0 ? (row.musicVisits / row.visits) * 100 : 0;
                  const noneShare = row.visits > 0 ? (row.noneVisits / row.visits) * 100 : 0;
                  const isActive = hoveredMonthKey === row.monthKey;

                  return (
                    <button
                      key={row.monthKey}
                      type="button"
                      onMouseEnter={() => setHoveredMonthKey(row.monthKey)}
                      onMouseLeave={() => setHoveredMonthKey(null)}
                      onFocus={() => setHoveredMonthKey(row.monthKey)}
                      onBlur={() => setHoveredMonthKey(null)}
                      className="group flex h-full flex-1 flex-col items-center justify-end gap-1.5 focus:outline-none"
                      aria-label={`${formatMonthKeyShort(row.monthKey)}: ${row.visits} visits`}
                    >
                      <span
                        className={`font-mono text-[10px] tabular-nums transition-opacity ${
                          isActive ? 'text-[#B7F000] opacity-100' : 'text-[#8B8B93] opacity-75'
                        }`}
                      >
                        {row.visits}
                      </span>
                      <div
                        className={`column-rise flex w-full max-w-[34px] flex-col justify-end overflow-hidden rounded-t-[2px] transition-opacity ${
                          hoveredMonthKey && !isActive ? 'opacity-45' : 'opacity-100'
                        }`}
                        style={{ height: `${totalH}%` }}
                      >
                        {noneShare > 0 && (
                          <div className="w-full bg-[#71717A]" style={{ height: `${noneShare}%` }} />
                        )}
                        {musicShare > 0 && (
                          <div className="w-full bg-[#B7F000]" style={{ height: `${musicShare}%` }} />
                        )}
                      </div>
                    </button>
                  );
                })}
              </div>

              <div className="mt-2.5 flex gap-2 sm:gap-3">
                {monthlyChronological.map((row, idx) => {
                  const [yr, mo] = row.monthKey.split('-');
                  const prevYr = idx > 0 ? monthlyChronological[idx - 1].monthKey.split('-')[0] : yr;
                  const showYr = idx === 0 || yr !== prevYr || mo === '01';
                  const shortMo = formatMonthKeyShort(row.monthKey).split(' ')[0];
                  return (
                    <span
                      key={row.monthKey}
                      className="flex-1 truncate text-center font-mono text-[9px] text-[#8B8B93]"
                    >
                      {showYr ? `${shortMo} '${yr.slice(2)}` : shortMo}
                    </span>
                  );
                })}
              </div>
            </section>

            {/* Monthly Album Logs Vertical Columns */}
            <section className="rounded-[2px] border border-[#F5F5F2]/[0.10] bg-[#131313] p-5 sm:p-6">
              <div className="mb-6 flex flex-wrap items-end justify-between gap-3">
                <div>
                  <p className="font-mono text-[10px] uppercase tracking-[0.12em] text-[#8B8B93]">
                    Completed spins
                  </p>
                  <h2 className="mt-0.5 type-display text-2xl font-medium text-[#F5F5F2]">
                    Album logs
                  </h2>
                </div>
                <span className="font-mono text-[11px] text-[#B7F000] tabular-nums">
                  {activeHoveredAlbumMonth
                    ? `${formatMonthKeyShort(activeHoveredAlbumMonth.monthKey)} · ${activeHoveredAlbumMonth.albumLogs} ${activeHoveredAlbumMonth.albumLogs === 1 ? 'log' : 'logs'}`
                    : `${stats.totalAlbumLogs} total`}
                </span>
              </div>

              <div className="flex h-52 items-end gap-2 border-b border-[#F5F5F2]/[0.14] pb-1 sm:gap-3">
                {monthlyChronological.map((row) => {
                  const pct = row.albumLogs > 0 ? Math.max(6, Math.round((row.albumLogs / maxMonthlyAlbums) * 100)) : 2;
                  const isActive = hoveredAlbumMonthKey === row.monthKey;

                  return (
                    <button
                      key={row.monthKey}
                      type="button"
                      onMouseEnter={() => setHoveredAlbumMonthKey(row.monthKey)}
                      onMouseLeave={() => setHoveredAlbumMonthKey(null)}
                      onFocus={() => setHoveredAlbumMonthKey(row.monthKey)}
                      onBlur={() => setHoveredAlbumMonthKey(null)}
                      className="flex h-full flex-1 flex-col items-center justify-end gap-1.5 focus:outline-none"
                      aria-label={`${formatMonthKeyShort(row.monthKey)}: ${row.albumLogs} album logs`}
                    >
                      <span
                        className={`font-mono text-[10px] tabular-nums ${
                          isActive ? 'text-[#F5F5F2]' : 'text-[#8B8B93]'
                        }`}
                      >
                        {row.albumLogs}
                      </span>
                      <div
                        className={`column-rise w-full max-w-[34px] rounded-t-[2px] transition-opacity ${
                          row.albumLogs > 0 ? 'bg-[#F5F5F2]/85' : 'bg-[#F5F5F2]/12'
                        } ${hoveredAlbumMonthKey && !isActive ? 'opacity-40' : 'opacity-100'}`}
                        style={{ height: `${pct}%` }}
                      />
                    </button>
                  );
                })}
              </div>

              <div className="mt-2.5 flex gap-2 sm:gap-3">
                {monthlyChronological.map((row, idx) => {
                  const [yr, mo] = row.monthKey.split('-');
                  const prevYr = idx > 0 ? monthlyChronological[idx - 1].monthKey.split('-')[0] : yr;
                  const showYr = idx === 0 || yr !== prevYr || mo === '01';
                  const shortMo = formatMonthKeyShort(row.monthKey).split(' ')[0];
                  return (
                    <span
                      key={row.monthKey}
                      className="flex-1 truncate text-center font-mono text-[9px] text-[#8B8B93]"
                    >
                      {showYr ? `${shortMo} '${yr.slice(2)}` : shortMo}
                    </span>
                  );
                })}
              </div>
            </section>
          </div>

          {/* Top Podium Gallery (#01-#03 big sleeves + emerging vinyls) */}
          {podiumAlbums.length > 0 && (
            <section className="space-y-6">
              <EditorialSectionHeader
                kicker="Heavy rotation"
                title="Most played sleeves"
              />

              <div className="grid grid-cols-1 gap-4 sm:grid-cols-3 xl:gap-6">
                {podiumAlbums.map((item, idx) => (
                  <button
                    key={item.album.musicbrainzReleaseGroupId}
                    type="button"
                    onClick={() => onOpenAlbum(item.album)}
                    className="vinyl-card atmo-surface group flex flex-col rounded-[2px] border border-[#F5F5F2]/[0.11] p-4 text-left transition-colors hover:border-[#B7F000]/55 xl:p-5"
                  >
                    <div className="mb-4 flex items-baseline justify-between">
                      <span
                        className={`font-mono text-xs tracking-[0.12em] tabular-nums ${
                          idx === 0 ? 'text-[#B7F000]' : 'text-[#8B8B93]'
                        }`}
                      >
                        #{String(idx + 1).padStart(2, '0')}
                      </span>
                      <span className="type-display text-3xl font-medium leading-none text-[#F5F5F2] tabular-nums">
                        {item.logCount}
                        <span className="ml-1 font-mono text-[10px] font-normal text-[#8B8B93]">
                          {item.logCount === 1 ? 'log' : 'logs'}
                        </span>
                      </span>
                    </div>

                    <div className="mx-auto w-full max-w-[236px] py-2 pl-1 pr-[28%]">
                      <VinylAlbum
                        key={item.album.musicbrainzReleaseGroupId}
                        title={item.album.title}
                        artistName={item.album.artistName}
                        artworkUrl={item.album.artworkUrl}
                        releaseGroupId={item.album.musicbrainzReleaseGroupId}
                        releaseId={item.album.musicbrainzReleaseId}
                        size="md"
                        variant="card"
                        revealed={false}
                        spinning
                      />
                    </div>

                    <div className="mt-5 min-w-0">
                      <p className="truncate type-display text-xl font-medium text-[#F5F5F2] transition-colors group-hover:text-[#B7F000]">
                        {item.album.title}
                      </p>
                      <p className="mt-0.5 truncate text-xs text-[#A1A1AA]">
                        {item.album.artistName}
                      </p>
                    </div>
                  </button>
                ))}
              </div>
            </section>
          )}

          {/* Runner-up Records + Top Artists with Lead Sleeves */}
          <div className="grid grid-cols-1 gap-10 lg:grid-cols-2 lg:gap-0">
            <section className="min-w-0 lg:pr-7 xl:pr-10">
              <EditorialSectionHeader
                title={runnerUpAlbums.length > 0 ? 'Also on rotation' : 'Complete rankings'}
                className="mb-4"
              />
              {runnerUpAlbums.length === 0 ? (
                <p className="py-4 text-sm text-[#A1A1AA]">
                  Log more unique albums to fill out the full Top 10 archive ledger.
                </p>
              ) : (
                <ol className="divide-y divide-[#F5F5F2]/[0.07]">
                  {runnerUpAlbums.map((item, idx) => {
                    const pct = Math.max(6, Math.round((item.logCount / maxAlbumLogs) * 100));
                    return (
                      <li key={item.album.musicbrainzReleaseGroupId}>
                        <button
                          type="button"
                          onClick={() => onOpenAlbum(item.album)}
                          className="group -mx-2 flex min-h-[72px] w-full items-center justify-between gap-4 px-2 py-3 text-left transition-colors hover:bg-[#141414]"
                        >
                          <div className="flex min-w-0 flex-1 items-center gap-3.5">
                            <span className="w-6 font-mono text-xs text-[#71717A] tabular-nums">
                              {String(idx + 4).padStart(2, '0')}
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
                              <p className="truncate type-display text-base font-medium text-[#F5F5F2] transition-colors group-hover:text-[#B7F000]">
                                {item.album.title}
                              </p>
                              <p className="truncate text-xs text-[#A1A1AA]">
                                {item.album.artistName}
                              </p>
                              <div className="mt-1.5 h-[2px] w-full overflow-hidden rounded-full bg-[#F5F5F2]/[0.08]">
                                <div
                                  className="bar-reveal h-full rounded-full bg-[#B7F000]"
                                  style={{ width: `${pct}%` }}
                                />
                              </div>
                            </div>
                          </div>
                          <span className="shrink-0 pl-2 type-display text-2xl font-medium text-[#F5F5F2] tabular-nums">
                            {item.logCount}
                          </span>
                        </button>
                      </li>
                    );
                  })}
                </ol>
              )}
            </section>

            <section className="min-w-0 lg:border-l lg:border-[#F5F5F2]/[0.10] lg:pl-7 xl:pl-10">
              <EditorialSectionHeader title="Most logged artists" className="mb-4" />
              {stats.topArtists.length === 0 ? (
                <p className="py-4 text-sm text-[#A1A1AA]">No artists logged yet.</p>
              ) : (
                <ol className="divide-y divide-[#F5F5F2]/[0.07]">
                  {stats.topArtists.slice(0, 10).map((artist, idx) => {
                    const pct = Math.max(6, Math.round((artist.logCount / maxArtistLogs) * 100));
                    const leadAlbum = artistLeadAlbumMap.get(
                      artist.artistName.trim().toLowerCase(),
                    );
                    return (
                      <li
                        key={artist.artistName}
                        className="flex min-h-[72px] items-center justify-between gap-4 py-3"
                      >
                        <div className="flex min-w-0 flex-1 items-center gap-3.5">
                          <span className="w-6 font-mono text-xs text-[#71717A] tabular-nums">
                            {String(idx + 1).padStart(2, '0')}
                          </span>
                          {leadAlbum && (
                            <button
                              type="button"
                              onClick={() => onOpenAlbum(leadAlbum)}
                              className="w-11 shrink-0 transition-transform hover:scale-105"
                              title={`Open ${leadAlbum.title}`}
                            >
                              <AlbumArtwork
                                title={leadAlbum.title}
                                artistName={leadAlbum.artistName}
                                artworkUrl={leadAlbum.artworkUrl}
                                releaseGroupId={leadAlbum.musicbrainzReleaseGroupId}
                                releaseId={leadAlbum.musicbrainzReleaseId}
                                size="xs"
                                className="rounded-[2px] border-[#F5F5F2]/[0.15]"
                              />
                            </button>
                          )}
                          <div className="min-w-0 flex-1">
                            <p className="truncate type-display text-base font-medium text-[#F5F5F2]">
                              {artist.artistName}
                            </p>
                            <p className="font-mono text-[10px] text-[#A1A1AA] tabular-nums">
                              {artist.uniqueAlbums} unique{' '}
                              {artist.uniqueAlbums === 1 ? 'record' : 'records'}
                            </p>
                            <div className="mt-1.5 h-[2px] w-full overflow-hidden rounded-full bg-[#F5F5F2]/[0.08]">
                              <div
                                className="bar-reveal h-full rounded-full bg-[#F5F5F2]/80"
                                style={{ width: `${pct}%` }}
                              />
                            </div>
                          </div>
                        </div>
                        <span className="shrink-0 pl-2 type-display text-2xl font-medium text-[#F5F5F2] tabular-nums">
                          {artist.logCount}
                        </span>
                      </li>
                    );
                  })}
                </ol>
              )}
            </section>
          </div>

          {/* Yearly Ledger with Inline Ratio Bars */}
          <section className="space-y-4">
            <EditorialSectionHeader kicker="Annual archive" title="Yearly ledger" />
            <div className="overflow-x-auto border-b border-[#F5F5F2]/[0.12]">
              <table className="w-full min-w-[520px] text-left text-sm">
                <thead className="border-b border-[#F5F5F2]/[0.10] font-mono text-[10px] uppercase tracking-[0.1em] text-[#A1A1AA]">
                  <tr>
                    <th className="py-3 pr-4 font-normal">Year</th>
                    <th className="px-4 py-3 font-normal">Mix (Music / None)</th>
                    <th className="px-4 py-3 text-right font-normal">Visits</th>
                    <th className="px-4 py-3 text-right font-normal">Music</th>
                    <th className="px-4 py-3 text-right font-normal">None</th>
                    <th className="py-3 pl-4 text-right font-normal">Album logs</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#F5F5F2]/[0.07]">
                  {stats.yearly.map((row) => {
                    const mRatio = row.visits > 0 ? Math.round((row.musicVisits / row.visits) * 100) : 0;
                    return (
                      <tr key={row.year} className="transition-colors hover:bg-[#131313]">
                        <td className="py-3.5 pr-4 type-display text-lg font-medium text-[#F5F5F2] tabular-nums">
                          {row.year}
                        </td>
                        <td className="w-40 px-4 py-3.5">
                          <div className="flex h-2 w-full overflow-hidden rounded-full bg-[#F5F5F2]/[0.08]">
                            <div
                              className="h-full bg-[#B7F000]"
                              style={{ width: `${mRatio}%` }}
                            />
                            <div
                              className="h-full bg-[#71717A]"
                              style={{ width: `${Math.max(0, 100 - mRatio)}%` }}
                            />
                          </div>
                        </td>
                        <td className="px-4 py-3.5 text-right font-mono text-[#F5F5F2] tabular-nums">
                          {row.visits}
                        </td>
                        <td className="px-4 py-3.5 text-right font-mono text-[#B7F000] tabular-nums">
                          {row.musicVisits}
                        </td>
                        <td className="px-4 py-3.5 text-right font-mono text-[#A1A1AA] tabular-nums">
                          {row.noneVisits}
                        </td>
                        <td className="py-3.5 pl-4 text-right font-mono text-[#F5F5F2] tabular-nums">
                          {row.albumLogs}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </section>
        </>
      )}
    </div>
  );
};
