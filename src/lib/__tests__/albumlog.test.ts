import assert from 'node:assert/strict';
import test from 'node:test';
import {
  addDaysToDateStr,
  buildMonthGrid,
  diffDays,
  isValidDateStr,
} from '../date.ts';
import { buildDiaryAlbums, calculateStats, calculateStreaks } from '../stats.ts';
import { applyPendingQueue, reduceMutationQueue } from '../offline.ts';
import { planGuestMigration } from '../migration.ts';
import {
  collectCompletedListenEvents,
  computeAlbumProgress,
  computeSelectionPreview,
  deduplicateTrackCompletions,
  findMatchingDiaryAlbum,
  formatTrackRangeLabel,
  makeTrackKey,
  partitionTrackKeysForSessionDate,
  reconcileTrackPanelSubmit,
} from '../progress.ts';
import {
  buildAtmospherePaletteFromRgb,
  extractDominantRgbFromPixels,
  findAtmosphereAlbum,
  makeAtmosphereSourceKey,
  rgbToHsl,
} from '../albumTheme.ts';
import {
  formatResolutionLabel,
  getArtworkCandidates,
  isCustomArtworkDataUrl,
  isSafeArtworkUrl,
  isValidAlbumKey,
  parseAlbumSource,
  upgradeCoverArtUrl,
  upgradeItunesArtworkUrl,
} from '../artwork.ts';
import {
  hasRelevantFullAlbumResult,
  hasRelevantResult,
  isCandidateRelevant,
  isSongCandidateRelevant,
  normalizeMatchText,
  rankAndDeduplicateResults,
  scoreAlbumCandidate,
  tokenFuzzySimilarity,
} from '../../server/providers/matching.ts';
import {
  DEFAULT_ITUNES_STOREFRONT,
  getItunesStorefront,
  searchItunesAlbums,
} from '../../server/providers/itunes.ts';
import {
  buildSearchCacheKey,
  searchAlbumsMultiProvider,
  type SearchCacheAdapter,
} from '../../server/providers/orchestrator.ts';
import { MusicBrainzError } from '../../server/musicbrainz.ts';
import {
  DEFAULT_ALLOWED_CORS_ORIGINS,
  getAllowedCorsOrigins,
  isAllowedCorsOrigin,
} from '../../server/cors.ts';
import { normalizeApiBaseUrl, resolveApiUrl } from '../apiBase.ts';
import { friendlyAuthError } from '../authErrors.ts';
import type { MetadataProvider } from '../../server/providers/types.ts';
import type {
  AlbumRecord,
  AlbumTrack,
  GymSessionRecord,
  MetadataProviderName,
  MusicBrainzSearchResult,
  PendingMutation,
  TrackCompletionRecord,
} from '../../types.ts';

function makeAlbum(id: number, rgId: string, title: string, artistName: string, year = '2020'): AlbumRecord {
  return {
    id,
    musicbrainzReleaseGroupId: rgId,
    musicbrainzReleaseId: null,
    title,
    artistName,
    releaseDate: `${year}-01-01`,
    artworkUrl: null,
    trackCount: 10,
    primaryType: 'Album',
    createdAt: '2026-12-23T00:00:00.000Z',
  };
}

function makeSession(id: number, sessionDate: string, albums: AlbumRecord[]): GymSessionRecord {
  return {
    id,
    profileId: 1,
    sessionDate,
    createdAt: `${sessionDate}T10:00:00.000Z`,
    updatedAt: `${sessionDate}T10:00:00.000Z`,
    logs: albums.map((album, idx) => ({
      id: id * 100 + idx,
      gymSessionId: id,
      albumId: album.id,
      sortOrder: idx,
      createdAt: `${sessionDate}T10:00:00.000Z`,
      album,
    })),
  };
}

test('Prompt canonical example: Dec 24 (3 albums), Dec 25 (None), Dec 26 (no session)', () => {
  const a1 = makeAlbum(1, 'rg-1', 'Discovery', 'Daft Punk', '2001');
  const a2 = makeAlbum(2, 'rg-2', 'Blonde', 'Frank Ocean', '2016');
  const a3 = makeAlbum(3, 'rg-3', 'Currents', 'Tame Impala', '2015');

  const sessions: GymSessionRecord[] = [
    makeSession(1, '2026-12-24', [a1, a2, a3]),
    makeSession(2, '2026-12-25', []), // None session
    // Dec 26 has no session
  ];

  const stats = calculateStats(sessions, '2026-12-26');
  assert.equal(stats.totalGymVisits, 2);
  assert.equal(stats.musicVisits, 1);
  assert.equal(stats.noneVisits, 1);
  assert.equal(stats.totalAlbumLogs, 3);
  assert.equal(stats.uniqueAlbums, 3);
  assert.equal(stats.uniqueArtists, 3);
  // Streak is active on Dec 26 because Dec 25 (None!) was yesterday
  assert.equal(stats.currentStreak, 2);
  assert.equal(stats.longestStreak, 2);
});

test('Same album logged across multiple dates counts as multiple logs, 1 unique album', () => {
  const a1 = makeAlbum(1, 'rg-1', 'In Rainbows', 'Radiohead', '2007');
  const a2 = makeAlbum(2, 'rg-2', 'Kid A', 'Radiohead', '2000');

  const sessions = [
    makeSession(1, '2026-12-20', [a1]),
    makeSession(2, '2026-12-22', [a1, a2]),
    makeSession(3, '2026-12-23', [a1]),
  ];

  const stats = calculateStats(sessions, '2026-12-23');
  assert.equal(stats.totalGymVisits, 3);
  assert.equal(stats.totalAlbumLogs, 4);
  assert.equal(stats.uniqueAlbums, 2);
  assert.equal(stats.uniqueArtists, 1);
  assert.equal(stats.repeatStats.albumsLoggedMultiple, 1);
  assert.equal(stats.repeatStats.albumsLoggedThreePlus, 1);
  assert.equal(stats.repeatStats.totalRepeatLogs, 2);
  assert.equal(stats.repeatStats.repeatRatePercent, 50);

  const diary = buildDiaryAlbums(sessions);
  assert.equal(diary[0].album.title, 'In Rainbows');
  assert.equal(diary[0].logCount, 3);
  assert.deepEqual(diary[0].dates, ['2026-12-23', '2026-12-22', '2026-12-20']);
});

test('None sessions count toward attendance streaks and break only on missing dates', () => {
  const streak = calculateStreaks(
    ['2026-12-01', '2026-12-02', '2026-12-03', '2026-12-04', '2026-12-10', '2026-12-11', '2026-12-12'],
    '2026-12-12',
  );
  assert.equal(streak.longestStreak, 4);
  assert.equal(streak.longestStreakStart, '2026-12-01');
  assert.equal(streak.longestStreakEnd, '2026-12-04');
  assert.equal(streak.currentStreak, 3);
  assert.equal(streak.currentStreakStart, '2026-12-10');
  assert.equal(streak.currentStreakEnd, '2026-12-12');

  // If today and yesterday are both absent, current streak resets to 0
  const broken = calculateStreaks(['2026-12-10', '2026-12-11'], '2026-12-13');
  assert.equal(broken.currentStreak, 0);
  assert.equal(broken.longestStreak, 2);
});

test('Date arithmetic avoids UTC/DST shifts across month and leap-year boundaries', () => {
  assert.equal(isValidDateStr('2024-02-29'), true);
  assert.equal(isValidDateStr('2026-02-29'), false);
  assert.equal(addDaysToDateStr('2026-12-31', 1), '2027-01-01');
  assert.equal(addDaysToDateStr('2026-01-01', -1), '2025-12-31');
  assert.equal(addDaysToDateStr('2024-02-28', 1), '2024-02-29');
  assert.equal(diffDays('2026-03-10', '2026-03-07'), 3); // crosses US DST spring-forward cleanly
  const grid = buildMonthGrid(2026, 12);
  assert.equal(grid.length % 7, 0);
  assert.ok(grid.some((c) => c.dateStr === '2026-12-25' && c.inMonth));
});

test('Offline queue applies pending edits, None sessions, and deletions deterministically', () => {
  const a1 = makeAlbum(1, 'rg-1', 'Discovery', 'Daft Punk', '2001');
  const base = [makeSession(1, '2026-12-20', [a1])];
  const queue: PendingMutation[] = [
    {
      id: 'm1',
      type: 'upsert_session',
      sessionDate: '2026-12-21',
      createdAt: '2026-12-21T10:00:00.000Z',
      payload: { mode: 'none', albums: [] },
    },
    {
      id: 'm2',
      type: 'upsert_session',
      sessionDate: '2026-12-22',
      createdAt: '2026-12-22T10:00:00.000Z',
      payload: {
        mode: 'music',
        albums: [
          {
            musicbrainzReleaseGroupId: 'rg-1',
            title: 'Discovery',
            artistName: 'Daft Punk',
          },
          // Intentional duplicate inside same session must be deduplicated
          {
            musicbrainzReleaseGroupId: 'rg-1',
            title: 'Discovery',
            artistName: 'Daft Punk',
          },
        ],
      },
    },
    {
      id: 'm3',
      type: 'delete_session',
      sessionDate: '2026-12-20',
      createdAt: '2026-12-22T11:00:00.000Z',
    },
  ];

  const merged = applyPendingQueue(base, queue);
  assert.equal(merged.length, 2);
  assert.equal(merged[0].sessionDate, '2026-12-22');
  assert.equal(merged[0].logs.length, 1);
  assert.equal(merged[0].pendingSync, true);
  assert.equal(merged[1].sessionDate, '2026-12-21');
  assert.equal(merged[1].logs.length, 0);
  assert.equal(merged[1].pendingSync, true);
});

test('Guest-to-account migration creates new dates, merges overlapping albums without duplicates, and skips identical sessions', () => {
  const a1 = makeAlbum(1, 'rg-1', 'Discovery', 'Daft Punk', '2001');
  const a2 = makeAlbum(2, 'rg-2', 'Blonde', 'Frank Ocean', '2016');
  const a3 = makeAlbum(3, 'rg-3', 'Currents', 'Tame Impala', '2015');

  const guest: GymSessionRecord[] = [
    makeSession(1, '2026-12-20', [a1]), // identical to cloud -> skip
    makeSession(2, '2026-12-21', [a1, a2]), // overlaps with cloud [a1] -> merge [a1, a2]
    makeSession(3, '2026-12-22', []), // None session only in guest -> create as None
    makeSession(4, '2026-12-23', [a3]), // music session only in guest -> create
  ];

  const cloud: GymSessionRecord[] = [
    makeSession(10, '2026-12-20', [a1]),
    makeSession(11, '2026-12-21', [a1]),
  ];

  const plan = planGuestMigration(guest, cloud);
  assert.equal(plan.newDatesCount, 2);
  assert.equal(plan.mergedDatesCount, 1);
  assert.equal(plan.skippedIdenticalCount, 1);
  assert.equal(plan.toUploadCount, 3);

  const byDate = new Map(plan.actions.map((a) => [a.sessionDate, a]));
  assert.equal(byDate.get('2026-12-20')?.kind, 'skip_identical');
  assert.equal(byDate.get('2026-12-21')?.kind, 'merge');
  assert.equal(byDate.get('2026-12-21')?.albums.length, 2);
  assert.deepEqual(
    byDate.get('2026-12-21')?.albums.map((a) => a.musicbrainzReleaseGroupId),
    ['rg-1', 'rg-2'],
  );
  assert.equal(byDate.get('2026-12-22')?.kind, 'create');
  assert.equal(byDate.get('2026-12-22')?.mode, 'none');
  assert.equal(byDate.get('2026-12-22')?.albums.length, 0);
  assert.equal(byDate.get('2026-12-23')?.kind, 'create');
  assert.equal(byDate.get('2026-12-23')?.mode, 'music');
  assert.equal(byDate.get('2026-12-23')?.albums.length, 1);
});

test('Artwork URL upgrade prefers 1200px, preserves custom data URLs, and builds safe fallback order', () => {
  const rgId = 'fc023a2d-7ddb-3911-9ee8-a819a5fae4f1';
  const relId = '30649153-1500-410f-9ecc-0199647f6d88';
  const legacyUrl = `https://coverartarchive.org/release-group/${rgId}/front-500`;
  const upgraded = upgradeCoverArtUrl(legacyUrl, '1200');
  assert.equal(upgraded, `https://coverartarchive.org/release-group/${rgId}/front-1200`);

  const legacy250 = `https://coverartarchive.org/release-group/${rgId}/front-250`;
  assert.equal(
    upgradeCoverArtUrl(legacy250, '1200'),
    `https://coverartarchive.org/release-group/${rgId}/front-1200`,
  );

  const candidates = getArtworkCandidates({
    artworkUrl: legacyUrl,
    releaseGroupId: rgId,
    releaseId: relId,
    preferSize: '1200',
  });
  assert.deepEqual(candidates, [
    `https://coverartarchive.org/release-group/${rgId}/front-1200`,
    `https://coverartarchive.org/release/${relId}/front-1200`,
    `https://coverartarchive.org/release-group/${rgId}/front`,
    `https://coverartarchive.org/release/${relId}/front`,
    `https://coverartarchive.org/release-group/${rgId}/front-500`,
    `https://coverartarchive.org/release/${relId}/front-500`,
  ]);

  const thumbCandidates = getArtworkCandidates({
    artworkUrl: upgraded,
    releaseGroupId: rgId,
    releaseId: relId,
    preferSize: '500',
  });
  assert.equal(thumbCandidates[0], `https://coverartarchive.org/release-group/${rgId}/front-500`);

  // Tiny valid PNG base64 sample
  const customPng = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==';
  assert.equal(isCustomArtworkDataUrl(customPng), true);
  assert.equal(isSafeArtworkUrl(customPng), true);
  assert.equal(upgradeCoverArtUrl(customPng, '1200'), customPng);
  assert.equal(
    getArtworkCandidates({ artworkUrl: customPng, releaseGroupId: rgId, preferSize: '1200' })[0],
    customPng,
  );

  // Reject unsafe schemes and SVGs
  assert.equal(isCustomArtworkDataUrl('data:image/svg+xml;base64,PHN2Zz48L3N2Zz4='), false);
  assert.equal(isSafeArtworkUrl('javascript:alert(1)'), false);
  assert.equal(isSafeArtworkUrl('https://evil.example.com/cover.jpg'), false);

  assert.equal(formatResolutionLabel(1200, 1200, false), '1200 × 1200 px');
  assert.equal(formatResolutionLabel(500, 500, false), '500 × 500 px · Low-res source');
  assert.equal(formatResolutionLabel(1000, 1000, true), 'Custom · 1000 × 1000 px');
});

test('Offline queue applies set_artwork mutations across all sessions containing the album', () => {
  const a1 = makeAlbum(1, 'rg-1', 'Roja', 'A. R. Rahman', '1992');
  const a2 = makeAlbum(2, 'rg-2', 'Bombay', 'A. R. Rahman', '1995');
  const base = [
    makeSession(1, '2026-12-20', [a1]),
    makeSession(2, '2026-12-22', [a1, a2]),
  ];
  const customPng = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==';
  const merged = applyPendingQueue(base, [
    {
      id: 'm-art',
      type: 'set_artwork',
      sessionDate: '2026-12-22',
      createdAt: '2026-12-22T12:00:00.000Z',
      payload: { musicbrainzReleaseGroupId: 'rg-1', artworkDataUrl: customPng },
    },
  ]);

  assert.equal(merged[0].logs[0].album.artworkUrl, customPng);
  assert.equal(merged[0].logs[1].album.artworkUrl, null);
  assert.equal(merged[1].logs[0].album.artworkUrl, customPng);
  assert.equal(merged[0].pendingSync, true);
  assert.equal(merged[1].pendingSync, true);
});

