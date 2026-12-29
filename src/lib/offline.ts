import type {
  AlbumInput,
  GymSessionRecord,
  PendingMutation,
  TrackCompletionInput,
  TrackCompletionRecord,
} from '../types.ts';
import { buildCoverArtUrl, isMusicBrainzUuid, upgradeCoverArtUrl } from './artwork.ts';
import { deduplicateTrackCompletions, isValidTrackKey, makeTrackKey } from './progress.ts';

function sessionsCacheKey(uid: string): string {
  return `recordly:sessions:${uid}`;
}

function legacySessionsCacheKey(uid: string): string {
  return `albumlog:sessions:${uid}`;
}

function queueKey(uid: string): string {
  return `recordly:queue:${uid}`;
}

function legacyQueueKey(uid: string): string {
  return `albumlog:queue:${uid}`;
}

function safeReadJson<T>(key: string, fallback: T, legacyKey?: string): T {
  try {
    const raw = localStorage.getItem(key) ?? (legacyKey ? localStorage.getItem(legacyKey) : null);
    if (!raw) return fallback;
    return JSON.parse(raw) as T;
  } catch {
    return fallback;
  }
}

function safeWriteJson(key: string, value: unknown): void {
  try {
    localStorage.setItem(key, JSON.stringify(value));
  } catch (error) {
    console.error('Could not persist offline state:', error);
  }
}

export function loadCachedSessions(uid: string): GymSessionRecord[] {
  return safeReadJson<GymSessionRecord[]>(sessionsCacheKey(uid), [], legacySessionsCacheKey(uid));
}

export function saveCachedSessions(uid: string, sessions: GymSessionRecord[]): void {
  safeWriteJson(sessionsCacheKey(uid), sessions);
}

export function loadPendingQueue(uid: string): PendingMutation[] {
  return safeReadJson<PendingMutation[]>(queueKey(uid), [], legacyQueueKey(uid));
}

export function savePendingQueue(uid: string, queue: PendingMutation[]): void {
  safeWriteJson(queueKey(uid), queue);
  if (queue.length === 0) {
    try {
      localStorage.removeItem(legacyQueueKey(uid));
    } catch {
      // Ignore storage cleanup failures
    }
  }
}

/**
 * Pure queue reducer that compacts conflicting mutations and reconciles
 * offline `remove_album` operations against queued `upsert_session` / `add_album`
 * items so negative temporary album IDs are never sent to the server.
 */
export function reduceMutationQueue(
  existing: PendingMutation[],
  mutation: PendingMutation,
): PendingMutation[] {
  if (mutation.type === 'upsert_session' || mutation.type === 'delete_session') {
    const next = existing.filter((item) => item.sessionDate !== mutation.sessionDate);
    next.push(mutation);
    return next;
  }

  if (mutation.type === 'set_artwork' && mutation.payload?.musicbrainzReleaseGroupId) {
    const rgId = mutation.payload.musicbrainzReleaseGroupId;
    const next = existing.filter(
      (item) =>
        !(
          item.type === 'set_artwork' &&
          item.payload?.musicbrainzReleaseGroupId === rgId
        ),
    );
    next.push(mutation);
    return next;
  }

  if (mutation.type === 'save_partial_progress' && mutation.payload?.album) {
    const rgId = mutation.payload.album.musicbrainzReleaseGroupId;
    const next = existing.filter(
      (item) =>
        !(
          item.sessionDate === mutation.sessionDate &&
          (item.type === 'save_partial_progress' || item.type === 'add_album') &&
          item.payload?.album?.musicbrainzReleaseGroupId === rgId
        ),
    );
    next.push(mutation);
    return next;
  }

  if (mutation.type === 'remove_album') {
    const rgId = mutation.payload?.musicbrainzReleaseGroupId;
    const albumId = mutation.payload?.albumId;
    let handledInQueue = false;
    const next: PendingMutation[] = [];

    for (const item of existing) {
      if (item.sessionDate !== mutation.sessionDate || !rgId) {
        next.push(item);
        continue;
      }

      if (
        (item.type === 'add_album' || item.type === 'save_partial_progress') &&
        item.payload?.album?.musicbrainzReleaseGroupId === rgId
      ) {
        handledInQueue = true;
        continue;
      }

      if (item.type === 'upsert_session' && item.payload?.albums) {
        const filteredAlbums = item.payload.albums.filter(
          (a) => a.musicbrainzReleaseGroupId !== rgId,
        );
        if (filteredAlbums.length !== item.payload.albums.length) {
          handledInQueue = true;
          next.push({
            ...item,
            createdAt: mutation.createdAt,
            payload: {
              ...item.payload,
              mode: filteredAlbums.length === 0 ? 'none' : item.payload.mode ?? 'music',
              albums: filteredAlbums,
            },
          });
          continue;
        }
      }

      next.push(item);
    }

    // Never enqueue a negative temp ID delete — it can never match a PostgreSQL row.
    if (handledInQueue || (albumId !== undefined && albumId < 0)) {
      return next;
    }

    next.push(mutation);
    return next;
  }

  return [...existing, mutation];
}

