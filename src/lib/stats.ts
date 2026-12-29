import type { DiaryAlbumSummary, GymSessionRecord } from '../types.ts';
import { isCustomArtworkDataUrl } from './artwork.ts';
import { addDaysToDateStr, diffDays, getMonthKey, getTodayLocalDateStr, getYearKey } from './date.ts';
import { collectCompletedListenEvents, computeAlbumProgress } from './progress.ts';

export interface MonthlyBreakdown {
  monthKey: string;
  visits: number;
  musicVisits: number;
  noneVisits: number;
  albumLogs: number;
}

export interface YearlyBreakdown {
  year: string;
  visits: number;
  musicVisits: number;
  noneVisits: number;
  albumLogs: number;
}

export interface ArtistStat {
  artistName: string;
  logCount: number;
  uniqueAlbums: number;
  lastLoggedDate: string;
}

export interface RepeatStats {
  albumsLoggedOnce: number;
  albumsLoggedMultiple: number;
  albumsLoggedThreePlus: number;
  totalRepeatLogs: number;
  repeatRatePercent: number;
  avgLogsPerUniqueAlbum: number;
  avgAlbumsPerMusicVisit: number;
}

export interface AlbumLogStats {
  totalGymVisits: number;
  musicVisits: number;
  noneVisits: number;
  totalAlbumLogs: number;
  uniqueAlbums: number;
  uniqueArtists: number;
  inProgressAlbumsCount: number;
  partialSessionCount: number;
  totalTracksLogged: number;
  inProgressAlbums: DiaryAlbumSummary[];
  currentStreak: number;
  longestStreak: number;
  currentStreakStart: string | null;
  currentStreakEnd: string | null;
  longestStreakStart: string | null;
  longestStreakEnd: string | null;
  monthly: MonthlyBreakdown[];
  yearly: YearlyBreakdown[];
  topAlbums: DiaryAlbumSummary[];
  topArtists: ArtistStat[];
  repeatStats: RepeatStats;
}

/**
 * Calculates all unique diary album summaries from the user's gym sessions.
 */
export function buildDiaryAlbums(sessions: GymSessionRecord[]): DiaryAlbumSummary[] {
  const byRgId = new Map<string, DiaryAlbumSummary>();

  for (const session of sessions) {
    for (const log of session.logs) {
      const key = log.album.musicbrainzReleaseGroupId;
      const existing = byRgId.get(key);
      if (!existing) {
        byRgId.set(key, {
          album: log.album,
          logCount: 1,
          lastLoggedDate: session.sessionDate,
          firstLoggedDate: session.sessionDate,
          dates: [session.sessionDate],
        });
      } else {
        existing.logCount += 1;
        if (!existing.dates.includes(session.sessionDate)) {
          existing.dates.push(session.sessionDate);
        }
        if (session.sessionDate > existing.lastLoggedDate) {
          existing.lastLoggedDate = session.sessionDate;
        }
        if (session.sessionDate < existing.firstLoggedDate) {
          existing.firstLoggedDate = session.sessionDate;
        }
        // Prefer richer album metadata while preserving custom artwork uploads
        const existingHasCustom = isCustomArtworkDataUrl(existing.album.artworkUrl);
        const incomingHasCustom = isCustomArtworkDataUrl(log.album.artworkUrl);
        const mergedArtwork = existingHasCustom
          ? existing.album.artworkUrl
          : incomingHasCustom
            ? log.album.artworkUrl
            : existing.album.artworkUrl ?? log.album.artworkUrl;

        if (!existing.album.trackCount && log.album.trackCount) {
          existing.album = {
            ...log.album,
            artworkUrl: mergedArtwork,
          };
        } else if (mergedArtwork !== existing.album.artworkUrl) {
          existing.album = {
            ...existing.album,
            artworkUrl: mergedArtwork,
          };
        }
      }
    }
  }

  for (const [rgId, summary] of byRgId.entries()) {
    summary.dates.sort((a, b) => (a < b ? 1 : a > b ? -1 : 0));
    const progress = computeAlbumProgress(rgId, sessions, {
      knownTrackCount: summary.album.trackCount,
    });
    summary.progress = progress;
    summary.logCount = progress.completedListenCount;
  }

  return Array.from(byRgId.values()).sort((a, b) => {
    if (a.lastLoggedDate !== b.lastLoggedDate) {
      return a.lastLoggedDate < b.lastLoggedDate ? 1 : -1;
    }
    return a.album.title.localeCompare(b.album.title);
  });
}

/**
 * Computes consecutive attendance streaks.
 * IMPORTANT: Both music sessions and None sessions count as gym attendance!
 * A date with no session breaks the streak.
 */