test('Future-dated sessions are excluded from both current and longest streak calculations', () => {
  const streak = calculateStreaks(
    ['2026-12-20', '2026-12-21', '2026-12-25', '2026-12-26', '2026-12-27', '2026-12-28'],
    '2026-12-21',
  );
  assert.equal(streak.currentStreak, 2);
  assert.equal(streak.longestStreak, 2);
  assert.equal(streak.longestStreakStart, '2026-12-20');
  assert.equal(streak.longestStreakEnd, '2026-12-21');
});

test('buildDiaryAlbums preserves custom artwork when merging metadata from another session', () => {
  const customPng = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==';
  const customNoTracks: AlbumRecord = {
    ...makeAlbum(1, 'rg-custom', 'Vikram', 'Anirudh Ravichander', '2022'),
    trackCount: null,
    artworkUrl: customPng,
  };
  const remoteWithTracks: AlbumRecord = {
    ...makeAlbum(1, 'rg-custom', 'Vikram', 'Anirudh Ravichander', '2022'),
    trackCount: 5,
    artworkUrl: 'https://coverartarchive.org/release-group/rg-custom/front-1200',
  };

  const diary = buildDiaryAlbums([
    makeSession(1, '2026-12-22', [customNoTracks]),
    makeSession(2, '2026-12-20', [remoteWithTracks]),
  ]);

  assert.equal(diary.length, 1);
  assert.equal(diary[0].album.artworkUrl, customPng);
  assert.equal(diary[0].album.trackCount, 5);
});

test('reduceMutationQueue reconciles offline negative-ID removals without blocking sync queue', () => {
  const addedQueue = reduceMutationQueue([], {
    id: 'm1',
    type: 'add_album',
    sessionDate: '2026-12-22',
    createdAt: '2026-12-22T10:00:00.000Z',
    payload: {
      album: {
        musicbrainzReleaseGroupId: 'rg-temp',
        title: 'Starboy',
        artistName: 'The Weeknd',
      },
    },
  });
  const afterRemove = reduceMutationQueue(addedQueue, {
    id: 'm2',
    type: 'remove_album',
    sessionDate: '2026-12-22',
    createdAt: '2026-12-22T10:05:00.000Z',
    payload: { albumId: -2, musicbrainzReleaseGroupId: 'rg-temp' },
  });
  assert.equal(afterRemove.length, 0);

  // Removing from a queued upsert_session updates albums list and flips empty session to mode: 'none'
  const upsertQueue: PendingMutation[] = [
    {
      id: 'm3',
      type: 'upsert_session',
      sessionDate: '2026-12-23',
      createdAt: '2026-12-23T10:00:00.000Z',
      payload: {
        mode: 'music',
        albums: [
          {
            musicbrainzReleaseGroupId: 'rg-only',
            title: 'Dawn FM',
            artistName: 'The Weeknd',
          },
        ],
      },
    },
  ];
  const updatedUpsert = reduceMutationQueue(upsertQueue, {
    id: 'm4',
    type: 'remove_album',
    sessionDate: '2026-12-23',
    createdAt: '2026-12-23T10:05:00.000Z',
    payload: { albumId: -5, musicbrainzReleaseGroupId: 'rg-only' },
  });
  assert.equal(updatedUpsert.length, 1);
  assert.equal(updatedUpsert[0].type, 'upsert_session');
  assert.equal(updatedUpsert[0].payload?.mode, 'none');
  assert.deepEqual(updatedUpsert[0].payload?.albums, []);

  // Orphan negative-ID remove_album is discarded rather than stalling sync
  const orphanRemoved = reduceMutationQueue([], {
    id: 'm5',
    type: 'remove_album',
    sessionDate: '2026-12-24',
    createdAt: '2026-12-24T10:00:00.000Z',
    payload: { albumId: -9, musicbrainzReleaseGroupId: 'rg-orphan' },
  });
  assert.equal(orphanRemoved.length, 0);

  // Positive real server album ID without queued upsert/add is preserved for DELETE
  const serverDelete = reduceMutationQueue([], {
    id: 'm6',
    type: 'remove_album',
    sessionDate: '2026-12-24',
    createdAt: '2026-12-24T10:01:00.000Z',
    payload: { albumId: 42, musicbrainzReleaseGroupId: 'rg-real' },
  });
  assert.equal(serverDelete.length, 1);
  assert.equal(serverDelete[0].payload?.albumId, 42);
});

test('Multi-provider album keys, Spotify/iTunes artwork allowlist, and non-CAA fallback guard', () => {
  const spKey = 'spotify:album:2nLOHgzXzwFEpl62zAgCEC';
  const itKey = 'itunes:album:1603164027';
  const mbKey = 'fc023a2d-7ddb-3911-9ee8-a819a5fae4f1';

  assert.equal(isValidAlbumKey(spKey), true);
  assert.equal(isValidAlbumKey(itKey), true);
  assert.equal(isValidAlbumKey(mbKey), true);
  assert.equal(isValidAlbumKey('spotify:album:bad'), false);
  assert.equal(isValidAlbumKey('itunes:album:abc'), false);
  assert.equal(isValidAlbumKey('javascript:alert(1)'), false);

  assert.equal(parseAlbumSource(spKey).label, 'Spotify');
  assert.equal(parseAlbumSource(itKey).label, 'Apple Music');
  assert.equal(parseAlbumSource(mbKey).label, 'MusicBrainz');

  const spArt = 'https://i.scdn.co/image/ab67616d0000b2734ab2520c2c77a1d66b9ee21d';
  const itArt100 =
    'https://is1-ssl.mzstatic.com/image/thumb/Music116/v4/92/14/e3/9214e352-3322-3708-4903-cf5059c4985f/21UM1IM58861.rgb.jpg/100x100bb.jpg';

  assert.equal(isSafeArtworkUrl(spArt), true);
  assert.equal(isSafeArtworkUrl(itArt100), true);
  assert.equal(isSafeArtworkUrl('https://cdn.evil-example.com/image.jpg'), false);

  assert.equal(
    upgradeItunesArtworkUrl(itArt100, '1200'),
    'https://is1-ssl.mzstatic.com/image/thumb/Music116/v4/92/14/e3/9214e352-3322-3708-4903-cf5059c4985f/21UM1IM58861.rgb.jpg/1200x1200bb.jpg',
  );

  // Small search-row candidates prefer 300px for iTunes; full display prefers 1200px
  const thumbCands = getArtworkCandidates({ artworkUrl: itArt100, releaseGroupId: itKey, preferSize: '500' });
  assert.ok(thumbCands[0].endsWith('/300x300bb.jpg'));
  const displayCands = getArtworkCandidates({ artworkUrl: itArt100, releaseGroupId: itKey, preferSize: '1200' });
  assert.ok(displayCands[0].endsWith('/1200x1200bb.jpg'));

  // Never generate bogus coverartarchive.org URLs for Spotify or iTunes IDs
  assert.deepEqual(
    getArtworkCandidates({ artworkUrl: null, releaseGroupId: spKey, preferSize: '1200' }),
    [],
  );
  assert.deepEqual(
    getArtworkCandidates({ artworkUrl: null, releaseGroupId: itKey, preferSize: '1200' }),
    [],
  );
});

test('Provider matching normalizes Tamil/composer variants, ranks exact matches first, and keeps distinct editions', () => {
  assert.equal(normalizeMatchText('A. R. Rahman'), normalizeMatchText('A.R. Rahman'));
  assert.equal(normalizeMatchText('Café del Mar'), 'cafe del mar');

  const candidates: MusicBrainzSearchResult[] = [
    {
      musicbrainzReleaseGroupId: 'itunes:album:1',
      musicbrainzReleaseId: null,
      title: 'Starboy',
      artistName: 'Pompis',
      releaseDate: '2014-10-27',
      artworkUrl: '',
      trackCount: 10,
      primaryType: 'Album',
      score: 0,
      provider: 'itunes',
    },
    {
      musicbrainzReleaseGroupId: 'itunes:album:2',
      musicbrainzReleaseId: null,
      title: 'Starboy (Karaoke Tribute)',
      artistName: 'Various Artists',
      releaseDate: '2017-01-01',
      artworkUrl: '',
      trackCount: 1,
      primaryType: 'Album',
      score: 0,
      provider: 'itunes',
    },
    {
      musicbrainzReleaseGroupId: 'itunes:album:3',
      musicbrainzReleaseId: null,
      title: 'Starboy',
      artistName: 'The Weeknd',
      releaseDate: '2016-11-25',
      artworkUrl: '',
      trackCount: 18,
      primaryType: 'Album',
      score: 0,
      provider: 'itunes',
    },
    {
      musicbrainzReleaseGroupId: 'itunes:album:4',
      musicbrainzReleaseId: null,
      title: 'Starboy (Deluxe)',
      artistName: 'The Weeknd',
      releaseDate: '2016-11-25',
      artworkUrl: '',
      trackCount: 24,
      primaryType: 'Album',
      score: 0,
      provider: 'itunes',
    },
    // Exact duplicate with different provider ID should deduplicate
    {
      musicbrainzReleaseGroupId: 'itunes:album:5',
      musicbrainzReleaseId: null,
      title: 'Starboy',
      artistName: 'The Weeknd',
      releaseDate: '2016-11-25',
      artworkUrl: '',
      trackCount: 18,
      primaryType: 'Album',
      score: 0,
      provider: 'itunes',
    },
  ];

  const ranked = rankAndDeduplicateResults('The Weeknd Starboy', candidates);
  assert.equal(ranked[0].artistName, 'The Weeknd');
  assert.equal(ranked[0].title, 'Starboy');
  // Standard AND Deluxe editions must both remain preserved
  assert.ok(ranked.some((r) => r.title === 'Starboy (Deluxe)'));
  // Exact duplicate entry (itunes:album:5) must be removed
  assert.equal(ranked.filter((r) => r.title === 'Starboy' && r.artistName === 'The Weeknd').length, 1);
  // Karaoke noise must fall to the bottom
  assert.equal(ranked[ranked.length - 1].title, 'Starboy (Karaoke Tribute)');

  assert.equal(hasRelevantResult('Roja A.R. Rahman', [
    {
      musicbrainzReleaseGroupId: 'itunes:album:9',
      musicbrainzReleaseId: null,
      title: 'Roja (Original Motion Picture Soundtrack)',
      artistName: 'A. R. Rahman',
      releaseDate: '1992-07-27',
      artworkUrl: '',
      trackCount: 12,
      primaryType: 'Album',
      score: 0,
    },
  ]), true);
  assert.equal(hasRelevantResult('zzxq9876nonexistentalbum44', [
    {
      musicbrainzReleaseGroupId: 'itunes:album:10',
      musicbrainzReleaseId: null,
      title: 'Discovery',
      artistName: 'Daft Punk',
      releaseDate: '2001-03-12',
      artworkUrl: '',
      trackCount: 14,
      primaryType: 'Album',
      score: 0,
    },
  ]), false);
});

test('iTunes storefront defaults to IN when missing, empty, or invalid and supports override', () => {
  const previous = process.env['ITUNES_STOREFRONT'];
  try {
    delete process.env['ITUNES_STOREFRONT'];
    assert.equal(DEFAULT_ITUNES_STOREFRONT, 'IN');
    assert.equal(getItunesStorefront(), 'IN');

    process.env['ITUNES_STOREFRONT'] = '   ';
    assert.equal(getItunesStorefront(), 'IN');

    process.env['ITUNES_STOREFRONT'] = 'INDIA';
    assert.equal(getItunesStorefront(), 'IN');

    process.env['ITUNES_STOREFRONT'] = ' us ';
    assert.equal(getItunesStorefront(), 'US');
  } finally {
    if (previous === undefined) {
      delete process.env['ITUNES_STOREFRONT'];
    } else {
      process.env['ITUNES_STOREFRONT'] = previous;
    }
  }
});

test('buildSearchCacheKey scopes by normalized query, effective provider order, and storefront', () => {
  const registry: Record<MetadataProviderName, MetadataProvider> = {
    itunes: {
      name: 'itunes',
      isConfigured: () => true,
      searchAlbums: async () => ({ ok: true, provider: 'itunes', results: [], cached: false, latencyMs: 1 }),
    },
    musicbrainz: {
      name: 'musicbrainz',
      isConfigured: () => true,
      searchAlbums: async () => ({ ok: true, provider: 'musicbrainz', results: [], cached: false, latencyMs: 1 }),
    },
    spotify: {
      name: 'spotify',
      isConfigured: () => false,
      searchAlbums: async () => ({ ok: true, provider: 'spotify', results: [], cached: false, latencyMs: 1 }),
    },
  };

  const inKey = buildSearchCacheKey('Roja A. R. Rahman', {
    order: ['itunes', 'musicbrainz'],
    storefront: 'IN',
    registry,
  });
  const normalizedVariant = buildSearchCacheKey('  roja   a.r. rahman  ', {
    order: ['itunes', 'musicbrainz'],
    storefront: 'in',
    registry,
  });
  assert.equal(inKey.cacheKey, normalizedVariant.cacheKey);

  // Different storefronts produce distinct keys
  const usKey = buildSearchCacheKey('Roja A. R. Rahman', {
    order: ['itunes', 'musicbrainz'],
    storefront: 'US',
    registry,
  });
  assert.notEqual(inKey.cacheKey, usKey.cacheKey);

  // Different provider orders produce distinct keys
  const reversedKey = buildSearchCacheKey('Roja A. R. Rahman', {
    order: ['musicbrainz', 'itunes'],
    storefront: 'IN',
    registry,
  });
  assert.notEqual(inKey.cacheKey, reversedKey.cacheKey);

  // Non-iTunes provider order omits sf= segment
  const mbOnlyKey = buildSearchCacheKey('Roja A. R. Rahman', {
    order: ['musicbrainz'],
    storefront: 'US',
    registry,
  });
  assert.equal(mbOnlyKey.storefront, undefined);
  assert.equal(mbOnlyKey.cacheKey.includes('sf='), false);

  // Unconfigured provider is excluded from effectiveOrder so cache isn't fragmented
  const withUnconfiguredSpotify = buildSearchCacheKey('Roja A. R. Rahman', {
    order: ['spotify', 'itunes', 'musicbrainz'],
    storefront: 'IN',
    registry,
  });
  assert.deepEqual(withUnconfiguredSpotify.effectiveOrder, ['itunes', 'musicbrainz']);
  assert.equal(withUnconfiguredSpotify.cacheKey, inKey.cacheKey);
});

test('Orchestrator recovers relevant stale cache after earlier empty + fallback failure without caching empty miss', async () => {
  const dawnFm: MusicBrainzSearchResult = {
    musicbrainzReleaseGroupId: 'itunes:album:1603171516',
    musicbrainzReleaseId: null,
    title: 'Dawn FM',
    artistName: 'The Weeknd',
    releaseDate: '2022-01-07',
    artworkUrl: '',
    trackCount: 16,
    primaryType: 'Album',
    score: 100,
    provider: 'itunes',
  };

  const setCalls: Array<{ key: string; results: MusicBrainzSearchResult[] }> = [];
  const cacheAdapter: SearchCacheAdapter = {
    getFresh: async () => null,
    getStale: async (key) => (key.includes('dawn fm') ? [dawnFm] : null),
    set: async (key, results) => {
      setCalls.push({ key, results });
    },
  };

  const registry: Record<MetadataProviderName, MetadataProvider> = {
    itunes: {
      name: 'itunes',
      isConfigured: () => true,
      searchAlbums: async () => ({ ok: true, provider: 'itunes', results: [], cached: false, latencyMs: 5 }),
    },
    musicbrainz: {
      name: 'musicbrainz',
      isConfigured: () => true,
      searchAlbums: async () => ({
        ok: false,
        provider: 'musicbrainz',
        kind: 'upstream_busy',
        message: 'MusicBrainz is temporarily overloaded (HTTP 503).',
        httpStatus: 503,
        retryAfterSeconds: 2,
        latencyMs: 12,
      }),
    },
    spotify: {
      name: 'spotify',
      isConfigured: () => false,
      searchAlbums: async () => ({ ok: true, provider: 'spotify', results: [], cached: false, latencyMs: 1 }),
    },
  };

  const response = await searchAlbumsMultiProvider('Dawn FM', {
    forceOrder: ['itunes', 'musicbrainz'],
    storefront: 'IN',
    registry,
    cacheAdapter,
    memCache: new Map(),
    inFlightMap: new Map(),
  });

  assert.equal(response.cached, true);
  assert.equal(response.stale, true);
  assert.equal(response.fallbackUsed, true);
  assert.equal(response.results.length, 1);
  assert.equal(response.results[0].title, 'Dawn FM');
  assert.equal(setCalls.length, 0);

  // Unrelated stale cache must NOT be returned, and partial empty miss must NOT be cached
  const unrelatedCache: SearchCacheAdapter = {
    getFresh: async () => null,
    getStale: async () => [dawnFm],
    set: async (key, results) => {
      setCalls.push({ key, results });
    },
  };
  const unrelatedRes = await searchAlbumsMultiProvider('zzxq9876nonexistent', {
    forceOrder: ['itunes', 'musicbrainz'],
    storefront: 'IN',
    registry,
    cacheAdapter: unrelatedCache,
    memCache: new Map(),
    inFlightMap: new Map(),
  });
  assert.deepEqual(unrelatedRes.results, []);
  assert.equal(unrelatedRes.stale, undefined);
  assert.equal(setCalls.length, 0);
});