export function enqueueMutation(uid: string, mutation: PendingMutation): PendingMutation[] {
  const existing = loadPendingQueue(uid);
  const next = reduceMutationQueue(existing, mutation);
  savePendingQueue(uid, next);
  return next;
}

export function isLikelyNetworkError(error: unknown): boolean {
  if (typeof navigator !== 'undefined' && !navigator.onLine) return true;
  if (error instanceof TypeError) return true;
  if (error instanceof Error && /failed to fetch|networkerror|load failed/i.test(error.message)) {
    return true;
  }
  return false;
}

let tempIdCounter = -1;
function nextTempId(): number {
  tempIdCounter -= 1;
  return tempIdCounter;
}

function tempAlbumRecord(input: AlbumInput) {
  return {
    id: nextTempId(),
    musicbrainzReleaseGroupId: input.musicbrainzReleaseGroupId,
    musicbrainzReleaseId: input.musicbrainzReleaseId ?? null,
    title: input.title,
    artistName: input.artistName,
    releaseDate: input.releaseDate ?? null,
    artworkUrl: input.artworkUrl
      ? upgradeCoverArtUrl(input.artworkUrl, '1200')
      : isMusicBrainzUuid(input.musicbrainzReleaseGroupId)
        ? buildCoverArtUrl('release-group', input.musicbrainzReleaseGroupId, '1200')
        : null,
    trackCount: input.trackCount ?? null,
    primaryType: input.primaryType ?? null,
    createdAt: new Date().toISOString(),
  };
}

/**
 * Applies queued offline mutations on top of cached server sessions so users
 * always see their latest unsynchronized changes reliably across reloads.
 */