export function calculateStreaks(
  sessionDates: string[],
  todayStr: string = getTodayLocalDateStr(),
): {
  currentStreak: number;
  longestStreak: number;
  currentStreakStart: string | null;
  currentStreakEnd: string | null;
  longestStreakStart: string | null;
  longestStreakEnd: string | null;
} {
  // Deduplicate and filter out future dates so they cannot inflate streaks
  const uniqueDates = Array.from(new Set(sessionDates))
    .filter((d) => d <= todayStr)
    .sort();
  if (uniqueDates.length === 0) {
    return {
      currentStreak: 0,
      longestStreak: 0,
      currentStreakStart: null,
      currentStreakEnd: null,
      longestStreakStart: null,
      longestStreakEnd: null,
    };
  }

  // Longest streak across all recorded attendance dates
  let longestStreak = 1;
  let longestStart = uniqueDates[0];
  let longestEnd = uniqueDates[0];

  let runLen = 1;
  let runStart = uniqueDates[0];

  for (let i = 1; i < uniqueDates.length; i++) {
    const prev = uniqueDates[i - 1];
    const curr = uniqueDates[i];
    if (diffDays(curr, prev) === 1) {
      runLen += 1;
    } else {
      runLen = 1;
      runStart = curr;
    }
    if (runLen > longestStreak) {
      longestStreak = runLen;
      longestStart = runStart;
      longestEnd = curr;
    }
  }

  // Current streak: active if the user logged today OR yesterday (hasn't missed a day yet)
  const dateSet = new Set(uniqueDates);
  const yesterdayStr = addDaysToDateStr(todayStr, -1);
  let anchor: string | null = null;
  if (dateSet.has(todayStr)) {
    anchor = todayStr;
  } else if (dateSet.has(yesterdayStr)) {
    anchor = yesterdayStr;
  }

  if (!anchor) {
    return {
      currentStreak: 0,
      longestStreak,
      currentStreakStart: null,
      currentStreakEnd: null,
      longestStreakStart: longestStart,
      longestStreakEnd: longestEnd,
    };
  }

  let currentStreak = 1;
  let cursor = anchor;
  while (true) {
    const prev = addDaysToDateStr(cursor, -1);
    if (dateSet.has(prev)) {
      currentStreak += 1;
      cursor = prev;
    } else {
      break;
    }
  }

  return {
    currentStreak,
    longestStreak,
    currentStreakStart: cursor,
    currentStreakEnd: anchor,
    longestStreakStart: longestStart,
    longestStreakEnd: longestEnd,
  };
}

/**
 * Pure, authoritative statistics calculation from gym sessions and logs.
 */