test('Orchestrator preserves retry error when all providers fail, caches clean empties, and dedupes in-flight requests', async () => {
  const emptyCache: SearchCacheAdapter = {
    getFresh: async () => null,
    getStale: async () => null,
    set: async () => {},
  };

  // 1) All providers fail with no stale hit -> throws MusicBrainzError preserving retryable metadata
  const failingRegistry: Record<MetadataProviderName, MetadataProvider> = {
    itunes: {
      name: 'itunes',
      isConfigured: () => true,
      searchAlbums: async () => ({
        ok: false,
        provider: 'itunes',
        kind: 'timeout',
        message: 'Apple iTunes Search timed out.',
        latencyMs: 10,
      }),
    },
    musicbrainz: {
      name: 'musicbrainz',
      isConfigured: () => true,
      searchAlbums: async () => ({
        ok: false,
        provider: 'musicbrainz',
        kind: 'upstream_busy',
        message: 'MusicBrainz is temporarily overloaded (HTTP 503).',
        httpStatus: 503,
        retryAfterSeconds: 4,
        latencyMs: 10,
      }),
    },
    spotify: {
      name: 'spotify',
      isConfigured: () => false,
      searchAlbums: async () => ({ ok: true, provider: 'spotify', results: [], cached: false, latencyMs: 1 }),
    },
  };

  await assert.rejects(
    () =>
      searchAlbumsMultiProvider('Starboy', {
        forceOrder: ['itunes', 'musicbrainz'],
        storefront: 'IN',
        registry: failingRegistry,
        cacheAdapter: emptyCache,
        memCache: new Map(),
        inFlightMap: new Map(),
      }),
    (err: unknown) => {
      assert.ok(err instanceof MusicBrainzError);
      assert.equal(err.code, 'UPSTREAM_BUSY');
      assert.equal(err.httpStatus, 503);
      assert.equal(err.retryAfterSeconds, 4);
      assert.match(err.message, /503/);
      return true;
    },
  );

  // 2) Clean zero-result across all providers caches negative empty result
  const cachedEmpties: Array<{ key: string; results: MusicBrainzSearchResult[] }> = [];
  const cleanEmptyCache: SearchCacheAdapter = {
    getFresh: async () => null,
    getStale: async () => null,
    set: async (key, results) => {
      cachedEmpties.push({ key, results });
    },
  };
  const emptyRegistry: Record<MetadataProviderName, MetadataProvider> = {
    itunes: {
      name: 'itunes',
      isConfigured: () => true,
      searchAlbums: async () => ({ ok: true, provider: 'itunes', results: [], cached: false, latencyMs: 2 }),
    },
    musicbrainz: {
      name: 'musicbrainz',
      isConfigured: () => true,
      searchAlbums: async () => ({ ok: true, provider: 'musicbrainz', results: [], cached: false, latencyMs: 2 }),
    },
    spotify: {
      name: 'spotify',
      isConfigured: () => false,
      searchAlbums: async () => ({ ok: true, provider: 'spotify', results: [], cached: false, latencyMs: 1 }),
    },
  };
  const emptyRes = await searchAlbumsMultiProvider('NoSuchAlbumAnywhere99', {
    forceOrder: ['itunes', 'musicbrainz'],
    storefront: 'IN',
    registry: emptyRegistry,
    cacheAdapter: cleanEmptyCache,
    memCache: new Map(),
    inFlightMap: new Map(),
  });
  assert.deepEqual(emptyRes.results, []);
  assert.equal(cachedEmpties.length, 1);
  assert.deepEqual(cachedEmpties[0].results, []);

  // 3) Concurrent uncached calls share the same in-flight promise (provider called once)
  let providerCalls = 0;
  const kissLand: MusicBrainzSearchResult = {
    musicbrainzReleaseGroupId: 'itunes:album:690741956',
    musicbrainzReleaseId: null,
    title: 'Kiss Land',
    artistName: 'The Weeknd',
    releaseDate: '2013-09-10',
    artworkUrl: '',
    trackCount: 10,
    primaryType: 'Album',
    score: 100,
    provider: 'itunes',
  };
  const slowRegistry: Record<MetadataProviderName, MetadataProvider> = {
    itunes: {
      name: 'itunes',
      isConfigured: () => true,
      searchAlbums: async () => {
        providerCalls += 1;
        await new Promise((resolve) => setTimeout(resolve, 25));
        return { ok: true, provider: 'itunes', results: [kissLand], cached: false, latencyMs: 25 };
      },
    },
    musicbrainz: emptyRegistry.musicbrainz,
    spotify: emptyRegistry.spotify,
  };
  const sharedMem = new Map();
  const sharedInFlight = new Map();
  const [r1, r2] = await Promise.all([
    searchAlbumsMultiProvider('The Weeknd Kiss Land', {
      forceOrder: ['itunes', 'musicbrainz'],
      storefront: 'IN',
      registry: slowRegistry,
      cacheAdapter: emptyCache,
      memCache: sharedMem,
      inFlightMap: sharedInFlight,
    }),
    searchAlbumsMultiProvider('the weeknd kiss land', {
      forceOrder: ['itunes', 'musicbrainz'],
      storefront: 'in',
      registry: slowRegistry,
      cacheAdapter: emptyCache,
      memCache: sharedMem,
      inFlightMap: sharedInFlight,
    }),
  ]);
  assert.equal(providerCalls, 1);
  assert.equal(r1.results[0].title, 'Kiss Land');
  assert.equal(r2.results[0].title, 'Kiss Land');
});

test('resolveApiUrl preserves same-origin web paths and prefixes Android backend URL safely', () => {
  assert.equal(resolveApiUrl('/api/health', ''), '/api/health');
  assert.equal(resolveApiUrl('/api/search/albums?q=Roja', ''), '/api/search/albums?q=Roja');
  assert.equal(
    resolveApiUrl('/api/health', 'https://disclog.ai.studio/'),
    'https://disclog.ai.studio/api/health',
  );
  assert.equal(
    resolveApiUrl('api/sessions', 'https://disclog.ai.studio///'),
    'https://disclog.ai.studio/api/sessions',
  );
  // Reject unsafe schemes
  assert.equal(normalizeApiBaseUrl('javascript:alert(1)'), '');
  assert.equal(normalizeApiBaseUrl('http://insecure.example.com'), '');
  assert.equal(normalizeApiBaseUrl('http://localhost:3000'), 'http://localhost:3000');
  // Preserve already-absolute URLs
  assert.equal(
    resolveApiUrl('https://disclog.ai.studio/api/health', 'https://other.example.com'),
    'https://disclog.ai.studio/api/health',
  );
});

test('Scoped CORS allowlist allows Capacitor Android origin only and rejects wildcards or arbitrary origins', () => {
  assert.deepEqual(DEFAULT_ALLOWED_CORS_ORIGINS, ['https://localhost']);
  assert.deepEqual(getAllowedCorsOrigins(undefined), ['https://localhost']);
  assert.deepEqual(getAllowedCorsOrigins('*'), ['https://localhost']);
  assert.deepEqual(
    getAllowedCorsOrigins('https://localhost, *, https://staging.example.com/'),
    ['https://localhost', 'https://staging.example.com'],
  );

  assert.equal(isAllowedCorsOrigin('https://localhost', DEFAULT_ALLOWED_CORS_ORIGINS), true);
  assert.equal(isAllowedCorsOrigin('https://localhost/', DEFAULT_ALLOWED_CORS_ORIGINS), true);
  assert.equal(isAllowedCorsOrigin('https://evil.example.com', DEFAULT_ALLOWED_CORS_ORIGINS), false);
  assert.equal(isAllowedCorsOrigin('http://localhost', DEFAULT_ALLOWED_CORS_ORIGINS), false);
  assert.equal(isAllowedCorsOrigin('*', DEFAULT_ALLOWED_CORS_ORIGINS), false);
  assert.equal(isAllowedCorsOrigin(undefined, DEFAULT_ALLOWED_CORS_ORIGINS), false);
});

test('friendlyAuthError maps web and native Android Google Sign-In errors cleanly', () => {
  assert.equal(
    friendlyAuthError({ code: 'auth/popup-closed-by-user' }),
    'Sign-in was canceled before completion.',
  );
  assert.equal(
    friendlyAuthError({ code: 'auth/account-exists-with-different-credential' }),
    'An account already exists with this email using a different sign-in method. Sign in with email and password instead to keep your existing data.',
  );
  assert.equal(
    friendlyAuthError(new Error('GetCredentialCancellationException: activity is cancelled by the user.')),
    'Sign-in was canceled before completion.',
  );
  assert.equal(
    friendlyAuthError({ code: '12501', message: 'Sign-in failed' }),
    'Sign-in was canceled before completion.',
  );
  assert.equal(
    friendlyAuthError(new Error('NoCredentialException: No credentials available')),
    'No Google account is available on this device. Add a Google account in Android Settings and try again.',
  );
  assert.equal(
    friendlyAuthError(new Error('Google Sign-In failed: DEVELOPER_ERROR (code 10)')),
    'Google Sign-In is not configured for this APK yet. Verify the Android SHA-1 fingerprint and google-services.json in Firebase Console.',
  );
  assert.equal(
    friendlyAuthError(new Error('Resource default_web_client_id not found')),
    'Google Sign-In is not configured for this APK yet. Verify the Android SHA-1 fingerprint and google-services.json in Firebase Console.',
  );
  assert.equal(
    friendlyAuthError(new Error('Google Sign-In failed: missing ID token from native account picker.')),
    'Google did not return an ID token. Please try again.',
  );
  assert.equal(
    friendlyAuthError({ code: 'auth/network-request-failed' }),
    'Network error while signing in. Check your internet connection and try again.',
  );
  assert.equal(
    friendlyAuthError(new Error('A network error has occurred.')),
    'Network error while signing in. Check your internet connection and try again.',
  );
});

test('Orchestrator cools down overloaded fallback provider and skips fallback on aborted signal', async () => {
  let mbCalls = 0;
  const registry: Record<MetadataProviderName, MetadataProvider> = {
    itunes: {
      name: 'itunes',
      isConfigured: () => true,
      searchAlbums: async () => ({ ok: true, provider: 'itunes', results: [], cached: false, latencyMs: 3 }),
    },
    musicbrainz: {
      name: 'musicbrainz',
      isConfigured: () => true,
      searchAlbums: async () => {
        mbCalls += 1;
        return {
          ok: false,
          provider: 'musicbrainz',
          kind: 'upstream_busy',
          message: 'MusicBrainz is temporarily overloaded (HTTP 503).',
          httpStatus: 503,
          retryAfterSeconds: 15,
          latencyMs: 5,
        };
      },
    },
    spotify: {
      name: 'spotify',
      isConfigured: () => false,
      searchAlbums: async () => ({ ok: true, provider: 'spotify', results: [], cached: false, latencyMs: 1 }),
    },
  };
  const emptyCache: SearchCacheAdapter = {
    getFresh: async () => null,
    getStale: async () => null,
    set: async () => {},
  };
  const cooldownMap = new Map<MetadataProviderName, number>();

  // First call hits MusicBrainz fallback, sees 503, and records cooldown
  const first = await searchAlbumsMultiProvider('dangerous michael ac', {
    forceOrder: ['itunes', 'musicbrainz'],
    storefront: 'IN',
    registry,
    cacheAdapter: emptyCache,
    memCache: new Map(),
    inFlightMap: new Map(),
    cooldownMap,
  });
  assert.equal(mbCalls, 1);
  assert.deepEqual(first.results, []);
  assert.ok((cooldownMap.get('musicbrainz') ?? 0) > Date.now());

  // Second call while MusicBrainz is cooling down returns cleanly without hitting MusicBrainz again
  const second = await searchAlbumsMultiProvider('dangerous michael jack', {
    forceOrder: ['itunes', 'musicbrainz'],
    storefront: 'IN',
    registry,
    cacheAdapter: emptyCache,
    memCache: new Map(),
    inFlightMap: new Map(),
    cooldownMap,
  });
  assert.equal(mbCalls, 1);
  assert.deepEqual(second.results, []);

  // Aborted request skips fallback immediately even without cooldown
  cooldownMap.clear();
  const controller = new AbortController();
  controller.abort();
  await searchAlbumsMultiProvider('another aborted query', {
    forceOrder: ['itunes', 'musicbrainz'],
    storefront: 'IN',
    signal: controller.signal,
    registry,
    cacheAdapter: emptyCache,
    memCache: new Map(),
    inFlightMap: new Map(),
    cooldownMap,
  });
  assert.equal(mbCalls, 1);
});