export function applyPendingQueue(
  baseSessions: GymSessionRecord[],
  queue: PendingMutation[],
): GymSessionRecord[] {
  if (queue.length === 0) return baseSessions;

  const byDate = new Map<string, GymSessionRecord>();
  for (const s of baseSessions) {
    byDate.set(s.sessionDate, {
      ...s,
      logs: [...s.logs],
    });
  }

  for (const item of queue) {
    if (item.type === 'delete_session') {
      byDate.delete(item.sessionDate);
      continue;
    }

    if (item.type === 'upsert_session') {
      const mode = item.payload?.mode ?? 'none';
      const albumInputs = mode === 'none' ? [] : item.payload?.albums ?? [];
      const seen = new Set<string>();
      const uniqueInputs = albumInputs.filter((a) => {
        if (seen.has(a.musicbrainzReleaseGroupId)) return false;
        seen.add(a.musicbrainzReleaseGroupId);
        return true;
      });
      const existing = byDate.get(item.sessionDate);
      const sessionId = existing?.id ?? nextTempId();
      const nowIso = item.createdAt;
      byDate.set(item.sessionDate, {
        id: sessionId,
        profileId: existing?.profileId ?? 0,
        sessionDate: item.sessionDate,
        createdAt: existing?.createdAt ?? nowIso,
        updatedAt: nowIso,
        pendingSync: true,
        logs: uniqueInputs.map((a, idx) => {
          const matchedExisting = existing?.logs.find(
            (l) => l.album.musicbrainzReleaseGroupId === a.musicbrainzReleaseGroupId,
          );
          const albumId = matchedExisting?.albumId ?? nextTempId();
          const hasExplicitTracks = Array.isArray(a.trackCompletions);
          const trackCompletions: TrackCompletionRecord[] = hasExplicitTracks
            ? deduplicateTrackCompletions(
                (a.trackCompletions ?? []).map((t) => ({
                  ...t,
                  trackKey: isValidTrackKey(t.trackKey)
                    ? t.trackKey.trim()
                    : makeTrackKey(t.discNumber, t.trackNumber),
                })),
              ).map((t) => ({
                id: nextTempId(),
                profileId: existing?.profileId ?? 0,
                gymSessionId: sessionId,
                albumId,
                trackKey: t.trackKey,
                providerTrackId: t.providerTrackId ?? null,
                discNumber: t.discNumber,
                trackNumber: t.trackNumber,
                trackTitle: t.trackTitle,
                durationMs: t.durationMs ?? null,
                createdAt: nowIso,
              }))
            : (matchedExisting?.trackCompletions ?? []);
          return {
            id: matchedExisting?.id ?? nextTempId(),
            gymSessionId: sessionId,
            albumId,
            sortOrder: idx,
            isPartial:
              typeof a.isPartial === 'boolean'
                ? a.isPartial
                : Boolean(matchedExisting?.isPartial),
            totalTracksSnapshot:
              typeof a.totalTracksSnapshot === 'number'
                ? a.totalTracksSnapshot
                : a.totalTracksSnapshot === null
                  ? null
                  : (matchedExisting?.totalTracksSnapshot ?? a.trackCount ?? null),
            trackCompletions,
            createdAt: matchedExisting?.createdAt ?? nowIso,
            album: matchedExisting?.album ?? tempAlbumRecord(a),
          };
        }),
      });
      continue;
    }

    if (item.type === 'save_partial_progress' && item.payload?.album) {
      const input = item.payload.album;
      const rgId = input.musicbrainzReleaseGroupId;
      const isPartial = item.payload.isPartial ?? true;
      const rawTracks: TrackCompletionInput[] = item.payload.tracks ?? [];
      const dedupedTracks = deduplicateTrackCompletions(
        rawTracks.map((t) => ({
          ...t,
          trackKey: isValidTrackKey(t.trackKey)
            ? t.trackKey.trim()
            : makeTrackKey(t.discNumber, t.trackNumber),
        })),
      );
      const snapshot =
        typeof item.payload.totalTracksSnapshot === 'number' &&
        item.payload.totalTracksSnapshot > 0
          ? item.payload.totalTracksSnapshot
          : input.trackCount ?? null;

      let existing = byDate.get(item.sessionDate);
      if (!existing) {
        existing = {
          id: nextTempId(),
          profileId: 0,
          sessionDate: item.sessionDate,
          createdAt: item.createdAt,
          updatedAt: item.createdAt,
          pendingSync: true,
          logs: [],
        };
        byDate.set(item.sessionDate, existing);
      }

      const matched = existing.logs.find(
        (l) => l.album.musicbrainzReleaseGroupId === rgId,
      );

      if (isPartial && dedupedTracks.length === 0) {
        existing.logs = existing.logs
          .filter((l) => l.album.musicbrainzReleaseGroupId !== rgId)
          .map((l, idx) => ({ ...l, sortOrder: idx }));
        existing.updatedAt = item.createdAt;
        existing.pendingSync = true;
        continue;
      }

      const album = matched
        ? {
            ...matched.album,
            trackCount: matched.album.trackCount ?? snapshot ?? input.trackCount ?? null,
          }
        : tempAlbumRecord({ ...input, trackCount: input.trackCount ?? snapshot });

      const completionRecords: TrackCompletionRecord[] = dedupedTracks.map((t) => ({
        id: nextTempId(),
        profileId: existing!.profileId,
        gymSessionId: existing!.id,
        albumId: album.id,
        trackKey: t.trackKey,
        providerTrackId: t.providerTrackId ?? null,
        discNumber: t.discNumber,
        trackNumber: t.trackNumber,
        trackTitle: t.trackTitle,
        durationMs: t.durationMs ?? null,
        createdAt: item.createdAt,
      }));

      if (matched) {
        existing.logs = existing.logs.map((l) =>
          l.album.musicbrainzReleaseGroupId === rgId
            ? {
                ...l,
                isPartial,
                totalTracksSnapshot: snapshot ?? l.totalTracksSnapshot ?? null,
                trackCompletions: completionRecords,
                album,
              }
            : l,
        );
      } else {
        existing.logs.push({
          id: nextTempId(),
          gymSessionId: existing.id,
          albumId: album.id,
          sortOrder: existing.logs.length,
          isPartial,
          totalTracksSnapshot: snapshot,
          trackCompletions: completionRecords,
          createdAt: item.createdAt,
          album,
        });
      }
      existing.updatedAt = item.createdAt;
      existing.pendingSync = true;
      continue;
    }

    if (item.type === 'add_album' && item.payload?.album) {
      const input = item.payload.album;
      const existing = byDate.get(item.sessionDate);
      if (existing) {
        const exists = existing.logs.some(
          (l) => l.album.musicbrainzReleaseGroupId === input.musicbrainzReleaseGroupId,
        );
        if (!exists) {
          const album = tempAlbumRecord(input);
          existing.logs.push({
            id: nextTempId(),
            gymSessionId: existing.id,
            albumId: album.id,
            sortOrder: existing.logs.length,
            isPartial: false,
            totalTracksSnapshot: album.trackCount ?? null,
            trackCompletions: [],
            createdAt: item.createdAt,
            album,
          });
          existing.updatedAt = item.createdAt;
          existing.pendingSync = true;
        }
      } else {
        const sessionId = nextTempId();
        const album = tempAlbumRecord(input);
        byDate.set(item.sessionDate, {
          id: sessionId,
          profileId: 0,
          sessionDate: item.sessionDate,
          createdAt: item.createdAt,
          updatedAt: item.createdAt,
          pendingSync: true,
          logs: [
            {
              id: nextTempId(),
              gymSessionId: sessionId,
              albumId: album.id,
              sortOrder: 0,
              isPartial: false,
              totalTracksSnapshot: album.trackCount ?? null,
              trackCompletions: [],
              createdAt: item.createdAt,
              album,
            },
          ],
        });
      }
      continue;
    }

    if (item.type === 'remove_album') {
      const existing = byDate.get(item.sessionDate);
      if (existing) {
        existing.logs = existing.logs.filter((l) => {
          if (item.payload?.albumId !== undefined && l.albumId === item.payload.albumId) {
            return false;
          }
          if (
            item.payload?.musicbrainzReleaseGroupId &&
            l.album.musicbrainzReleaseGroupId === item.payload.musicbrainzReleaseGroupId
          ) {
            return false;
          }
          return true;
        });
        existing.updatedAt = item.createdAt;
        existing.pendingSync = true;
      }
      continue;
    }

    if (item.type === 'set_artwork' && item.payload?.musicbrainzReleaseGroupId) {
      const rgId = item.payload.musicbrainzReleaseGroupId;
      const nextUrl =
        item.payload.artworkDataUrl ??
        (isMusicBrainzUuid(rgId) ? buildCoverArtUrl('release-group', rgId, '1200') : null);
      for (const session of byDate.values()) {
        let changed = false;
        session.logs = session.logs.map((l) => {
          if (l.album.musicbrainzReleaseGroupId !== rgId) return l;
          changed = true;
          return { ...l, album: { ...l.album, artworkUrl: nextUrl } };
        });
        if (changed) {
          session.pendingSync = true;
        }
      }
    }
  }

  return Array.from(byDate.values()).sort((a, b) =>
    a.sessionDate < b.sessionDate ? 1 : a.sessionDate > b.sessionDate ? -1 : 0,
  );
}