export function calculateStats(
  sessions: GymSessionRecord[],
  todayStr: string = getTodayLocalDateStr(),
): AlbumLogStats {
  const uniqueByDate = new Map<string, GymSessionRecord>();
  for (const session of sessions) {
    uniqueByDate.set(session.sessionDate, session);
  }
  const normalizedSessions = Array.from(uniqueByDate.values());

  const totalGymVisits = normalizedSessions.length;
  let musicVisits = 0;
  let noneVisits = 0;
  let partialSessionCount = 0;
  let totalTracksLogged = 0;

  const monthlyMap = new Map<string, MonthlyBreakdown>();
  const yearlyMap = new Map<string, YearlyBreakdown>();

  for (const session of normalizedSessions) {
    const isMusic = session.logs.length > 0;
    if (isMusic) {
      musicVisits += 1;
    } else {
      noneVisits += 1;
    }

    for (const log of session.logs) {
      if (log.isPartial) {
        partialSessionCount += 1;
      }
      if (Array.isArray(log.trackCompletions)) {
        totalTracksLogged += log.trackCompletions.length;
      }
    }

    const mk = getMonthKey(session.sessionDate);
    const mEntry = monthlyMap.get(mk) ?? {
      monthKey: mk,
      visits: 0,
      musicVisits: 0,
      noneVisits: 0,
      albumLogs: 0,
    };
    mEntry.visits += 1;
    if (isMusic) mEntry.musicVisits += 1;
    else mEntry.noneVisits += 1;
    monthlyMap.set(mk, mEntry);

    const yk = getYearKey(session.sessionDate);
    const yEntry = yearlyMap.get(yk) ?? {
      year: yk,
      visits: 0,
      musicVisits: 0,
      noneVisits: 0,
      albumLogs: 0,
    };
    yEntry.visits += 1;
    if (isMusic) yEntry.musicVisits += 1;
    else yEntry.noneVisits += 1;
    yearlyMap.set(yk, yEntry);
  }

  // Only completed full-album listens and completed multi-day partial runs count toward album totals
  const completedEvents = collectCompletedListenEvents(normalizedSessions);
  const totalAlbumLogs = completedEvents.length;

  const artistMap = new Map<
    string,
    { artistName: string; logCount: number; albums: Set<string>; lastLoggedDate: string }
  >();

  for (const event of completedEvents) {
    const mk = getMonthKey(event.sessionDate);
    const mEntry = monthlyMap.get(mk);
    if (mEntry) mEntry.albumLogs += 1;

    const yk = getYearKey(event.sessionDate);
    const yEntry = yearlyMap.get(yk);
    if (yEntry) yEntry.albumLogs += 1;

    const artistKey = event.artistName.trim().toLowerCase();
    const existing = artistMap.get(artistKey);
    if (!existing) {
      artistMap.set(artistKey, {
        artistName: event.artistName,
        logCount: 1,
        albums: new Set([event.rgId]),
        lastLoggedDate: event.sessionDate,
      });
    } else {
      existing.logCount += 1;
      existing.albums.add(event.rgId);
      if (event.sessionDate > existing.lastLoggedDate) {
        existing.lastLoggedDate = event.sessionDate;
      }
    }
  }

  const diaryAlbums = buildDiaryAlbums(normalizedSessions);
  const completedAlbums = diaryAlbums.filter((a) => a.logCount > 0);
  const inProgressAlbums = diaryAlbums
    .filter((a) => a.progress?.status === 'in_progress')
    .sort((a, b) => {
      const aDates = a.progress?.inProgressSessionDates ?? [];
      const bDates = b.progress?.inProgressSessionDates ?? [];
      const aLatest = aDates[aDates.length - 1] ?? a.lastLoggedDate;
      const bLatest = bDates[bDates.length - 1] ?? b.lastLoggedDate;
      if (aLatest !== bLatest) return aLatest < bLatest ? 1 : -1;
      return a.album.title.localeCompare(b.album.title);
    });

  const uniqueAlbums = completedAlbums.length;
  const uniqueArtists = artistMap.size;

  const streaks = calculateStreaks(
    normalizedSessions.map((s) => s.sessionDate),
    todayStr,
  );

  const monthly = Array.from(monthlyMap.values()).sort((a, b) =>
    a.monthKey < b.monthKey ? 1 : -1,
  );
  const yearly = Array.from(yearlyMap.values()).sort((a, b) => (a.year < b.year ? 1 : -1));

  const topAlbums = [...completedAlbums].sort((a, b) => {
    if (b.logCount !== a.logCount) return b.logCount - a.logCount;
    if (b.lastLoggedDate !== a.lastLoggedDate) {
      return b.lastLoggedDate.localeCompare(a.lastLoggedDate);
    }
    return a.album.title.localeCompare(b.album.title);
  });

  const topArtists: ArtistStat[] = Array.from(artistMap.values())
    .map((entry) => ({
      artistName: entry.artistName,
      logCount: entry.logCount,
      uniqueAlbums: entry.albums.size,
      lastLoggedDate: entry.lastLoggedDate,
    }))
    .sort((a, b) => {
      if (b.logCount !== a.logCount) return b.logCount - a.logCount;
      if (b.uniqueAlbums !== a.uniqueAlbums) return b.uniqueAlbums - a.uniqueAlbums;
      return a.artistName.localeCompare(b.artistName);
    });

  let albumsLoggedOnce = 0;
  let albumsLoggedMultiple = 0;
  let albumsLoggedThreePlus = 0;
  let totalRepeatLogs = 0;

  for (const item of completedAlbums) {
    if (item.logCount === 1) albumsLoggedOnce += 1;
    if (item.logCount >= 2) {
      albumsLoggedMultiple += 1;
      totalRepeatLogs += item.logCount - 1;
    }
    if (item.logCount >= 3) albumsLoggedThreePlus += 1;
  }

  const repeatStats: RepeatStats = {
    albumsLoggedOnce,
    albumsLoggedMultiple,
    albumsLoggedThreePlus,
    totalRepeatLogs,
    repeatRatePercent: uniqueAlbums > 0 ? Math.round((albumsLoggedMultiple / uniqueAlbums) * 100) : 0,
    avgLogsPerUniqueAlbum:
      uniqueAlbums > 0 ? Number((totalAlbumLogs / uniqueAlbums).toFixed(2)) : 0,
    avgAlbumsPerMusicVisit:
      musicVisits > 0 ? Number((totalAlbumLogs / musicVisits).toFixed(2)) : 0,
  };

  return {
    totalGymVisits,
    musicVisits,
    noneVisits,
    totalAlbumLogs,
    uniqueAlbums,
    uniqueArtists,
    inProgressAlbumsCount: inProgressAlbums.length,
    partialSessionCount,
    totalTracksLogged,
    inProgressAlbums,
    ...streaks,
    monthly,
    yearly,
    topAlbums,
    topArtists,
    repeatStats,
  };
}