test('hasRelevantResult rejects artist-only and karaoke/cover false positives while preserving real albums and editions', () => {
  const result = (
    id: string,
    title: string,
    artistName: string,
    primaryType = 'Album',
    releaseDate = '1991-11-26',
  ): MusicBrainzSearchResult => ({
    musicbrainzReleaseGroupId: `itunes:album:${id}`,
    musicbrainzReleaseId: null,
    title,
    artistName,
    releaseDate,
    artworkUrl: '',
    trackCount: 12,
    primaryType,
    score: 0,
    provider: 'itunes',
  });

  // Previously failing false positives MUST be rejected
  assert.equal(
    hasRelevantResult('Dangerous Michael Jackson', [
      result('1', "Michael Jackson's Vision", 'Michael Jackson', 'Album', '2010-11-22'),
      result('2', 'Diamonds are Invincible', 'Michael Jackson & Mark Ronson', 'Album', '2018-08-29'),
      result('3', 'Slave to the Rhythm (Audien Remix Radio Edit)', 'Michael Jackson', 'Single', '2014-05-02'),
      result('4', 'Dangerous', 'Yandel', 'Album', '2015-11-06'),
      result(
        '5',
        'Dangerous (Originally Performed by Michael Jackson) [Instrumental Version]',
        'Troy Tha Studio Rat',
        'Album',
        '2026-01-01',
      ),
    ]),
    false,
  );

  assert.equal(
    hasRelevantResult('Blonde Frank Ocean', [
      result('10', 'Novacane', 'Frank Ocean', 'Album', '2011-05-31'),
      result('11', 'Swim Good', 'Frank Ocean', 'Album', '2011-10-18'),
      result('12', 'Thinkin Bout You', 'Frank Ocean', 'Album', '2012-04-17'),
    ]),
    false,
  );

  // Actual albums and alternate editions MUST be accepted
  assert.equal(
    hasRelevantResult('Dangerous Michael Jackson', [
      result('322847038', 'Dangerous', 'Michael Jackson', 'Album', '1991-11-26'),
    ]),
    true,
  );
  assert.equal(
    hasRelevantResult('Dangerous Michael Jackson', [
      result('655260476', 'Dangerous (Special Edition)', 'Michael Jackson', 'Album', '2001-10-16'),
    ]),
    true,
  );
  assert.equal(
    hasRelevantResult('Blonde Frank Ocean', [
      result('1146195596', 'Blonde', 'Frank Ocean', 'Album', '2016-08-20'),
    ]),
    true,
  );

  // Tamil albums (including spaced vs dotted initials) and multi-decade classics
  assert.equal(
    hasRelevantResult('Alaipayuthey A R Rahman', [
      result('20', 'Alaipayuthey (Original Motion Picture Soundtrack)', 'A. R. Rahman', 'Album', '2000-03-14'),
    ]),
    true,
  );
  assert.equal(
    hasRelevantResult('Alaipayuthey A R Rahman', [
      result('21', 'Alaipayuthey', 'Ambi Subramaniam', 'Album', '2022-01-01'),
    ]),
    false,
  );
  assert.equal(
    hasRelevantResult('Paiyaa Yuvan Shankar Raja', [
      result('22', 'Paiyaa (Original Motion Picture Soundtrack)', 'Yuvan Shankar Raja', 'Album', '2010-02-12'),
    ]),
    true,
  );
  assert.equal(
    hasRelevantResult('Vikram Anirudh', [
      result('23', 'Vikram (Original Motion Picture Soundtrack)', 'Anirudh Ravichander', 'Album', '2022-05-15'),
    ]),
    true,
  );
  // Singles alone satisfy hasRelevantResult but NOT hasRelevantFullAlbumResult (so recovery triggers)
  assert.equal(
    hasRelevantResult('Vikram Anirudh', [
      result('24', 'Pathala Pathala (From "Vikram")', 'Anirudh Ravichander', 'Single', '2022-05-11'),
    ]),
    true,
  );
  assert.equal(
    hasRelevantFullAlbumResult('Vikram Anirudh', [
      result('24', 'Pathala Pathala (From "Vikram")', 'Anirudh Ravichander', 'Single', '2022-05-11'),
    ]),
    false,
  );

  assert.equal(
    hasRelevantResult('Thriller Michael Jackson', [
      result('25', 'Thriller', 'Michael Jackson', 'Album', '1982-11-30'),
    ]),
    true,
  );
  assert.equal(
    hasRelevantResult('Abbey Road The Beatles', [
      result('26', 'Abbey Road (Remastered)', 'The Beatles', 'Album', '1969-09-26'),
      result('27', 'Abbey Road (Super Deluxe Edition)', 'The Beatles', 'Album', '2019-09-27'),
    ]),
    true,
  );
  assert.equal(
    hasRelevantResult('OK Computer Radiohead', [
      result('28', 'OK Computer OKNOTOK 1997 2017', 'Radiohead', 'Album', '2017-06-23'),
    ]),
    true,
  );

  // Pure artist and single-token searches continue to work
  assert.equal(
    isCandidateRelevant('Michael Jackson', result('25', 'Thriller', 'Michael Jackson', 'Album', '1982-11-30')),
    true,
  );
  assert.equal(
    isCandidateRelevant('Thriller', result('25', 'Thriller', 'Michael Jackson', 'Album', '1982-11-30')),
    true,
  );
  assert.equal(
    isCandidateRelevant('Abbey Road', result('26', 'Abbey Road (2019 Mix)', 'The Beatles', 'Album', '1969-09-26')),
    true,
  );
  assert.equal(
    isCandidateRelevant('OK Computer', result('28', 'OK Computer', 'Radiohead', 'Album', '1997-06-16')),
    true,
  );
});

test('Apple song-to-album recovery retrieves missing albums, deduplicates IDs, preserves editions, and skips noise', async () => {
  const jsonResponse = (body: unknown, status = 200) =>
    new Response(JSON.stringify(body), {
      status,
      headers: { 'Content-Type': 'application/json' },
    });

  // 1) "Dangerous Michael Jackson": album search misses it, song search returns 5 tracks (duplicates) + karaoke noise
  const calls: string[] = [];
  const mjFetch: typeof fetch = async (input) => {
    const url = String(input);
    calls.push(url);
    const parsed = new URL(url);
    if (parsed.pathname === '/search' && parsed.searchParams.get('entity') === 'album') {
      return jsonResponse({
        results: [
          {
            wrapperType: 'collection',
            collectionType: 'Album',
            collectionId: 4001,
            artistName: 'Michael Jackson',
            collectionName: "Michael Jackson's Vision",
            releaseDate: '2010-11-22T08:00:00Z',
            trackCount: 42,
            artworkUrl100: 'https://is1-ssl.mzstatic.com/image/thumb/vision/100x100bb.jpg',
          },
          {
            wrapperType: 'collection',
            collectionType: 'Album',
            collectionId: 4002,
            artistName: 'Troy Tha Studio Rat',
            collectionName: 'Dangerous (Originally Performed by Michael Jackson) [Instrumental Version]',
            releaseDate: '2026-01-01T08:00:00Z',
            trackCount: 1,
          },
        ],
      });
    }
    if (parsed.pathname === '/search' && parsed.searchParams.get('entity') === 'song') {
      return jsonResponse({
        results: [
          { wrapperType: 'track', kind: 'song', collectionId: 322847038, collectionName: 'Dangerous', artistName: 'Michael Jackson', trackName: 'Jam' },
          { wrapperType: 'track', kind: 'song', collectionId: 322847038, collectionName: 'Dangerous', artistName: 'Michael Jackson', trackName: 'Black or White' },
          { wrapperType: 'track', kind: 'song', collectionId: 322847038, collectionName: 'Dangerous', artistName: 'Michael Jackson', trackName: 'Remember the Time' },
          { wrapperType: 'track', kind: 'song', collectionId: 655260476, collectionName: 'Dangerous (Special Edition)', artistName: 'Michael Jackson', trackName: 'Heal the World' },
          { wrapperType: 'track', kind: 'song', collectionId: 999001, collectionName: 'Dangerous (Karaoke Tribute)', artistName: 'Karaoke Stars', trackName: 'Dangerous' },
          { wrapperType: 'track', kind: 'song', collectionId: 999002, collectionName: 'Dangerous - Single', artistName: 'VOLT VISION', trackName: 'Dangerous' },
        ],
      });
    }
    if (parsed.pathname === '/lookup') {
      assert.equal(parsed.searchParams.get('entity'), 'album');
      assert.equal(parsed.searchParams.get('country'), 'IN');
      // Duplicate collectionId 322847038 must only appear once, and noise/unrelated single excluded
      assert.equal(parsed.searchParams.get('id'), '322847038,655260476');
      return jsonResponse({
        results: [
          {
            wrapperType: 'collection',
            collectionType: 'Album',
            collectionId: 322847038,
            artistName: 'Michael Jackson',
            collectionName: 'Dangerous',
            releaseDate: '1991-11-26T08:00:00Z',
            trackCount: 14,
            artworkUrl100: 'https://is1-ssl.mzstatic.com/image/thumb/mj-dangerous/100x100bb.jpg',
            collectionViewUrl: 'https://music.apple.com/in/album/dangerous/322847038',
          },
          {
            wrapperType: 'collection',
            collectionType: 'Album',
            collectionId: 655260476,
            artistName: 'Michael Jackson',
            collectionName: 'Dangerous (Special Edition)',
            releaseDate: '2001-10-16T08:00:00Z',
            trackCount: 14,
            artworkUrl100: 'https://is1-ssl.mzstatic.com/image/thumb/mj-dangerous-se/100x100bb.jpg',
          },
        ],
      });
    }
    throw new Error(`Unexpected URL: ${url}`);
  };

  const mjOutcome = await searchItunesAlbums('Dangerous Michael Jackson', {
    storefront: 'IN',
    fetchFn: mjFetch,
  });
  assert.equal(mjOutcome.ok, true);
  assert.equal(calls.length, 3);
  if (mjOutcome.ok) {
    assert.equal(mjOutcome.results[0].title, 'Dangerous');
    assert.equal(mjOutcome.results[0].artistName, 'Michael Jackson');
    assert.equal(mjOutcome.results[0].releaseDate, '1991-11-26');
    assert.equal(mjOutcome.results[0].trackCount, 14);
    assert.ok(mjOutcome.results[0].artworkUrl.endsWith('/1200x1200bb.jpg'));
    assert.ok(mjOutcome.results[0].artworkThumbUrl?.endsWith('/300x300bb.jpg'));
    assert.equal(mjOutcome.results[0].externalUrl, 'https://music.apple.com/in/album/dangerous/322847038');
    // Alternate edition must be preserved too
    assert.ok(mjOutcome.results.some((r) => r.title === 'Dangerous (Special Edition)'));
    // Karaoke/instrumental cover must be pushed below real albums
    const noiseIdx = mjOutcome.results.findIndex((r) => r.artistName === 'Troy Tha Studio Rat');
    assert.ok(noiseIdx > 1);
  }

  // 2) "Blonde Frank Ocean" recovery + partial lookup failure (1 of 2 IDs returned)
  const blondeFetch: typeof fetch = async (input) => {
    const parsed = new URL(String(input));
    if (parsed.pathname === '/search' && parsed.searchParams.get('entity') === 'album') {
      return jsonResponse({
        results: [
          { wrapperType: 'collection', collectionType: 'Album', collectionId: 5001, artistName: 'Frank Ocean', collectionName: 'Novacane', releaseDate: '2011-05-31T08:00:00Z', trackCount: 1 },
        ],
      });
    }
    if (parsed.pathname === '/search' && parsed.searchParams.get('entity') === 'song') {
      return jsonResponse({
        results: [
          { wrapperType: 'track', kind: 'song', collectionId: 1146195596, collectionName: 'Blonde', artistName: 'Frank Ocean', trackName: 'Nikes' },
          { wrapperType: 'track', kind: 'song', collectionId: 1146195999, collectionName: 'Blonde (Deluxe)', artistName: 'Frank Ocean', trackName: 'Ivy' },
        ],
      });
    }
    return jsonResponse({
      results: [
        {
          wrapperType: 'collection',
          collectionType: 'Album',
          collectionId: 1146195596,
          artistName: 'Frank Ocean',
          collectionName: 'Blonde',
          releaseDate: '2016-08-20T08:00:00Z',
          trackCount: 17,
          artworkUrl100: 'https://is1-ssl.mzstatic.com/image/thumb/blonde/100x100bb.jpg',
        },
      ],
    });
  };
  const blondeRes = await searchItunesAlbums('Blonde Frank Ocean', {
    storefront: 'IN',
    fetchFn: blondeFetch,
  });
  assert.equal(blondeRes.ok, true);
  if (blondeRes.ok) {
    assert.equal(blondeRes.results[0].title, 'Blonde');
    assert.equal(blondeRes.results[0].releaseDate, '2016-08-20');
  }

  // 3) Tamil soundtrack recovery: Alaipayuthey, Paiyaa, Vikram
  const tamilCases = [
    { query: 'Alaipayuthey A R Rahman', id: 7001, title: 'Alaipayuthey (Original Motion Picture Soundtrack)', artist: 'A. R. Rahman', date: '2000-03-14' },
    { query: 'Paiyaa Yuvan Shankar Raja', id: 7002, title: 'Paiyaa (Original Motion Picture Soundtrack)', artist: 'Yuvan Shankar Raja', date: '2010-02-12' },
    { query: 'Vikram Anirudh', id: 7003, title: 'Vikram (Original Motion Picture Soundtrack)', artist: 'Anirudh Ravichander', date: '2022-05-15' },
  ];
  for (const tc of tamilCases) {
    const tcFetch: typeof fetch = async (input) => {
      const parsed = new URL(String(input));
      if (parsed.pathname === '/search' && parsed.searchParams.get('entity') === 'album') {
        return jsonResponse({
          results: [
            { wrapperType: 'collection', collectionType: 'Album', collectionId: tc.id + 100, artistName: tc.artist, collectionName: 'Unrelated Single - Single', releaseDate: '2023-01-01T08:00:00Z', trackCount: 1 },
          ],
        });
      }
      if (parsed.pathname === '/search' && parsed.searchParams.get('entity') === 'song') {
        return jsonResponse({
          results: [
            { wrapperType: 'track', kind: 'song', collectionId: tc.id, collectionName: tc.title, artistName: tc.artist, trackName: 'Title Track' },
          ],
        });
      }
      return jsonResponse({
        results: [
          {
            wrapperType: 'collection',
            collectionType: 'Album',
            collectionId: tc.id,
            artistName: tc.artist,
            collectionName: tc.title,
            releaseDate: `${tc.date}T08:00:00Z`,
            trackCount: 8,
            artworkUrl100: 'https://is1-ssl.mzstatic.com/image/thumb/tamil/100x100bb.jpg',
          },
        ],
      });
    };
    const tcRes = await searchItunesAlbums(tc.query, { storefront: 'IN', fetchFn: tcFetch });
    assert.equal(tcRes.ok, true);
    if (tcRes.ok) {
      assert.equal(tcRes.results[0].title, tc.title);
      assert.equal(tcRes.results[0].artistName, tc.artist);
      assert.equal(tcRes.results[0].releaseDate, tc.date);
    }
  }

  // 4) Strong entity=album hits (Thriller, Abbey Road, OK Computer) do NOT trigger extra recovery calls
  const classicCases = [
    { query: 'Thriller Michael Jackson', id: 8001, title: 'Thriller', artist: 'Michael Jackson', date: '1982-11-30' },
    { query: 'Abbey Road The Beatles', id: 8002, title: 'Abbey Road (Remastered)', artist: 'The Beatles', date: '1969-09-26' },
    { query: 'OK Computer Radiohead', id: 8003, title: 'OK Computer', artist: 'Radiohead', date: '1997-06-16' },
  ];
  for (const cc of classicCases) {
    let fetchCount = 0;
    const ccFetch: typeof fetch = async () => {
      fetchCount += 1;
      return jsonResponse({
        results: [
          {
            wrapperType: 'collection',
            collectionType: 'Album',
            collectionId: cc.id,
            artistName: cc.artist,
            collectionName: cc.title,
            releaseDate: `${cc.date}T08:00:00Z`,
            trackCount: 10,
          },
        ],
      });
    };
    const ccRes = await searchItunesAlbums(cc.query, { storefront: 'IN', fetchFn: ccFetch });
    assert.equal(ccRes.ok, true);
    assert.equal(fetchCount, 1);
  }

  // 5) Failed lookup with empty album search returns error so orchestrator falls back to MusicBrainz
  const failedLookupFetch: typeof fetch = async (input) => {
    const parsed = new URL(String(input));
    if (parsed.pathname === '/search' && parsed.searchParams.get('entity') === 'album') {
      return jsonResponse({ results: [] });
    }
    if (parsed.pathname === '/search' && parsed.searchParams.get('entity') === 'song') {
      return jsonResponse({
        results: [
          { wrapperType: 'track', kind: 'song', collectionId: 322847038, collectionName: 'Dangerous', artistName: 'Michael Jackson', trackName: 'Jam' },
        ],
      });
    }
    return jsonResponse({ error: 'internal' }, 500);
  };
  const failedRes = await searchItunesAlbums('Dangerous Michael Jackson', {
    storefront: 'IN',
    fetchFn: failedLookupFetch,
  });
  assert.equal(failedRes.ok, false);

  // 6) Aborted signal stops immediately without issuing recovery requests
  const abortController = new AbortController();
  let abortedCalls = 0;
  const abortFetch: typeof fetch = async () => {
    abortedCalls += 1;
    abortController.abort();
    return jsonResponse({ results: [] });
  };
  const abortedRes = await searchItunesAlbums('Dangerous Michael Jackson', {
    storefront: 'IN',
    signal: abortController.signal,
    fetchFn: abortFetch,
  });
  assert.equal(abortedRes.ok, false);
  assert.equal(abortedCalls, 1);
});

