import type {
  AlbumInput,
  GymSessionRecord,
  ListeningLogRecord,
  TrackCompletionInput,
} from '../types.ts';
import { deduplicateTrackCompletions, isValidTrackKey, makeTrackKey } from './progress.ts';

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

function toTrackInputs(log: ListeningLogRecord): TrackCompletionInput[] {
  return deduplicateTrackCompletions(
    (log.trackCompletions ?? []).map((t) => ({
      trackKey: isValidTrackKey(t.trackKey)
        ? t.trackKey.trim()
        : makeTrackKey(t.discNumber, t.trackNumber),
      providerTrackId: t.providerTrackId ?? null,
      discNumber: t.discNumber,
      trackNumber: t.trackNumber,
      trackTitle: t.trackTitle,
      durationMs: t.durationMs ?? null,
    })),
  );
}

function toAlbumInput(log: ListeningLogRecord): AlbumInput {
  const album = log.album;
  const tracks = toTrackInputs(log);
  const input: AlbumInput = {
    musicbrainzReleaseGroupId: album.musicbrainzReleaseGroupId,
    musicbrainzReleaseId: album.musicbrainzReleaseId ?? null,
    title: album.title,
    artistName: album.artistName,
    releaseDate: album.releaseDate ?? null,
    artworkUrl: album.artworkUrl ?? null,
    trackCount: album.trackCount ?? null,
    primaryType: album.primaryType ?? null,
  };
  if (typeof log.isPartial === 'boolean' || tracks.length > 0) {
    input.isPartial = Boolean(log.isPartial);
    input.totalTracksSnapshot = log.totalTracksSnapshot ?? album.trackCount ?? null;
    input.trackCompletions = tracks;
  }
  return input;
}

/**
 * Computes a conflict-safe, idempotent migration plan from guest local sessions
 * into an authenticated cloud account.
 *
 * Rules:
 * - Dates present only in guest storage are uploaded as-is (music or None), preserving partial tracks.
 * - Dates present in both are merged by union of unique musicbrainzReleaseGroupId AND union of
 *   trackKeys for matching partial logs so neither cloud nor guest progress is ever lost or duplicated.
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
        .map((l) => toAlbumInput(l))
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

    const cloudLogByRg = new Map<string, ListeningLogRecord>();
    for (const log of cloud.logs) {
      cloudLogByRg.set(log.album.musicbrainzReleaseGroupId, log);
    }

    let changed = false;
    const mergedCloudInputs = cloud.logs.map((cloudLog) => {
      const rgId = cloudLog.album.musicbrainzReleaseGroupId;
      const guestLog = guest.logs.find((l) => l.album.musicbrainzReleaseGroupId === rgId);
      if (!guestLog) {
        return toAlbumInput(cloudLog);
      }

      // Preserve completed full-album logs over partial logs on the same date
      if (!cloudLog.isPartial && guestLog.isPartial) {
        return toAlbumInput(cloudLog);
      }
      if (cloudLog.isPartial && !guestLog.isPartial) {
        changed = true;
        return toAlbumInput(guestLog);
      }

      const cloudTracks = toTrackInputs(cloudLog);
      const guestTracks = toTrackInputs(guestLog);
      const cloudKeySet = new Set(cloudTracks.map((t) => t.trackKey));
      const addedTracks = guestTracks.filter((t) => !cloudKeySet.has(t.trackKey));
      if (addedTracks.length === 0) {
        return toAlbumInput(cloudLog);
      }

      changed = true;
      const mergedTracks = deduplicateTrackCompletions([...cloudTracks, ...addedTracks]);
      const base = toAlbumInput(cloudLog);
      return {
        ...base,
        isPartial: Boolean(cloudLog.isPartial && guestLog.isPartial),
        totalTracksSnapshot:
          cloudLog.totalTracksSnapshot ??
          guestLog.totalTracksSnapshot ??
          cloudLog.album.trackCount ??
          guestLog.album.trackCount ??
          null,
        trackCompletions: mergedTracks,
      };
    });

    const missingFromCloud: AlbumInput[] = [];
    const seenGuest = new Set<string>();

    for (const log of guest.logs) {
      const rgId = log.album.musicbrainzReleaseGroupId;
      if (seenGuest.has(rgId)) continue;
      seenGuest.add(rgId);
      if (!cloudLogByRg.has(rgId)) {
        missingFromCloud.push(toAlbumInput(log));
        changed = true;
      }
    }

    if (!changed) {
      skippedIdenticalCount += 1;
      actions.push({
        sessionDate: guest.sessionDate,
        mode: cloud.logs.length > 0 ? 'music' : 'none',
        albums: mergedCloudInputs,
        kind: 'skip_identical',
      });
      continue;
    }

    const mergedAlbums = [...mergedCloudInputs, ...missingFromCloud];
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
