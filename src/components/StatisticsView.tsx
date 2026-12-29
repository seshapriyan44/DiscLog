import React, { useEffect, useState } from 'react';
import type { AlbumRecord } from '../types.ts';
import type { AlbumLogStats } from '../lib/stats.ts';
import { formatDisplayDate, formatMonthKeyShort } from '../lib/date.ts';
import {
  markStatsCountedOnce,
  shouldAnimateStatsNow,
  useCountUp,
} from '../hooks/useCountUpOnce.ts';
import { AlbumArtwork } from './AlbumArtwork.tsx';

interface StatisticsViewProps {
  stats: AlbumLogStats;
  onOpenAlbum: (album: AlbumRecord) => void;
}

export const StatisticsView: React.FC<StatisticsViewProps> = ({ stats, onOpenAlbum }) => {
  const maxMonthlyVisits = Math.max(1, ...stats.monthly.map((m) => m.visits));
  const maxMonthlyAlbums = Math.max(1, ...stats.monthly.map((m) => m.albumLogs));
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
  const nonePct = stats.totalGymVisits > 0 ? 100 - musicPct : 0;

  return (
    <div className="space-y-12 lg:space-y-16">
      <header className="border-b border-[#F0EDE6]/[0.14] pb-7">
        <p className="font-mono text-[11px] text-[#9B9991]">
          Attendance &amp; listening ledger
        </p>
        <h1 className="mt-2 type-display text-[clamp(2.5rem,6vw,4.5rem)] font-extrabold leading-[0.94] text-[#F0EDE6]">
          Statistics
        </h1>
        <p className="mt-3 max-w-xl text-sm text-[#9B9991]">
          Totals, streaks, and repeat listening calculated directly from your logged visits. None
          and partial sessions count toward gym attendance and streaks; only completed albums count
          toward album logs.
        </p>
      </header>

      {!hasAnyData ? (
        <div className="border border-dashed border-[#F0EDE6]/[0.16] bg-[#121210]/60 px-6 py-20 text-center">
          <p className="type-display text-2xl font-bold text-[#F0EDE6]">No data recorded yet</p>
          <p className="mx-auto mt-2 max-w-sm text-sm text-[#9B9991]">
            Start logging gym visits to reveal your attendance streaks, monthly rhythm, and most
            played records.
          </p>
        </div>
      ) : (
        <>
          {/* Monumental Typographic Figures */}
          <section aria-label="Core attendance numbers" className="border-b border-[#F0EDE6]/[0.14] pb-10">
            <div className="grid grid-cols-2 gap-y-8 lg:grid-cols-4">
              <div className="pr-6">
                <p className="type-condensed text-xs font-semibold text-[#9B9991]">
                  Total gym visits
                </p>
                <p className="mt-2 type-display text-[clamp(3rem,6vw,5rem)] font-extrabold leading-none text-[#F0EDE6] tabular-nums">
                  {displayedVisits}
                </p>
              </div>

              <div className="pr-6 lg:border-l lg:border-[#F0EDE6]/[0.12] lg:pl-8">
                <p className="type-condensed text-xs font-semibold text-[#9B9991]">
                  Total album logs
                </p>
                <p className="mt-2 type-display text-[clamp(3rem,6vw,5rem)] font-extrabold leading-none text-[#F0EDE6] tabular-nums">
                  {displayedLogs}
                </p>
              </div>

              <div className="pr-6 lg:border-l lg:border-[#F0EDE6]/[0.12] lg:pl-8">
                <p className="type-condensed text-xs font-semibold text-[#9B9991]">
                  Current streak
                </p>
                <p className="mt-2 type-display text-[clamp(3rem,6vw,5rem)] font-extrabold leading-none text-[#C9F23D] tabular-nums">
                  {displayedCurrentStreak}
                  <span className="ml-1.5 font-mono text-xs font-normal text-[#9B9991]">
                    {stats.currentStreak === 1 ? 'day' : 'days'}
                  </span>
                </p>
                {stats.currentStreakStart && stats.currentStreakEnd && (
                  <p className="mt-2 font-mono text-[10px] text-[#6C6B64] tabular-nums">
                    {formatDisplayDate(stats.currentStreakStart, { includeYear: false })} –{' '}
                    {formatDisplayDate(stats.currentStreakEnd, { includeYear: false })}
                  </p>
                )}
              </div>

              <div className="lg:border-l lg:border-[#F0EDE6]/[0.12] lg:pl-8">
                <p className="type-condensed text-xs font-semibold text-[#9B9991]">
                  Longest streak
                </p>
                <p className="mt-2 type-display text-[clamp(3rem,6vw,5rem)] font-extrabold leading-none text-[#F0EDE6] tabular-nums">
                  {displayedLongestStreak}
                  <span className="ml-1.5 font-mono text-xs font-normal text-[#9B9991]">
                    {stats.longestStreak === 1 ? 'day' : 'days'}
                  </span>
                </p>
                {stats.longestStreakStart && stats.longestStreakEnd && (
                  <p className="mt-2 font-mono text-[10px] text-[#6C6B64] tabular-nums">
                    {formatDisplayDate(stats.longestStreakStart, { includeYear: false })} –{' '}
                    {formatDisplayDate(stats.longestStreakEnd, { includeYear: false })}
                  </p>
                )}
              </div>
            </div>

            {/* Flat Editorial Music vs None Proportion Band */}
            <div className="mt-10 space-y-3 border-t border-[#F0EDE6]/[0.1] pt-6">
              <div className="flex h-3 w-full overflow-hidden bg-[#1A1A17]">
                {musicPct > 0 && (
                  <div
                    className="h-full bg-[#C9F23D] transition-all duration-300"
                    style={{ width: `${musicPct}%` }}
                  />
                )}
                {nonePct > 0 && (
                  <div
                    className="h-full bg-[#6C6B64] transition-all duration-300"
                    style={{ width: `${nonePct}%` }}
                  />
                )}
              </div>
              <div className="flex flex-wrap items-center justify-between gap-4 font-mono text-xs tabular-nums">
                <span className="inline-flex items-center gap-2 text-[#F0EDE6]">
                  <span className="h-2 w-2 bg-[#C9F23D]" aria-hidden="true" />
                  <span>
                    {stats.musicVisits} with music ({musicPct}%)
                  </span>
                </span>
                <span className="inline-flex items-center gap-2 text-[#9B9991]">
                  <span className="h-2 w-2 bg-[#6C6B64]" aria-hidden="true" />
                  <span>
                    {stats.noneVisits} None sessions ({nonePct}%)
                  </span>
                </span>
              </div>
            </div>
          </section>

          {/* Listening Habits Ruled Strip */}
          <section className="grid grid-cols-2 gap-y-6 border-b border-[#F0EDE6]/[0.14] pb-9 sm:grid-cols-3 lg:grid-cols-6">
            {[
              { label: 'Unique albums', value: displayedUniqueAlbums, note: 'Completed records' },
              { label: 'Unique artists', value: displayedUniqueArtists, note: 'Distinct creators' },
              {
                label: 'In progress',
                value: stats.inProgressAlbumsCount,
                note:
                  stats.partialSessionCount > 0
                    ? `${stats.totalTracksLogged} tracks logged`
                    : 'No unfinished albums',
              },
              {
                label: 'Repeat rate',
                value: `${stats.repeatStats.repeatRatePercent}%`,
                note: `${stats.repeatStats.albumsLoggedMultiple} logged 2+ times`,
              },
              {
                label: 'Avg logs / album',
                value: stats.repeatStats.avgLogsPerUniqueAlbum,
                note: `${stats.repeatStats.totalRepeatLogs} repeat logs`,
              },
              {
                label: 'Albums / visit',
                value: stats.repeatStats.avgAlbumsPerMusicVisit,
                note: `${stats.repeatStats.albumsLoggedThreePlus} logged 3+ times`,
              },
            ].map((item, idx) => (
              <div
                key={item.label}
                className={`pr-4 ${idx > 0 ? 'lg:border-l lg:border-[#F0EDE6]/[0.1] lg:pl-6' : ''}`}
              >
                <p className="type-condensed text-xs font-semibold text-[#9B9991]">{item.label}</p>
                <p className="mt-1.5 type-display text-3xl font-extrabold text-[#F0EDE6] tabular-nums">
                  {item.value}
                </p>
                <p className="mt-1 font-mono text-[10px] text-[#6C6B64] tabular-nums">
                  {item.note}
                </p>
              </div>
            ))}
          </section>

          {/* Restrained Monthly Bar Comparisons */}
          <div className="grid grid-cols-1 gap-12 lg:grid-cols-2 lg:gap-0">
            <section className="lg:pr-10">
              <div className="mb-5 flex items-end justify-between border-b border-[#F0EDE6]/[0.12] pb-3.5">
                <h2 className="type-display text-xl font-bold text-[#F0EDE6]">
                  Monthly gym attendance
                </h2>
                <div className="flex items-center gap-3 font-mono text-[10px] text-[#9B9991]">
                  <span className="inline-flex items-center gap-1.5">
                    <span className="h-2 w-2 bg-[#C9F23D]" aria-hidden="true" />
                    Music
                  </span>
                  <span className="inline-flex items-center gap-1.5">
                    <span className="h-2 w-2 bg-[#6C6B64]" aria-hidden="true" />
                    None
                  </span>
                </div>
              </div>

              <div className="space-y-4">
                {stats.monthly.slice(0, 12).map((row) => {
                  const mPct = (row.musicVisits / maxMonthlyVisits) * 100;
                  const nPct = (row.noneVisits / maxMonthlyVisits) * 100;
                  return (
                    <div key={row.monthKey} className="space-y-1.5">
                      <div className="flex items-baseline justify-between text-xs">
                        <span className="font-display font-semibold text-[#F0EDE6]">
                          {formatMonthKeyShort(row.monthKey)}
                        </span>
                        <span className="font-mono text-[11px] text-[#9B9991] tabular-nums">
                          {row.visits} ({row.musicVisits}/{row.noneVisits})
                        </span>
                      </div>
                      <div className="flex h-2 w-full bg-[#1A1A17]">
                        {mPct > 0 && (
                          <div className="h-full bg-[#C9F23D]" style={{ width: `${mPct}%` }} />
                        )}
                        {nPct > 0 && (
                          <div className="h-full bg-[#6C6B64]" style={{ width: `${nPct}%` }} />
                        )}
                      </div>
                    </div>
                  );
                })}
              </div>
            </section>

            <section className="lg:border-l lg:border-[#F0EDE6]/[0.12] lg:pl-10">
              <div className="mb-5 border-b border-[#F0EDE6]/[0.12] pb-3.5">
                <h2 className="type-display text-xl font-bold text-[#F0EDE6]">
                  Monthly album logs
                </h2>
              </div>

              <div className="space-y-4">
                {stats.monthly.slice(0, 12).map((row) => {
                  const pct = (row.albumLogs / maxMonthlyAlbums) * 100;
                  return (
                    <div key={row.monthKey} className="space-y-1.5">
                      <div className="flex items-baseline justify-between text-xs">
                        <span className="font-display font-semibold text-[#F0EDE6]">
                          {formatMonthKeyShort(row.monthKey)}
                        </span>
                        <span className="font-mono text-[11px] text-[#9B9991] tabular-nums">
                          {row.albumLogs} {row.albumLogs === 1 ? 'log' : 'logs'}
                        </span>
                      </div>
                      <div className="h-2 w-full bg-[#1A1A17]">
                        {pct > 0 && (
                          <div className="h-full bg-[#F0EDE6]" style={{ width: `${pct}%` }} />
                        )}
                      </div>
                    </div>
                  );
                })}
              </div>
            </section>
          </div>

          {/* Yearly Breakdown Ledger */}
          <section className="space-y-4">
            <h2 className="type-display text-2xl font-bold text-[#F0EDE6]">Yearly ledger</h2>
            <div className="overflow-x-auto border-y border-[#F0EDE6]/[0.14]">
              <table className="w-full min-w-[440px] text-left text-sm">
                <thead className="border-b border-[#F0EDE6]/[0.12] font-mono text-[11px] text-[#9B9991]">
                  <tr>
                    <th className="py-3 pr-4 font-normal">Year</th>
                    <th className="px-4 py-3 text-right font-normal">Visits</th>
                    <th className="px-4 py-3 text-right font-normal">Music</th>
                    <th className="px-4 py-3 text-right font-normal">None</th>
                    <th className="py-3 pl-4 text-right font-normal">Album logs</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#F0EDE6]/[0.08]">
                  {stats.yearly.map((row) => (
                    <tr key={row.year} className="transition-colors hover:bg-[#121210]">
                      <td className="py-3.5 pr-4 font-display text-base font-bold text-[#F0EDE6] tabular-nums">
                        {row.year}
                      </td>
                      <td className="px-4 py-3.5 text-right font-mono text-[#F0EDE6] tabular-nums">
                        {row.visits}
                      </td>
                      <td className="px-4 py-3.5 text-right font-mono text-[#C9F23D] tabular-nums">
                        {row.musicVisits}
                      </td>
                      <td className="px-4 py-3.5 text-right font-mono text-[#9B9991] tabular-nums">
                        {row.noneVisits}
                      </td>
                      <td className="py-3.5 pl-4 text-right font-mono text-[#F0EDE6] tabular-nums">
                        {row.albumLogs}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </section>

          {/* Ranked Archive Lists */}
          <div className="grid grid-cols-1 gap-12 lg:grid-cols-2 lg:gap-0">
            <section className="lg:pr-10">
              <div className="mb-4 border-b border-[#F0EDE6]/[0.12] pb-3.5">
                <h2 className="type-display text-2xl font-bold text-[#F0EDE6]">
                  Most logged albums
                </h2>
              </div>
              {stats.topAlbums.length === 0 ? (
                <p className="py-4 text-sm text-[#9B9991]">No albums logged yet.</p>
              ) : (
                <ol className="divide-y divide-[#F0EDE6]/[0.08]">
                  {stats.topAlbums.slice(0, 10).map((item, idx) => {
                    const pct = Math.max(6, Math.round((item.logCount / maxAlbumLogs) * 100));
                    return (
                      <li key={item.album.musicbrainzReleaseGroupId}>
                        <button
                          type="button"
                          onClick={() => onOpenAlbum(item.album)}
                          className="group flex min-h-[72px] w-full items-center justify-between gap-4 py-3 text-left transition-colors hover:bg-[#121210] px-2 -mx-2"
                        >
                          <div className="flex min-w-0 flex-1 items-center gap-3.5">
                            <span className="w-6 font-mono text-xs text-[#6C6B64] tabular-nums">
                              {String(idx + 1).padStart(2, '0')}
                            </span>
                            <div className="w-11 shrink-0">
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
                              <p className="truncate font-display text-sm font-bold text-[#F0EDE6] transition-colors group-hover:text-[#C9F23D]">
                                {item.album.title}
                              </p>
                              <p className="truncate text-xs text-[#9B9991]">
                                {item.album.artistName}
                              </p>
                              <div className="mt-1.5 h-[2px] w-full bg-[#F0EDE6]/[0.08]">
                                <div
                                  className="h-full bg-[#C9F23D]"
                                  style={{ width: `${pct}%` }}
                                />
                              </div>
                            </div>
                          </div>
                          <span className="shrink-0 pl-2 type-display text-xl font-extrabold text-[#F0EDE6] tabular-nums">
                            {item.logCount}
                          </span>
                        </button>
                      </li>
                    );
                  })}
                </ol>
              )}
            </section>

            <section className="lg:border-l lg:border-[#F0EDE6]/[0.12] lg:pl-10">
              <div className="mb-4 border-b border-[#F0EDE6]/[0.12] pb-3.5">
                <h2 className="type-display text-2xl font-bold text-[#F0EDE6]">
                  Most logged artists
                </h2>
              </div>
              {stats.topArtists.length === 0 ? (
                <p className="py-4 text-sm text-[#9B9991]">No artists logged yet.</p>
              ) : (
                <ol className="divide-y divide-[#F0EDE6]/[0.08]">
                  {stats.topArtists.slice(0, 10).map((artist, idx) => {
                    const pct = Math.max(6, Math.round((artist.logCount / maxArtistLogs) * 100));
                    return (
                      <li
                        key={artist.artistName}
                        className="flex min-h-[66px] items-center justify-between gap-4 py-3"
                      >
                        <div className="flex min-w-0 flex-1 items-center gap-3.5">
                          <span className="w-6 font-mono text-xs text-[#6C6B64] tabular-nums">
                            {String(idx + 1).padStart(2, '0')}
                          </span>
                          <div className="min-w-0 flex-1">
                            <p className="truncate font-display text-base font-bold text-[#F0EDE6]">
                              {artist.artistName}
                            </p>
                            <p className="font-mono text-[10px] text-[#9B9991] tabular-nums">
                              {artist.uniqueAlbums} unique{' '}
                              {artist.uniqueAlbums === 1 ? 'record' : 'records'}
                            </p>
                            <div className="mt-1.5 h-[2px] w-full bg-[#F0EDE6]/[0.08]">
                              <div
                                className="h-full bg-[#F0EDE6]"
                                style={{ width: `${pct}%` }}
                              />
                            </div>
                          </div>
                        </div>
                        <span className="shrink-0 pl-2 type-display text-xl font-extrabold text-[#F0EDE6] tabular-nums">
                          {artist.logCount}
                        </span>
                      </li>
                    );
                  })}
                </ol>
              )}
            </section>
          </div>
        </>
      )}
    </div>
  );
};