test('Orchestrator falls back to MusicBrainz after Apple recovery fails and uses v5:rg cache namespace', async () => {
  const mbDangerous: MusicBrainzSearchResult = {
    musicbrainzReleaseGroupId: 'mb-dangerous-1991',
    musicbrainzReleaseId: null,
    title: 'Dangerous',
    artistName: 'Michael Jackson',
    releaseDate: '1991-11-26',
    artworkUrl: '',
    trackCount: 14,
    primaryType: 'Album',
    score: 100,
    provider: 'musicbrainz',
  };
  const poisonedVision: MusicBrainzSearchResult = {
    musicbrainzReleaseGroupId: 'itunes:album:4001',
    musicbrainzReleaseId: null,
    title: "Michael Jackson's Vision",
    artistName: 'Michael Jackson',
    releaseDate: '2010-11-22',
    artworkUrl: '',
    trackCount: 42,
    primaryType: 'Album',
    score: 57,
    provider: 'itunes',
  };

  const cacheKeyInfo = buildSearchCacheKey('Dangerous Michael Jackson', {
    order: ['itunes', 'musicbrainz'],
    storefront: 'IN',
    registry: {
      itunes: { name: 'itunes', isConfigured: () => true, searchAlbums: async () => ({ ok: true, provider: 'itunes', results: [], cached: false, latencyMs: 1 }) },
      musicbrainz: { name: 'musicbrainz', isConfigured: () => true, searchAlbums: async () => ({ ok: true, provider: 'musicbrainz', results: [], cached: false, latencyMs: 1 }) },
      spotify: { name: 'spotify', isConfigured: () => false, searchAlbums: async () => ({ ok: true, provider: 'spotify', results: [], cached: false, latencyMs: 1 }) },
    },
  });
  assert.ok(cacheKeyInfo.cacheKey.startsWith('v5:rg:'));
  assert.equal(cacheKeyInfo.cacheKey.startsWith('v4:rg:'), false);
  assert.equal(cacheKeyInfo.cacheKey.startsWith('v3:rg:'), false);

  // Old v4:rg and v3:rg entries MUST be ignored by both memory and PostgreSQL cache paths
  const oldV4Key = cacheKeyInfo.cacheKey.replace(/^v5:rg:/, 'v4:rg:');
  const oldV3Key = cacheKeyInfo.cacheKey.replace(/^v5:rg:/, 'v3:rg:');
  const readKeys: string[] = [];
  const writtenKeys: string[] = [];
  const memCache = new Map([
    [
      oldV4Key,
      {
        provider: 'itunes' as MetadataProviderName,
        storefront: 'IN',
        fallbackUsed: false,
        attemptedProviders: ['itunes' as MetadataProviderName],
        results: [poisonedVision],
        expiresAt: Date.now() + 60_000,
      },
    ],
    [
      oldV3Key,
      {
        provider: 'itunes' as MetadataProviderName,
        storefront: 'IN',
        fallbackUsed: false,
        attemptedProviders: ['itunes' as MetadataProviderName],
        results: [poisonedVision],
        expiresAt: Date.now() + 60_000,
      },
    ],
  ]);

  const cacheAdapter: SearchCacheAdapter = {
    getFresh: async (key) => {
      readKeys.push(key);
      return key === oldV4Key || key === oldV3Key ? [poisonedVision] : null;
    },
    getStale: async (key) => (key === oldV4Key || key === oldV3Key ? [poisonedVision] : null),
    set: async (key) => {
      writtenKeys.push(key);
    },
  };

  let mbCalls = 0;
  const registry: Record<MetadataProviderName, MetadataProvider> = {
    itunes: {
      name: 'itunes',
      isConfigured: () => true,
      searchAlbums: async () => ({
        ok: true,
        provider: 'itunes',
        results: [poisonedVision],
        cached: false,
        latencyMs: 5,
      }),
    },
    musicbrainz: {
      name: 'musicbrainz',
      isConfigured: () => true,
      searchAlbums: async () => {
        mbCalls += 1;
        return {
          ok: true,
          provider: 'musicbrainz',
          results: [mbDangerous],
          cached: false,
          latencyMs: 8,
        };
      },
    },
    spotify: {
      name: 'spotify',
      isConfigured: () => false,
      searchAlbums: async () => ({ ok: true, provider: 'spotify', results: [], cached: false, latencyMs: 1 }),
    },
  };

  const res = await searchAlbumsMultiProvider('Dangerous Michael Jackson', {
    forceOrder: ['itunes', 'musicbrainz'],
    storefront: 'IN',
    registry,
    cacheAdapter,
    memCache,
    inFlightMap: new Map(),
  });

  assert.equal(mbCalls, 1);
  assert.equal(res.fallbackUsed, true);
  assert.equal(res.provider, 'musicbrainz');
  assert.equal(res.results[0].title, 'Dangerous');
  assert.ok(readKeys.every((k) => k.startsWith('v5:rg:')));
  assert.deepEqual(writtenKeys, [cacheKeyInfo.cacheKey]);
  assert.ok(memCache.has(cacheKeyInfo.cacheKey));
});

test('Typo-tolerant album matching handles spelling errors, keeps exact matches ranked higher, and rejects wrong artists or short fuzz', () => {
  const album = (
    id: string,
    title: string,
    artistName: string,
    primaryType = 'Album',
    releaseDate = '2025-01-31',
  ): MusicBrainzSearchResult => ({
    musicbrainzReleaseGroupId: `itunes:album:${id}`,
    musicbrainzReleaseId: null,
    title,
    artistName,
    releaseDate,
    artworkUrl: '',
    trackCount: 12,
    primaryType,
    score: 0,
    provider: 'itunes',
  });

  // Token-level similarity thresholds
  assert.ok(tokenFuzzySimilarity('dangrous', 'dangerous') >= 0.75);
  assert.ok(tokenFuzzySimilarity('hury', 'hurry') >= 0.8);
  assert.ok(tokenFuzzySimilarity('tomorow', 'tomorrow') >= 0.75);
  assert.ok(tokenFuzzySimilarity('alayipayuthey', 'alaipayuthey') >= 0.75);
  // Conservative on short & numeric tokens
  assert.equal(tokenFuzzySimilarity('ok', 'oz'), 0);
  assert.equal(tokenFuzzySimilarity('kid', 'lid'), 0);
  assert.equal(tokenFuzzySimilarity('love', 'live'), 0);
  assert.equal(tokenFuzzySimilarity('505', '506'), 0);
  assert.equal(tokenFuzzySimilarity('dangerous', 'generous'), 0);

  // Requested typo examples
  const dangerous = album('1', 'Dangerous', 'Michael Jackson', 'Album', '1991-11-26');
  const hurryUp = album('2', 'Hurry Up Tomorrow', 'The Weeknd', 'Album', '2025-01-31');
  const kissLand = album('3', 'Kiss Land', 'The Weeknd', 'Album', '2013-09-10');
  const alaipayuthey = album('4', 'Alaipayuthey (Original Motion Picture Soundtrack)', 'A. R. Rahman', 'Album', '2000-03-14');

  assert.equal(hasRelevantResult('Dangrous Michael Jackson', [dangerous]), true);
  assert.equal(hasRelevantResult('Hury Up Tomorow The Weeknd', [hurryUp]), true);
  assert.equal(hasRelevantResult('Kiss Land The Weeknd', [kissLand]), true);
  assert.equal(hasRelevantResult('The Weeknd Kiss Land', [kissLand]), true);
  assert.equal(hasRelevantResult('Alayipayuthey A R Rahman', [alaipayuthey]), true);

  // Artist-only hits must STILL be rejected even with fuzzy matching enabled
  const mjVision = album('5', "Michael Jackson's Vision", 'Michael Jackson', 'Album', '2010-11-22');
  assert.equal(hasRelevantResult('Dangrous Michael Jackson', [mjVision]), false);
  const starboy = album('6', 'Starboy', 'The Weeknd', 'Album', '2016-11-25');
  assert.equal(hasRelevantResult('Hury Up Tomorow The Weeknd', [starboy]), false);

  // Wrong artist with similar/exact album title MUST be rejected
  assert.equal(hasRelevantResult('Dangrous Pink Floyd', [dangerous]), false);
  assert.equal(hasRelevantResult('Dangerous Coldplay', [dangerous]), false);
  assert.equal(hasRelevantResult('Hury Up Tomorow Drake', [hurryUp]), false);

  // Very short queries must not fuzzily match unrelated titles
  assert.equal(hasRelevantResult('ok', [album('7', 'oz', 'Artist')]), false);
  assert.equal(hasRelevantResult('kid', [album('8', 'lid', 'Artist')]), false);
  assert.equal(hasRelevantResult('505', [album('9', '506', 'Arctic Monkeys')]), false);

  // Exact matches must always rank strictly above fuzzy matches
  const exactScore = scoreAlbumCandidate('Dangerous Michael Jackson', dangerous);
  const fuzzyScore = scoreAlbumCandidate('Dangrous Michael Jackson', dangerous);
  assert.ok(exactScore > fuzzyScore);

  const exactAlbum = album('10', 'Dangerous', 'Michael Jackson', 'Album', '1991-11-26');
  const nearAlbum = album('11', 'Dangerus', 'Michael Jackson', 'Album', '1991-11-26');
  const ranked = rankAndDeduplicateResults('Dangerous Michael Jackson', [nearAlbum, exactAlbum]);
  assert.equal(ranked[0].title, 'Dangerous');
});

