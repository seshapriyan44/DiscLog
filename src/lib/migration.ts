import type { AlbumInput, GymSessionRecord } from '../types.ts';

export interface MigrationAction {
  sessionDate: string;
  mode: 'music' | 'none';
  albums: AlbumInput[];
  kind: 'create' | 'merge' | 'skip_identical';
}

export interface MigrationPlan {
  actions: MigrationAction[];
  toUploadCount: number;
  newDatesCount: number;
  mergedDatesCount: number;
  skippedIdenticalCount: number;
}

function toAlbumInput(album: GymSessionRecord['logs'][number]['album']): AlbumInput {
  return {
    musicbrainzReleaseGroupId: album.musicbrainzReleaseGroupId,
    musicbrainzReleaseId: album.musicbrainzReleaseId ?? null,
    title: album.title,
    artistName: album.artistName,
    releaseDate: album.releaseDate ?? null,
    artworkUrl: album.artworkUrl ?? null,
    trackCount: album.trackCount ?? null,
    primaryType: album.primaryType ?? null,
  };
}

/**
 * Computes a conflict-safe, idempotent migration plan from guest local sessions
 * into an authenticated cloud account.
 *
 * Rules:
 * - Dates present only in guest storage are uploaded as-is (music or None).
 * - Dates present in both are merged by union of unique musicbrainzReleaseGroupId
 *   so neither cloud nor guest albums are ever lost or duplicated.
 * - Identical dates are skipped so repeated syncs are no-ops.
 */
export function planGuestMigration(
  guestSessions: GymSessionRecord[],
  cloudSessions: GymSessionRecord[],
): MigrationPlan {
  const cloudByDate = new Map<string, GymSessionRecord>();
  for (const s of cloudSessions) {
    cloudByDate.set(s.sessionDate, s);
  }

  const actions: MigrationAction[] = [];
  let newDatesCount = 0;
  let mergedDatesCount = 0;
  let skippedIdenticalCount = 0;

  const sortedGuest = [...guestSessions].sort((a, b) =>
    a.sessionDate < b.sessionDate ? -1 : a.sessionDate > b.sessionDate ? 1 : 0,
  );

  for (const guest of sortedGuest) {
    const cloud = cloudByDate.get(guest.sessionDate);
    if (!cloud) {
      const seen = new Set<string>();
      const albums = guest.logs
        .map((l) => toAlbumInput(l.album))
        .filter((a) => {
          if (seen.has(a.musicbrainzReleaseGroupId)) return false;
          seen.add(a.musicbrainzReleaseGroupId);
          return true;
        });
      newDatesCount += 1;
      actions.push({
        sessionDate: guest.sessionDate,
        mode: albums.length > 0 ? 'music' : 'none',
        albums,
        kind: 'create',
      });
      continue;
    }

    const cloudIds = new Set(cloud.logs.map((l) => l.album.musicbrainzReleaseGroupId));
    const missingFromCloud: AlbumInput[] = [];
    const seenGuest = new Set<string>();

    for (const log of guest.logs) {
      const rgId = log.album.musicbrainzReleaseGroupId;
      if (seenGuest.has(rgId)) continue;
      seenGuest.add(rgId);
      if (!cloudIds.has(rgId)) {
        missingFromCloud.push(toAlbumInput(log.album));
      }
    }

    if (missingFromCloud.length === 0) {
      skippedIdenticalCount += 1;
      actions.push({
        sessionDate: guest.sessionDate,
        mode: cloud.logs.length > 0 ? 'music' : 'none',
        albums: cloud.logs.map((l) => toAlbumInput(l.album)),
        kind: 'skip_identical',
      });
      continue;
    }

    const mergedAlbums = [
      ...cloud.logs.map((l) => toAlbumInput(l.album)),
      ...missingFromCloud,
    ];
    mergedDatesCount += 1;
    actions.push({
      sessionDate: guest.sessionDate,
      mode: mergedAlbums.length > 0 ? 'music' : 'none',
      albums: mergedAlbums,
      kind: 'merge',
    });
  }

  return {
    actions,
    toUploadCount: newDatesCount + mergedDatesCount,
    newDatesCount,
    mergedDatesCount,
    skippedIdenticalCount,
  };
}