test('Song-to-album lookup resolves tracks to canonical parent albums, handles compilations/singles, and falls back when unmatched', async () => {
  const jsonResponse = (body: unknown, status = 200) =>
    new Response(JSON.stringify(body), {
      status,
      headers: { 'Content-Type': 'application/json' },
    });

  // 1) Open Hearts The Weeknd -> Hurry Up Tomorrow (beats compilation, single, artist-only track, and karaoke noise)
  const openHeartsFetch: typeof fetch = async (input) => {
    const parsed = new URL(String(input));
    if (parsed.pathname === '/search' && parsed.searchParams.get('entity') === 'album') {
      return jsonResponse({
        results: [
          {
            wrapperType: 'collection',
            collectionType: 'Album',
            collectionId: 9001,
            artistName: 'The Weeknd',
            collectionName: 'Starboy',
            releaseDate: '2016-11-25T08:00:00Z',
            trackCount: 18,
          },
          {
            wrapperType: 'collection',
            collectionType: 'Album',
            collectionId: 9002,
            artistName: 'The Weeknd',
            collectionName: 'Open Hearts - Single',
            releaseDate: '2025-01-31T08:00:00Z',
            trackCount: 1,
          },
        ],
      });
    }
    if (parsed.pathname === '/search' && parsed.searchParams.get('entity') === 'song') {
      return jsonResponse({
        results: [
          { wrapperType: 'track', kind: 'song', collectionId: 1793654348, collectionName: 'Hurry Up Tomorrow', artistName: 'The Weeknd', trackName: 'Open Hearts' },
          { wrapperType: 'track', kind: 'song', collectionId: 1793654348, collectionName: 'Hurry Up Tomorrow', artistName: 'The Weeknd', trackName: 'Open Hearts' },
          { wrapperType: 'track', kind: 'song', collectionId: 9003, collectionName: 'Top Pop Hits 2025', artistName: 'Various Artists', trackName: 'Open Hearts' },
          { wrapperType: 'track', kind: 'song', collectionId: 9004, collectionName: 'After Hours', artistName: 'The Weeknd', trackName: 'Blinding Lights' },
          { wrapperType: 'track', kind: 'song', collectionId: 9005, collectionName: 'Karaoke Hits', artistName: 'Karaoke Stars', trackName: 'Open Hearts (Karaoke Version)' },
        ],
      });
    }
    if (parsed.pathname === '/lookup') {
      // Studio album (1793654348) must be deduplicated; noise and artist-only song (9004) excluded
      const ids = parsed.searchParams.get('id')?.split(',') ?? [];
      assert.equal(ids[0], '1793654348');
      assert.equal(ids.includes('9004'), false);
      assert.equal(ids.includes('9005'), false);
      assert.equal(new Set(ids).size, ids.length);
      return jsonResponse({
        results: [
          {
            wrapperType: 'collection',
            collectionType: 'Album',
            collectionId: 1793654348,
            artistName: 'The Weeknd',
            collectionName: 'Hurry Up Tomorrow',
            releaseDate: '2025-01-31T08:00:00Z',
            trackCount: 22,
            artworkUrl100: 'https://is1-ssl.mzstatic.com/image/thumb/hut/100x100bb.jpg',
          },
          {
            wrapperType: 'collection',
            collectionType: 'Compilation',
            collectionId: 9003,
            artistName: 'Various Artists',
            collectionName: 'Top Pop Hits 2025',
            releaseDate: '2025-02-01T08:00:00Z',
            trackCount: 30,
          },
        ],
      });
    }
    throw new Error(`Unexpected URL: ${input}`);
  };

  const ohOutcome = await searchItunesAlbums('Open Hearts The Weeknd', {
    storefront: 'IN',
    fetchFn: openHeartsFetch,
  });
  assert.equal(ohOutcome.ok, true);
  if (ohOutcome.ok) {
    assert.equal(ohOutcome.results[0].title, 'Hurry Up Tomorrow');
    assert.equal(ohOutcome.results[0].artistName, 'The Weeknd');
    assert.equal(ohOutcome.results[0].matchedBySong, 'Open Hearts');
    assert.equal(hasRelevantResult('Open Hearts The Weeknd', ohOutcome.results), true);
  }

  // Orchestrator MUST accept song-matched Hurry Up Tomorrow without discarding it
  const ohCacheWrites: string[] = [];
  const ohOrch = await searchAlbumsMultiProvider('Open Hearts The Weeknd', {
    forceOrder: ['itunes', 'musicbrainz'],
    storefront: 'IN',
    registry: {
      itunes: {
        name: 'itunes',
        isConfigured: () => true,
        searchAlbums: (q, sig) => searchItunesAlbums(q, { storefront: 'IN', signal: sig, fetchFn: openHeartsFetch }),
      },
      musicbrainz: {
        name: 'musicbrainz',
        isConfigured: () => true,
        searchAlbums: async () => {
          throw new Error('MusicBrainz fallback should not run when iTunes song-to-album succeeds');
        },
      },
      spotify: {
        name: 'spotify',
        isConfigured: () => false,
        searchAlbums: async () => ({ ok: true, provider: 'spotify', results: [], cached: false, latencyMs: 1 }),
      },
    },
    cacheAdapter: {
      getFresh: async () => null,
      getStale: async () => null,
      set: async (k) => { ohCacheWrites.push(k); },
    },
    memCache: new Map(),
    inFlightMap: new Map(),
  });
  assert.equal(ohOrch.provider, 'itunes');
  assert.equal(ohOrch.fallbackUsed, false);
  assert.equal(ohOrch.results[0].title, 'Hurry Up Tomorrow');
  assert.ok(ohCacheWrites[0].startsWith('v5:rg:'));

  // 2) Blinding Lights The Weeknd -> After Hours (ranked above The Highlights compilation & Single)
  const blFetch: typeof fetch = async (input) => {
    const parsed = new URL(String(input));
    if (parsed.pathname === '/search' && parsed.searchParams.get('entity') === 'album') {
      return jsonResponse({
        results: [
          { wrapperType: 'collection', collectionType: 'Album', collectionId: 1489, artistName: 'The Weeknd', collectionName: 'Blinding Lights - Single', releaseDate: '2019-11-29T08:00:00Z', trackCount: 1 },
        ],
      });
    }
    if (parsed.pathname === '/search' && parsed.searchParams.get('entity') === 'song') {
      return jsonResponse({
        results: [
          { wrapperType: 'track', kind: 'song', collectionId: 1551, collectionName: 'The Highlights', artistName: 'The Weeknd', trackName: 'Blinding Lights' },
          { wrapperType: 'track', kind: 'song', collectionId: 1499, collectionName: 'After Hours', artistName: 'The Weeknd', trackName: 'Blinding Lights' },
          { wrapperType: 'track', kind: 'song', collectionId: 1503, collectionName: 'After Hours (Deluxe)', artistName: 'The Weeknd', trackName: 'Blinding Lights' },
        ],
      });
    }
    return jsonResponse({
      results: [
        { wrapperType: 'collection', collectionType: 'Album', collectionId: 1499, artistName: 'The Weeknd', collectionName: 'After Hours', releaseDate: '2020-03-20T08:00:00Z', trackCount: 14 },
        { wrapperType: 'collection', collectionType: 'Album', collectionId: 1503, artistName: 'The Weeknd', collectionName: 'After Hours (Deluxe)', releaseDate: '2020-03-23T08:00:00Z', trackCount: 17 },
        { wrapperType: 'collection', collectionType: 'Compilation', collectionId: 1551, artistName: 'The Weeknd', collectionName: 'The Highlights', releaseDate: '2021-02-05T08:00:00Z', trackCount: 18 },
      ],
    });
  };
  const blRes = await searchItunesAlbums('Blinding Lights The Weeknd', { storefront: 'IN', fetchFn: blFetch });
  assert.equal(blRes.ok, true);
  if (blRes.ok) {
    assert.equal(blRes.results[0].title, 'After Hours');
    assert.ok(blRes.results.some((r) => r.title === 'After Hours (Deluxe)'));
    const studioIdx = blRes.results.findIndex((r) => r.title === 'After Hours');
    const compIdx = blRes.results.findIndex((r) => r.title === 'The Highlights');
    const singleIdx = blRes.results.findIndex((r) => r.title === 'Blinding Lights');
    assert.ok(studioIdx < compIdx);
    assert.ok(compIdx < singleIdx);
  }

  // 3) Starboy The Weeknd -> Starboy directly from entity=album (0 extra API calls)
  let starboyCalls = 0;
  const starboyFetch: typeof fetch = async () => {
    starboyCalls += 1;
    return jsonResponse({
      results: [
        { wrapperType: 'collection', collectionType: 'Album', collectionId: 1440871397, artistName: 'The Weeknd', collectionName: 'Starboy', releaseDate: '2016-11-25T08:00:00Z', trackCount: 18 },
      ],
    });
  };
  const starboyRes = await searchItunesAlbums('Starboy The Weeknd', { storefront: 'IN', fetchFn: starboyFetch });
  assert.equal(starboyRes.ok, true);
  assert.equal(starboyCalls, 1);
  if (starboyRes.ok) assert.equal(starboyRes.results[0].title, 'Starboy');

  // 4) Nights Frank Ocean -> Blonde; 505 Arctic Monkeys -> Favourite Worst Nightmare
  const songToAlbumCases = [
    { query: 'Nights Frank Ocean', track: 'Nights', artist: 'Frank Ocean', albumId: 1146195596, album: 'Blonde', date: '2016-08-20' },
    { query: '505 Arctic Monkeys', track: '505', artist: 'Arctic Monkeys', albumId: 251499221, album: 'Favourite Worst Nightmare', date: '2007-04-23' },
  ];
  for (const sc of songToAlbumCases) {
    const scFetch: typeof fetch = async (input) => {
      const parsed = new URL(String(input));
      if (parsed.pathname === '/search' && parsed.searchParams.get('entity') === 'album') {
        return jsonResponse({ results: [] });
      }
      if (parsed.pathname === '/search' && parsed.searchParams.get('entity') === 'song') {
        return jsonResponse({
          results: [
            { wrapperType: 'track', kind: 'song', collectionId: sc.albumId, collectionName: sc.album, artistName: sc.artist, trackName: sc.track },
          ],
        });
      }
      return jsonResponse({
        results: [
          { wrapperType: 'collection', collectionType: 'Album', collectionId: sc.albumId, artistName: sc.artist, collectionName: sc.album, releaseDate: `${sc.date}T08:00:00Z`, trackCount: 12 },
        ],
      });
    };
    const scRes = await searchItunesAlbums(sc.query, { storefront: 'IN', fetchFn: scFetch });
    assert.equal(scRes.ok, true);
    if (scRes.ok) {
      assert.equal(scRes.results[0].title, sc.album);
      assert.equal(scRes.results[0].artistName, sc.artist);
    }
  }

  // 5) Song with NO artist supplied ranks canonical studio album ahead of compilation & single
  const noArtistFetch: typeof fetch = async (input) => {
    const parsed = new URL(String(input));
    if (parsed.pathname === '/search' && parsed.searchParams.get('entity') === 'album') {
      return jsonResponse({ results: [] });
    }
    if (parsed.pathname === '/search' && parsed.searchParams.get('entity') === 'song') {
      return jsonResponse({
        results: [
          { wrapperType: 'track', kind: 'song', collectionId: 1499, collectionName: 'After Hours', artistName: 'The Weeknd', trackName: 'Blinding Lights' },
          { wrapperType: 'track', kind: 'song', collectionId: 1551, collectionName: 'The Highlights', artistName: 'The Weeknd', trackName: 'Blinding Lights' },
          { wrapperType: 'track', kind: 'song', collectionId: 1489, collectionName: 'Blinding Lights - Single', artistName: 'The Weeknd', trackName: 'Blinding Lights' },
        ],
      });
    }
    return jsonResponse({
      results: [
        { wrapperType: 'collection', collectionType: 'Album', collectionId: 1499, artistName: 'The Weeknd', collectionName: 'After Hours', releaseDate: '2020-03-20T08:00:00Z', trackCount: 14 },
        { wrapperType: 'collection', collectionType: 'Compilation', collectionId: 1551, artistName: 'The Weeknd', collectionName: 'The Highlights', releaseDate: '2021-02-05T08:00:00Z', trackCount: 18 },
        { wrapperType: 'collection', collectionType: 'Album', collectionId: 1489, artistName: 'The Weeknd', collectionName: 'Blinding Lights - Single', releaseDate: '2019-11-29T08:00:00Z', trackCount: 1 },
      ],
    });
  };
  const noArtistRes = await searchItunesAlbums('Blinding Lights', { storefront: 'IN', fetchFn: noArtistFetch });
  assert.equal(noArtistRes.ok, true);
  if (noArtistRes.ok) {
    assert.equal(noArtistRes.results[0].title, 'After Hours');
  }

  // 6) Song that ONLY appears on a compilation still returns the compilation cleanly
  const compOnlyFetch: typeof fetch = async (input) => {
    const parsed = new URL(String(input));
    if (parsed.pathname === '/search' && parsed.searchParams.get('entity') === 'album') {
      return jsonResponse({ results: [] });
    }
    if (parsed.pathname === '/search' && parsed.searchParams.get('entity') === 'song') {
      return jsonResponse({
        results: [
          { wrapperType: 'track', kind: 'song', collectionId: 555, collectionName: 'Summer Vibes Compilation', artistName: 'IndieArtist', trackName: 'Rare Gem' },
        ],
      });
    }
    return jsonResponse({
      results: [
        { wrapperType: 'collection', collectionType: 'Compilation', collectionId: 555, artistName: 'Various Artists', collectionName: 'Summer Vibes Compilation', releaseDate: '2020-06-01T08:00:00Z', trackCount: 20 },
      ],
    });
  };
  const compOnlyRes = await searchItunesAlbums('Rare Gem IndieArtist', { storefront: 'IN', fetchFn: compOnlyFetch });
  assert.equal(compOnlyRes.ok, true);
  if (compOnlyRes.ok) {
    assert.equal(compOnlyRes.results[0].title, 'Summer Vibes Compilation');
    assert.equal(compOnlyRes.results[0].primaryType, 'Compilation');
    assert.equal(hasRelevantResult('Rare Gem IndieArtist', compOnlyRes.results), true);
  }

  // 7) Unmatched song makes NO lookup call and lets orchestrator fall back
  const unmatchedCalls: string[] = [];
  const unmatchedFetch: typeof fetch = async (input) => {
    const parsed = new URL(String(input));
    unmatchedCalls.push(`${parsed.pathname}:${parsed.searchParams.get('entity') ?? ''}`);
    if (parsed.pathname === '/search' && parsed.searchParams.get('entity') === 'album') {
      return jsonResponse({ results: [] });
    }
    if (parsed.pathname === '/search' && parsed.searchParams.get('entity') === 'song') {
      return jsonResponse({
        results: [
          { wrapperType: 'track', kind: 'song', collectionId: 9004, collectionName: 'After Hours', artistName: 'The Weeknd', trackName: 'Blinding Lights' },
        ],
      });
    }
    throw new Error('Lookup must not be called for unmatched song results');
  };
  const unmatchedRes = await searchItunesAlbums('ZZQNoSuchSong The Weeknd', { storefront: 'IN', fetchFn: unmatchedFetch });
  assert.equal(unmatchedRes.ok, true);
  assert.deepEqual(unmatchedCalls, ['/search:album', '/search:song']);
  if (unmatchedRes.ok) {
    assert.equal(hasRelevantResult('ZZQNoSuchSong The Weeknd', unmatchedRes.results), false);
  }

  // Direct unit check on isSongCandidateRelevant rejecting artist-only tracks
  assert.equal(
    isSongCandidateRelevant('Open Hearts The Weeknd', {
      trackName: 'Blinding Lights',
      collectionName: 'After Hours',
      artistName: 'The Weeknd',
      primaryType: 'Album',
    }),
    false,
  );
  assert.equal(
    isSongCandidateRelevant('Open Hearts The Weeknd', {
      trackName: 'Open Hearts',
      collectionName: 'Hurry Up Tomorrow',
      artistName: 'The Weeknd',
      primaryType: 'Album',
    }),
    true,
  );

  // 8) Song-to-album recovery enriches parent albums ALREADY returned by entity=album
  //    (e.g. "heartless kaye" -> "808s & Heartbreak" by Kanye West) without extra /lookup calls
  const existingCalls: string[] = [];
  const existingAlbumFetch: typeof fetch = async (input) => {
    const parsed = new URL(String(input));
    existingCalls.push(`${parsed.pathname}:${parsed.searchParams.get('entity') ?? ''}`);
    if (parsed.pathname === '/search' && parsed.searchParams.get('entity') === 'album') {
      return jsonResponse({
        results: [
          {
            wrapperType: 'collection',
            collectionType: 'Album',
            collectionId: 1441410287,
            artistName: 'Kanye West',
            collectionName: '808s & Heartbreak',
            releaseDate: '2008-11-24T08:00:00Z',
            trackCount: 12,
          },
          {
            wrapperType: 'collection',
            collectionType: 'Album',
            collectionId: 999111222,
            artistName: 'Moneybagg Yo',
            collectionName: 'Heartless',
            releaseDate: '2017-02-14T08:00:00Z',
            trackCount: 14,
          },
        ],
      });
    }
    if (parsed.pathname === '/search' && parsed.searchParams.get('entity') === 'song') {
      return jsonResponse({
        results: [
          {
            wrapperType: 'track',
            kind: 'song',
            collectionId: 1441410287,
            collectionName: '808s & Heartbreak',
            artistName: 'Kanye West',
            trackName: 'Heartless',
          },
        ],
      });
    }
    throw new Error('Lookup must not be called for collections already returned by entity=album');
  };
  const heartlessRes = await searchItunesAlbums('heartless kaye', {
    storefront: 'IN',
    fetchFn: existingAlbumFetch,
  });
  assert.equal(heartlessRes.ok, true);
  assert.deepEqual(existingCalls, ['/search:album', '/search:song']);
  if (heartlessRes.ok) {
    assert.equal(heartlessRes.results[0].title, '808s & Heartbreak');
    assert.equal(heartlessRes.results[0].artistName, 'Kanye West');
    assert.equal(heartlessRes.results[0].matchedBySong, 'Heartless');
    assert.equal(hasRelevantResult('heartless kaye', heartlessRes.results), true);
  }
});

test('Partial album listening: multi-day 22-track run preserves dates, transitions to Completed, and handles stats accurately', () => {
  const rgId = 'itunes:album:1793654348';
  const album: AlbumRecord = {
    ...makeAlbum(101, rgId, 'Hurry Up Tomorrow', 'The Weeknd', '2025'),
    trackCount: 22,
  };
  const tracklist: AlbumTrack[] = Array.from({ length: 22 }, (_, i) => ({
    trackKey: makeTrackKey(1, i + 1),
    providerTrackId: `itunes:track:${1000 + i + 1}`,
    discNumber: 1,
    trackNumber: i + 1,
    title: `Track ${i + 1}`,
    durationMs: 210_000,
  }));

  const makeTracks = (
    sessionId: number,
    from: number,
    to: number,
  ): TrackCompletionRecord[] =>
    Array.from({ length: to - from + 1 }, (_, idx) => {
      const n = from + idx;
      return {
        id: sessionId * 100 + n,
        profileId: 1,
        gymSessionId: sessionId,
        albumId: album.id,
        trackKey: makeTrackKey(1, n),
        providerTrackId: `itunes:track:${1000 + n}`,
        discNumber: 1,
        trackNumber: n,
        trackTitle: `Track ${n}`,
        durationMs: 210_000,
        createdAt: `2025-12-${String(28 + sessionId).padStart(2, '0')}T10:00:00.000Z`,
      };
    });

  // Day 1: Dec 29 - Tracks 1-8 (in progress)
  const day1: GymSessionRecord = {
    id: 1,
    profileId: 1,
    sessionDate: '2025-12-29',
    createdAt: '2025-12-29T10:00:00.000Z',
    updatedAt: '2025-12-29T10:00:00.000Z',
    logs: [
      {
        id: 11,
        gymSessionId: 1,
        albumId: album.id,
        sortOrder: 0,
        isPartial: true,
        totalTracksSnapshot: 22,
        trackCompletions: makeTracks(1, 1, 8),
        createdAt: '2025-12-29T10:00:00.000Z',
        album,
      },
    ],
  };

  const progAfterDay1 = computeAlbumProgress(rgId, [day1], { knownTrackCount: 22, tracklist });
  assert.equal(progAfterDay1.status, 'in_progress');
  assert.equal(progAfterDay1.completedCount, 8);
  assert.equal(progAfterDay1.remainingCount, 14);
  assert.equal(progAfterDay1.completedListenCount, 0);
  assert.equal(progAfterDay1.nextTrack?.trackKey, 'd1:t9');
  assert.equal(progAfterDay1.trackSessionDateMap['d1:t1'], '2025-12-29');
  assert.equal(progAfterDay1.trackSessionDateMap['d1:t8'], '2025-12-29');
  assert.equal(progAfterDay1.sessions[0].trackRangeLabel, 'Tracks 1–8');

  // Unfinished album MUST NOT count as completed album, while attendance & streak DO count
  const statsDay1 = calculateStats([day1], '2025-12-29');
  assert.equal(statsDay1.totalGymVisits, 1);
  assert.equal(statsDay1.musicVisits, 1);
  assert.equal(statsDay1.currentStreak, 1);
  assert.equal(statsDay1.totalAlbumLogs, 0);
  assert.equal(statsDay1.uniqueAlbums, 0);
  assert.equal(statsDay1.inProgressAlbumsCount, 1);
  assert.equal(statsDay1.totalTracksLogged, 8);

  // Day 2: Dec 30 - Tracks 9-15 (still in progress)
  const day2: GymSessionRecord = {
    id: 2,
    profileId: 1,
    sessionDate: '2025-12-30',
    createdAt: '2025-12-30T10:00:00.000Z',
    updatedAt: '2025-12-30T10:00:00.000Z',
    logs: [
      {
        id: 12,
        gymSessionId: 2,
        albumId: album.id,
        sortOrder: 0,
        isPartial: true,
        totalTracksSnapshot: 22,
        trackCompletions: makeTracks(2, 9, 15),
        createdAt: '2025-12-30T10:00:00.000Z',
        album,
      },
    ],
  };

  const progAfterDay2 = computeAlbumProgress(rgId, [day1, day2], { knownTrackCount: 22, tracklist });
  assert.equal(progAfterDay2.status, 'in_progress');
  assert.equal(progAfterDay2.completedCount, 15);
  assert.equal(progAfterDay2.remainingCount, 7);
  assert.equal(progAfterDay2.nextTrack?.trackKey, 'd1:t16');
  assert.equal(progAfterDay2.trackSessionDateMap['d1:t9'], '2025-12-30');

  // Day 3: Dec 31 - Tracks 16-22 (completes the album!)
  const day3: GymSessionRecord = {
    id: 3,
    profileId: 1,
    sessionDate: '2025-12-31',
    createdAt: '2025-12-31T10:00:00.000Z',
    updatedAt: '2025-12-31T10:00:00.000Z',
    logs: [
      {
        id: 13,
        gymSessionId: 3,
        albumId: album.id,
        sortOrder: 0,
        isPartial: true,
        totalTracksSnapshot: 22,
        trackCompletions: makeTracks(3, 16, 22),
        createdAt: '2025-12-31T10:00:00.000Z',
        album,
      },
    ],
  };

  const progDone = computeAlbumProgress(rgId, [day1, day2, day3], {
    knownTrackCount: 22,
    tracklist,
  });
  assert.equal(progDone.status, 'completed');
  assert.equal(progDone.completedCount, 22);
  assert.equal(progDone.remainingCount, 0);
  assert.equal(progDone.completedListenCount, 1);
  assert.equal(progDone.sessions[0].sessionDate, '2025-12-31');
  assert.equal(progDone.sessions[0].completedRunOnDate, true);
  assert.equal(progDone.sessions[0].trackRangeLabel, 'Tracks 16–22');
  assert.equal(progDone.sessions[1].trackRangeLabel, 'Tracks 9–15');
  assert.equal(progDone.sessions[2].trackRangeLabel, 'Tracks 1–8');

  // A 3-day listen counts as 1 completed album listen on 2025-12-31, 3 gym visits, 3-day streak
  const completedEvents = collectCompletedListenEvents([day1, day2, day3]);
  assert.equal(completedEvents.length, 1);
  assert.equal(completedEvents[0].sessionDate, '2025-12-31');
  assert.equal(completedEvents[0].wasPartialRun, true);

  const statsDone = calculateStats([day1, day2, day3], '2025-12-31');
  assert.equal(statsDone.totalGymVisits, 3);
  assert.equal(statsDone.currentStreak, 3);
  assert.equal(statsDone.totalAlbumLogs, 1);
  assert.equal(statsDone.uniqueAlbums, 1);
  assert.equal(statsDone.inProgressAlbumsCount, 0);
  assert.equal(statsDone.totalTracksLogged, 22);

  // Starting a brand-new legacy full-album log alongside it preserves both cleanly
  const legacyFull = makeSession(4, '2026-01-05', [makeAlbum(102, 'legacy-rg', 'Thriller', 'Michael Jackson', '1982')]);
  const diary = buildDiaryAlbums([day1, day2, day3, legacyFull]);
  assert.equal(diary.length, 2);
  assert.equal(diary.find((d) => d.album.musicbrainzReleaseGroupId === rgId)?.logCount, 1);
  assert.equal(diary.find((d) => d.album.musicbrainzReleaseGroupId === 'legacy-rg')?.logCount, 1);
});

test('Multi-disc track keys prevent duplicate title collisions and deduplicate cleanly', () => {
  const deduped = deduplicateTrackCompletions([
    { trackKey: makeTrackKey(1, 1), discNumber: 1, trackNumber: 1, trackTitle: 'Intro' },
    { trackKey: makeTrackKey(2, 1), discNumber: 2, trackNumber: 1, trackTitle: 'Intro' },
    { trackKey: makeTrackKey(1, 1), discNumber: 1, trackNumber: 1, trackTitle: 'Intro' },
    { trackKey: makeTrackKey(2, 2), discNumber: 2, trackNumber: 2, trackTitle: 'Outro' },
  ]);
  assert.equal(deduped.length, 3);
  assert.deepEqual(
    deduped.map((t) => t.trackKey),
    ['d1:t1', 'd2:t1', 'd2:t2'],
  );
  assert.equal(formatTrackRangeLabel(deduped), 'D1 1 · D2 1–2');
});

test('Offline queue compacts save_partial_progress, applies optimistically, and preserves other albums on the date', () => {
  const otherAlbum = makeAlbum(1, 'other-rg', 'Blonde', 'Frank Ocean', '2016');
  const partialAlbum = makeAlbum(2, 'hut-rg', 'Hurry Up Tomorrow', 'The Weeknd', '2025');
  const baseSessions: GymSessionRecord[] = [makeSession(10, '2025-12-29', [otherAlbum])];

  const m1: PendingMutation = {
    id: 'm1',
    type: 'save_partial_progress',
    sessionDate: '2025-12-29',
    createdAt: '2025-12-29T10:00:00.000Z',
    payload: {
      album: {
        musicbrainzReleaseGroupId: partialAlbum.musicbrainzReleaseGroupId,
        title: partialAlbum.title,
        artistName: partialAlbum.artistName,
        trackCount: 22,
      },
      isPartial: true,
      totalTracksSnapshot: 22,
      tracks: [
        { trackKey: 'd1:t1', discNumber: 1, trackNumber: 1, trackTitle: 'Track 1' },
      ],
    },
  };
  const m2: PendingMutation = {
    ...m1,
    id: 'm2',
    createdAt: '2025-12-29T10:05:00.000Z',
    payload: {
      ...m1.payload,
      tracks: [
        { trackKey: 'd1:t1', discNumber: 1, trackNumber: 1, trackTitle: 'Track 1' },
        { trackKey: 'd1:t1', discNumber: 1, trackNumber: 1, trackTitle: 'Track 1' }, // duplicate
        { trackKey: 'd1:t2', discNumber: 1, trackNumber: 2, trackTitle: 'Track 2' },
      ],
    },
  };

  let queue = reduceMutationQueue([], m1);
  queue = reduceMutationQueue(queue, m2);
  assert.equal(queue.length, 1);
  assert.equal(queue[0].id, 'm2');

  const optimistic = applyPendingQueue(baseSessions, queue);
  assert.equal(optimistic.length, 1);
  assert.equal(optimistic[0].pendingSync, true);
  assert.equal(optimistic[0].logs.length, 2);
  const hutLog = optimistic[0].logs.find((l) => l.album.musicbrainzReleaseGroupId === 'hut-rg');
  assert.ok(hutLog);
  assert.equal(hutLog.isPartial, true);
  assert.equal(hutLog.trackCompletions?.length, 2);

  // Removing the album drops its queued partial mutation cleanly
  const afterRemove = reduceMutationQueue(queue, {
    id: 'm3',
    type: 'remove_album',
    sessionDate: '2025-12-29',
    createdAt: '2025-12-29T10:10:00.000Z',
    payload: { albumId: -1, musicbrainzReleaseGroupId: 'hut-rg' },
  });
  assert.equal(afterRemove.length, 0);
});

test('Guest migration merges partial track completions by trackKey union and preserves full-album logs', () => {
  const album: AlbumRecord = {
    ...makeAlbum(10, 'hut-rg', 'Hurry Up Tomorrow', 'The Weeknd', '2025'),
    trackCount: 22,
  };
  const guestSessions: GymSessionRecord[] = [
    {
      id: -1,
      profileId: 0,
      sessionDate: '2025-12-29',
      createdAt: '2025-12-29T10:00:00.000Z',
      updatedAt: '2025-12-29T10:00:00.000Z',
      logs: [
        {
          id: -11,
          gymSessionId: -1,
          albumId: album.id,
          sortOrder: 0,
          isPartial: true,
          totalTracksSnapshot: 22,
          trackCompletions: [
            {
              id: -101,
              profileId: 0,
              gymSessionId: -1,
              albumId: album.id,
              trackKey: 'd1:t2',
              discNumber: 1,
              trackNumber: 2,
              trackTitle: 'Track 2',
              createdAt: '2025-12-29T10:00:00.000Z',
            },
            {
              id: -102,
              profileId: 0,
              gymSessionId: -1,
              albumId: album.id,
              trackKey: 'd1:t3',
              discNumber: 1,
              trackNumber: 3,
              trackTitle: 'Track 3',
              createdAt: '2025-12-29T10:00:00.000Z',
            },
          ],
          createdAt: '2025-12-29T10:00:00.000Z',
          album,
        },
      ],
    },
  ];
  const cloudSessions: GymSessionRecord[] = [
    {
      id: 1,
      profileId: 1,
      sessionDate: '2025-12-29',
      createdAt: '2025-12-29T09:00:00.000Z',
      updatedAt: '2025-12-29T09:00:00.000Z',
      logs: [
        {
          id: 11,
          gymSessionId: 1,
          albumId: album.id,
          sortOrder: 0,
          isPartial: true,
          totalTracksSnapshot: 22,
          trackCompletions: [
            {
              id: 101,
              profileId: 1,
              gymSessionId: 1,
              albumId: album.id,
              trackKey: 'd1:t1',
              discNumber: 1,
              trackNumber: 1,
              trackTitle: 'Track 1',
              createdAt: '2025-12-29T09:00:00.000Z',
            },
            {
              id: 102,
              profileId: 1,
              gymSessionId: 1,
              albumId: album.id,
              trackKey: 'd1:t2',
              discNumber: 1,
              trackNumber: 2,
              trackTitle: 'Track 2',
              createdAt: '2025-12-29T09:00:00.000Z',
            },
          ],
          createdAt: '2025-12-29T09:00:00.000Z',
          album,
        },
      ],
    },
  ];

  const plan = planGuestMigration(guestSessions, cloudSessions);
  assert.equal(plan.mergedDatesCount, 1);
  assert.equal(plan.skippedIdenticalCount, 0);
  const mergedTracks = plan.actions[0].albums[0].trackCompletions ?? [];
  assert.deepEqual(
    mergedTracks.map((t) => t.trackKey),
    ['d1:t1', 'd1:t2', 'd1:t3'],
  );

  // Cloud full-album log MUST NOT be downgraded by a guest partial log on the same date
  const fullCloudSessions = [makeSession(2, '2025-12-29', [album])];
  const fullPlan = planGuestMigration(guestSessions, fullCloudSessions);
  assert.equal(fullPlan.skippedIdenticalCount, 1);
  assert.equal(Boolean(fullPlan.actions[0].albums[0].isPartial), false);
});

test('findMatchingDiaryAlbum matches exact ID and cross-provider normalized title+artist without merging distinct editions', () => {
  const mbAlbum: AlbumRecord = {
    ...makeAlbum(1, '11111111-1111-4111-8111-111111111111', 'Hurry Up Tomorrow', 'The Weeknd', '2025'),
    trackCount: 22,
  };
  const deluxeAlbum: AlbumRecord = {
    ...makeAlbum(2, 'itunes:album:999', 'Discovery (Deluxe Edition)', 'Daft Punk', '2001'),
    trackCount: 14,
  };
  const diary = buildDiaryAlbums([
    makeSession(1, '2025-12-29', [mbAlbum]),
    makeSession(2, '2025-12-28', [deluxeAlbum]),
  ]);

  // Exact ID match
  const exact = findMatchingDiaryAlbum(
    {
      musicbrainzReleaseGroupId: mbAlbum.musicbrainzReleaseGroupId,
      title: 'Hurry Up Tomorrow',
      artistName: 'The Weeknd',
    },
    diary,
  );
  assert.equal(exact?.album.musicbrainzReleaseGroupId, mbAlbum.musicbrainzReleaseGroupId);

  // Cross-provider match (iTunes search result matching logged MusicBrainz album)
  const crossProvider = findMatchingDiaryAlbum(
    {
      musicbrainzReleaseGroupId: 'itunes:album:1789999999',
      title: 'Hurry Up Tomorrow',
      artistName: 'The Weeknd',
    },
    diary,
  );
  assert.equal(crossProvider?.album.musicbrainzReleaseGroupId, mbAlbum.musicbrainzReleaseGroupId);

  // Distinct edition must NOT falsely merge onto deluxe edition
  const distinctEdition = findMatchingDiaryAlbum(
    {
      musicbrainzReleaseGroupId: 'itunes:album:123',
      title: 'Discovery',
      artistName: 'Daft Punk',
    },
    diary,
  );
  assert.equal(distinctEdition, null);
});

test('Search-time track selection restores previously completed tracks, prevents duplicates, and computes completion preview', () => {
  const album: AlbumRecord = {
    ...makeAlbum(10, 'itunes:album:1789', 'Hurry Up Tomorrow', 'The Weeknd', '2025'),
    trackCount: 22,
  };
  const makePartialTracks = (from: number, to: number, date: string, sessionId: number) =>
    Array.from({ length: to - from + 1 }, (_, i) => {
      const n = from + i;
      return {
        id: sessionId * 100 + n,
        profileId: 1,
        gymSessionId: sessionId,
        albumId: album.id,
        trackKey: makeTrackKey(1, n),
        providerTrackId: `itunes:track:${n}`,
        discNumber: 1,
        trackNumber: n,
        trackTitle: `Track ${n}`,
        durationMs: 180_000,
        createdAt: `${date}T10:00:00.000Z`,
      };
    });

  // Day 1 (Dec 29): logged tracks 1-8 directly from search
  const day1Session: GymSessionRecord = {
    id: 1,
    profileId: 1,
    sessionDate: '2025-12-29',
    createdAt: '2025-12-29T10:00:00.000Z',
    updatedAt: '2025-12-29T10:00:00.000Z',
    logs: [
      {
        id: 11,
        gymSessionId: 1,
        albumId: album.id,
        sortOrder: 0,
        isPartial: true,
        totalTracksSnapshot: 22,
        trackCompletions: makePartialTracks(1, 8, '2025-12-29', 1),
        createdAt: '2025-12-29T10:00:00.000Z',
        album,
      },
    ],
  };

  const progressAfterDay1 = computeAlbumProgress(album.musicbrainzReleaseGroupId, [day1Session], {
    knownTrackCount: 22,
  });
  assert.equal(progressAfterDay1.status, 'in_progress');
  assert.equal(progressAfterDay1.completedCount, 8);

  // Day 2 (Dec 30): user searches the same album again -> tracks 1-8 must be locked with date Dec 29
  const day2Partition = partitionTrackKeysForSessionDate(
    progressAfterDay1,
    '2025-12-30',
    [day1Session],
    album.musicbrainzReleaseGroupId,
  );
  assert.equal(day2Partition.hasActivePartialRun, true);
  assert.equal(day2Partition.previousTrackKeys.size, 8);
  assert.equal(day2Partition.previousTrackDateMap['d1:t1'], '2025-12-29');
  assert.equal(day2Partition.previousTrackDateMap['d1:t8'], '2025-12-29');
  assert.equal(day2Partition.previousTrackDateMap['d1:t9'], undefined);
  assert.equal(day2Partition.currentDateTrackKeys.size, 0);

  // Empty new selection on Day 2 reports 0 new tracks (prevents empty submission)
  const emptyPreview = computeSelectionPreview({
    previousKeys: day2Partition.previousTrackKeys,
    selectedKeys: new Set(['d1:t1', 'd1:t2']), // even if locked keys slipped in, never double-count
    totalTracks: 22,
  });
  assert.equal(emptyPreview.previousCount, 8);
  assert.equal(emptyPreview.selectedNewCount, 0);
  assert.equal(emptyPreview.projectedCompleted, 8);
  assert.equal(emptyPreview.willCompleteAlbum, false);

  // Selecting remaining tracks 9-22 on Day 2 predicts completion
  const completeKeys = new Set(Array.from({ length: 14 }, (_, i) => makeTrackKey(1, 9 + i)));
  const day2Preview = computeSelectionPreview({
    previousKeys: day2Partition.previousTrackKeys,
    selectedKeys: completeKeys,
    totalTracks: 22,
  });
  assert.equal(day2Preview.previousCount, 8);
  assert.equal(day2Preview.selectedNewCount, 14);
  assert.equal(day2Preview.projectedCompleted, 22);
  assert.equal(day2Preview.remainingAfter, 0);
  assert.equal(day2Preview.willCompleteAlbum, true);

  // Editing Day 1 itself shows Day 1 tracks as editable, NOT locked
  const editDay1Partition = partitionTrackKeysForSessionDate(
    progressAfterDay1,
    '2025-12-29',
    [day1Session],
    album.musicbrainzReleaseGroupId,
  );
  assert.equal(editDay1Partition.previousTrackKeys.size, 0);
  assert.equal(editDay1Partition.currentDateTrackKeys.size, 8);

  // Save Day 2 (9-22) -> album transitions to Completed (1 listen)
  const day2Session: GymSessionRecord = {
    id: 2,
    profileId: 1,
    sessionDate: '2025-12-30',
    createdAt: '2025-12-30T10:00:00.000Z',
    updatedAt: '2025-12-30T10:00:00.000Z',
    logs: [
      {
        id: 21,
        gymSessionId: 2,
        albumId: album.id,
        sortOrder: 0,
        isPartial: true,
        totalTracksSnapshot: 22,
        trackCompletions: makePartialTracks(9, 22, '2025-12-30', 2),
        createdAt: '2025-12-30T10:00:00.000Z',
        album,
      },
    ],
  };

  const progressAfterDay2 = computeAlbumProgress(
    album.musicbrainzReleaseGroupId,
    [day1Session, day2Session],
    { knownTrackCount: 22 },
  );
  assert.equal(progressAfterDay2.status, 'completed');
  assert.equal(progressAfterDay2.completedListenCount, 1);

  // Day 3 (Dec 31): searching a completed album allows starting a fresh re-listen without overwriting Dec 29-30
  const day3Partition = partitionTrackKeysForSessionDate(
    progressAfterDay2,
    '2025-12-31',
    [day1Session, day2Session],
    album.musicbrainzReleaseGroupId,
  );
  assert.equal(day3Partition.isCompletedIdle, true);
  assert.equal(day3Partition.previousTrackKeys.size, 0);

  const day3Session: GymSessionRecord = {
    id: 3,
    profileId: 1,
    sessionDate: '2025-12-31',
    createdAt: '2025-12-31T10:00:00.000Z',
    updatedAt: '2025-12-31T10:00:00.000Z',
    logs: [
      {
        id: 31,
        gymSessionId: 3,
        albumId: album.id,
        sortOrder: 0,
        isPartial: true,
        totalTracksSnapshot: 22,
        trackCompletions: makePartialTracks(1, 5, '2025-12-31', 3),
        createdAt: '2025-12-31T10:00:00.000Z',
        album,
      },
    ],
  };

  const progressAfterRelistenStart = computeAlbumProgress(
    album.musicbrainzReleaseGroupId,
    [day1Session, day2Session, day3Session],
    { knownTrackCount: 22 },
  );
  assert.equal(progressAfterRelistenStart.completedListenCount, 1);
  assert.equal(progressAfterRelistenStart.status, 'in_progress');
  assert.equal(progressAfterRelistenStart.completedCount, 5);
  assert.equal(progressAfterRelistenStart.sessions.length, 3);
  assert.equal(
    collectCompletedListenEvents([day1Session, day2Session, day3Session]).length,
    1,
  );
});

test('Dynamic Album Atmosphere selects latest logged album, ignores None days, counts partials, and invalidates cache keys when artwork changes', () => {
  const albumA: AlbumRecord = {
    id: 1,
    musicbrainzReleaseGroupId: 'itunes:album:1001',
    musicbrainzReleaseId: null,
    title: 'Kiss Land',
    artistName: 'The Weeknd',
    releaseDate: '2013-09-10',
    artworkUrl: 'https://is1-ssl.mzstatic.com/image/thumb/a.jpg/600x600bb.jpg',
    trackCount: 10,
    primaryType: 'Album',
    createdAt: '2025-12-01T10:00:00.000Z',
  };
  const albumB: AlbumRecord = {
    ...albumA,
    id: 2,
    musicbrainzReleaseGroupId: 'itunes:album:2002',
    title: 'After Hours',
    artworkUrl: 'https://is1-ssl.mzstatic.com/image/thumb/b.jpg/600x600bb.jpg',
  };

  // Empty archive returns null
  assert.equal(findAtmosphereAlbum([]), null);

  // Only None days returns null (falls back to default black and lime)
  const noneOnly: GymSessionRecord = {
    id: 10,
    profileId: 1,
    sessionDate: '2025-12-05',
    createdAt: '2025-12-05T10:00:00.000Z',
    updatedAt: '2025-12-05T10:00:00.000Z',
    logs: [],
  };
  assert.equal(findAtmosphereAlbum([noneOnly]), null);

  // Older partial album + newer None day -> keeps partial album atmosphere
  const partialSession: GymSessionRecord = {
    id: 11,
    profileId: 1,
    sessionDate: '2025-12-04',
    createdAt: '2025-12-04T10:00:00.000Z',
    updatedAt: '2025-12-04T10:00:00.000Z',
    logs: [
      {
        id: 101,
        gymSessionId: 11,
        albumId: albumA.id,
        sortOrder: 0,
        isPartial: true,
        totalTracksSnapshot: 10,
        createdAt: '2025-12-04T10:00:00.000Z',
        album: albumA,
      },
    ],
  };
  const kept = findAtmosphereAlbum([noneOnly, partialSession]);
  assert.ok(kept);
  assert.equal(kept.album.title, 'Kiss Land');
  assert.equal(kept.sessionDate, '2025-12-04');

  // Newer album log switches atmosphere to the latest logged album
  const newerFullSession: GymSessionRecord = {
    id: 12,
    profileId: 1,
    sessionDate: '2025-12-06',
    createdAt: '2025-12-06T10:00:00.000Z',
    updatedAt: '2025-12-06T10:00:00.000Z',
    logs: [
      {
        id: 102,
        gymSessionId: 12,
        albumId: albumB.id,
        sortOrder: 0,
        isPartial: false,
        totalTracksSnapshot: 14,
        createdAt: '2025-12-06T10:00:00.000Z',
        album: albumB,
      },
    ],
  };
  const updated = findAtmosphereAlbum([partialSession, noneOnly, newerFullSession]);
  assert.ok(updated);
  assert.equal(updated.album.title, 'After Hours');

  // Same album with updated artwork URL yields a distinct cache key
  const key1 = makeAtmosphereSourceKey(albumA);
  const key2 = makeAtmosphereSourceKey({
    ...albumA,
    artworkUrl: 'https://is1-ssl.mzstatic.com/image/thumb/a-new.jpg/600x600bb.jpg',
  });
  assert.notEqual(key1, key2);

  // Chromatic extraction favors vibrant hue over flat black border
  const width = 8;
  const height = 8;
  const redPixels = new Uint8ClampedArray(width * height * 4);
  for (let i = 0; i < width * height; i += 1) {
    const isAccent = i % 3 === 0;
    redPixels[i * 4] = isAccent ? 200 : 12;
    redPixels[i * 4 + 1] = isAccent ? 24 : 12;
    redPixels[i * 4 + 2] = isAccent ? 40 : 12;
    redPixels[i * 4 + 3] = 255;
  }
  const rgb = extractDominantRgbFromPixels(redPixels, width, height);
  const palette = buildAtmospherePaletteFromRgb(rgb.r, rgb.g, rgb.b, key1);
  assert.equal(palette.isMonochrome, false);
  const hsl = rgbToHsl(rgb.r, rgb.g, rgb.b);
  assert.ok(hsl.s > 0.5);

  // Grayscale artwork yields a calm monochrome palette
  const grayPalette = buildAtmospherePaletteFromRgb(120, 122, 124, 'mono-key');
  assert.equal(grayPalette.isMonochrome, true);
  assert.equal(grayPalette.surface, '#141517');
});

test('PART 12 regression tests A-F: visit album removal and replacement never resurrect removed albums', () => {
  const albumA = makeAlbum(101, 'rg-album-a', 'Album A', 'Artist One', '2021');
  const albumB = makeAlbum(102, 'rg-album-b', 'Album B', 'Artist Two', '2022');
  const albumC = makeAlbum(103, 'rg-album-c', 'Album C', 'Artist Three', '2023');

  const inputA = {
    musicbrainzReleaseGroupId: albumA.musicbrainzReleaseGroupId,
    title: albumA.title,
    artistName: albumA.artistName,
    trackCount: 10,
    isPartial: false,
    totalTracksSnapshot: 10,
    trackCompletions: [],
  };
  const inputB = {
    musicbrainzReleaseGroupId: albumB.musicbrainzReleaseGroupId,
    title: albumB.title,
    artistName: albumB.artistName,
    trackCount: 12,
    isPartial: false,
    totalTracksSnapshot: 12,
    trackCompletions: [],
  };
  const inputC = {
    musicbrainzReleaseGroupId: albumC.musicbrainzReleaseGroupId,
    title: albumC.title,
    artistName: albumC.artistName,
    trackCount: 8,
    isPartial: false,
    totalTracksSnapshot: 8,
    trackCompletions: [],
  };

  // Sanity: additive single-album save is still allowed ONLY when no existing album was removed
  const sameAlbumUpdate = reconcileTrackPanelSubmit({
    existingSessionLogs: [{ album: albumA }],
    queuedAlbums: [inputA],
    submittedAlbum: inputA,
  });
  assert.equal(sameAlbumUpdate.strategy, 'save_partial_progress');
  assert.deepEqual(sameAlbumUpdate.removedRgIds, []);

  // Test A: Replace Album A with Album B (user clicked X on A, queue is [], logs B)
  const existingSingle = makeSession(1, '2026-12-28', [albumA]);
  const replaceAWithB = reconcileTrackPanelSubmit({
    existingSessionLogs: existingSingle.logs,
    queuedAlbums: [],
    submittedAlbum: inputB,
  });
  assert.equal(replaceAWithB.strategy, 'upsert_session');
  assert.deepEqual(replaceAWithB.removedRgIds, ['rg-album-a']);
  assert.deepEqual(
    replaceAWithB.nextAlbums.map((a) => a.musicbrainzReleaseGroupId),
    ['rg-album-b'],
  );
  const afterReplaceA = applyPendingQueue([existingSingle], [
    {
      id: 'rep-1',
      type: 'upsert_session',
      sessionDate: '2026-12-28',
      createdAt: '2026-12-28T12:00:00.000Z',
      payload: { mode: 'music', albums: replaceAWithB.nextAlbums },
    },
  ]);
  assert.deepEqual(
    afterReplaceA[0].logs.map((l) => l.album.musicbrainzReleaseGroupId),
    ['rg-album-b'],
  );

  // Test B: Remove Album A without replacement -> saved as None visit, album stays on other dates
  const otherDateWithA = makeSession(2, '2026-12-20', [albumA]);
  const afterClearAll = applyPendingQueue([existingSingle, otherDateWithA], [
    {
      id: 'clear-1',
      type: 'upsert_session',
      sessionDate: '2026-12-28',
      createdAt: '2026-12-28T12:05:00.000Z',
      payload: { mode: 'none', albums: [] },
    },
  ]);
  const dec28 = afterClearAll.find((s) => s.sessionDate === '2026-12-28')!;
  const dec20 = afterClearAll.find((s) => s.sessionDate === '2026-12-20')!;
  assert.equal(dec28.logs.length, 0);
  assert.deepEqual(
    dec20.logs.map((l) => l.album.musicbrainzReleaseGroupId),
    ['rg-album-a'],
  );

  // Test C: Multi-album [A, B] -> remove A, keep B, add C -> B and C remain, A absent, no duplicates
  const existingMulti = makeSession(3, '2026-12-27', [albumA, albumB]);
  const multiEdit = reconcileTrackPanelSubmit({
    existingSessionLogs: existingMulti.logs,
    queuedAlbums: [inputB, inputB],
    submittedAlbum: inputC,
  });
  assert.equal(multiEdit.strategy, 'upsert_session');
  assert.deepEqual(multiEdit.removedRgIds, ['rg-album-a']);
  assert.deepEqual(
    multiEdit.nextAlbums.map((a) => a.musicbrainzReleaseGroupId),
    ['rg-album-b', 'rg-album-c'],
  );
  const afterMultiEdit = applyPendingQueue([existingMulti], [
    {
      id: 'multi-1',
      type: 'upsert_session',
      sessionDate: '2026-12-27',
      createdAt: '2026-12-27T12:00:00.000Z',
      payload: { mode: 'music', albums: multiEdit.nextAlbums },
    },
  ]);
  assert.deepEqual(
    afterMultiEdit[0].logs.map((l) => l.album.musicbrainzReleaseGroupId),
    ['rg-album-b', 'rg-album-c'],
  );

  // Test D: Reload persistence simulation (serialized snapshot + re-read never restores A)
  const serializedSessions = JSON.parse(JSON.stringify(afterReplaceA)) as GymSessionRecord[];
  const reloadedDec28 = serializedSessions.find((s) => s.sessionDate === '2026-12-28')!;
  assert.equal(reloadedDec28.logs.length, 1);
  assert.equal(reloadedDec28.logs[0].album.musicbrainzReleaseGroupId, 'rg-album-b');

  // Test E: Offline queue compaction & replay drops earlier save_partial_progress for removed Album A
  let queue: PendingMutation[] = [];
  queue = reduceMutationQueue(queue, {
    id: 'q-partial-a',
    type: 'save_partial_progress',
    sessionDate: '2026-12-28',
    createdAt: '2026-12-28T09:00:00.000Z',
    payload: {
      album: inputA,
      isPartial: true,
      totalTracksSnapshot: 10,
      tracks: [
        {
          trackKey: makeTrackKey(1, 1),
          discNumber: 1,
          trackNumber: 1,
          trackTitle: 'Track 1',
        },
      ],
    },
  });
  queue = reduceMutationQueue(queue, {
    id: 'q-replace-b',
    type: 'upsert_session',
    sessionDate: '2026-12-28',
    createdAt: '2026-12-28T10:00:00.000Z',
    payload: {
      mode: 'music',
      albums: replaceAWithB.nextAlbums,
    },
  });
  // Must compact away q-partial-a so A can never resurrect during sync replay
  assert.equal(queue.length, 1);
  assert.equal(queue[0].id, 'q-replace-b');
  const replayed = applyPendingQueue([existingSingle], queue);
  assert.deepEqual(
    replayed[0].logs.map((l) => l.album.musicbrainzReleaseGroupId),
    ['rg-album-b'],
  );

  // Test F: Replace existing Album A with partially logged Album B preserving B's selected tracks
  const partialInputB = {
    ...inputB,
    isPartial: true,
    totalTracksSnapshot: 12,
    trackCompletions: [
      {
        trackKey: makeTrackKey(1, 1),
        discNumber: 1,
        trackNumber: 1,
        trackTitle: 'Opening',
        durationMs: 210000,
      },
      {
        trackKey: makeTrackKey(1, 2),
        discNumber: 1,
        trackNumber: 2,
        trackTitle: 'Second Cut',
        durationMs: 195000,
      },
    ],
  };
  const replaceWithPartialB = reconcileTrackPanelSubmit({
    existingSessionLogs: existingSingle.logs,
    queuedAlbums: [],
    submittedAlbum: partialInputB,
  });
  assert.equal(replaceWithPartialB.strategy, 'upsert_session');
  assert.deepEqual(replaceWithPartialB.removedRgIds, ['rg-album-a']);
  const afterPartialReplace = applyPendingQueue([existingSingle], [
    {
      id: 'partial-rep-1',
      type: 'upsert_session',
      sessionDate: '2026-12-28',
      createdAt: '2026-12-28T11:00:00.000Z',
      payload: { mode: 'music', albums: replaceWithPartialB.nextAlbums },
    },
  ]);
  assert.equal(afterPartialReplace[0].logs.length, 1);
  const replacedLog = afterPartialReplace[0].logs[0];
  assert.equal(replacedLog.album.musicbrainzReleaseGroupId, 'rg-album-b');
  assert.equal(replacedLog.isPartial, true);
  assert.equal(replacedLog.totalTracksSnapshot, 12);
  assert.deepEqual(
    (replacedLog.trackCompletions ?? []).map((t) => t.trackKey),
    ['d1:t1', 'd1:t2'],
  );
});

