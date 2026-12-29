import type {
  AlbumInput,
  AlbumRecord,
  AlbumTracklistResponse,
  GymSessionRecord,
  ListeningLogRecord,
  TrackCompletionInput,
  TrackCompletionRecord,
} from '../types.ts';
import {
  buildCoverArtUrl,
  isCustomArtworkDataUrl,
  isMusicBrainzUuid,
  upgradeCoverArtUrl,
} from './artwork.ts';
import { deduplicateTrackCompletions, isValidTrackKey, makeTrackKey } from './progress.ts';

const DB_NAME = 'recordly_guest_db';
const DB_VERSION = 1;
const SESSIONS_STORE = 'sessions';
const META_STORE = 'meta';

const FALLBACK_SESSIONS_KEY = 'recordly:guest:sessions';
const FALLBACK_NAME_KEY = 'recordly:guest:displayName';
const FALLBACK_ARTWORK_KEY = 'recordly:guest:customArtwork';
const FALLBACK_TRACKLIST_PREFIX = 'recordly:tracklist:';
const CUSTOM_ARTWORK_PREFIX = 'customArtwork:';
const TRACKLIST_CACHE_PREFIX = 'tracklist:';

function stableNegativeId(seed: string): number {
  let hash = 2166136261;
  for (let i = 0; i < seed.length; i++) {
    hash ^= seed.charCodeAt(i);
    hash = Math.imul(hash, 16777619);
  }
  const positive = (Math.abs(hash) % 2_000_000_000) + 1;
  return -positive;
}

function hasIndexedDB(): boolean {
  return typeof indexedDB !== 'undefined' && indexedDB !== null;
}

function openGuestDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open(DB_NAME, DB_VERSION);
    request.onupgradeneeded = () => {
      const db = request.result;
      if (!db.objectStoreNames.contains(SESSIONS_STORE)) {
        db.createObjectStore(SESSIONS_STORE, { keyPath: 'sessionDate' });
      }
      if (!db.objectStoreNames.contains(META_STORE)) {
        db.createObjectStore(META_STORE, { keyPath: 'key' });
      }
    };
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error ?? new Error('Could not open local guest database.'));
  });
}

function readFallbackSessions(): GymSessionRecord[] {
  try {
    const raw = localStorage.getItem(FALLBACK_SESSIONS_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? (parsed as GymSessionRecord[]) : [];
  } catch {
    return [];
  }
}

function writeFallbackSessions(sessions: GymSessionRecord[]): void {
  try {
    localStorage.setItem(FALLBACK_SESSIONS_KEY, JSON.stringify(sessions));
  } catch (error) {
    console.error('Could not write guest sessions fallback:', error);
  }
}

function sortSessionsDesc(sessions: GymSessionRecord[]): GymSessionRecord[] {
  return [...sessions].sort((a, b) =>
    a.sessionDate < b.sessionDate ? 1 : a.sessionDate > b.sessionDate ? -1 : 0,
  );
}

function buildGuestAlbum(input: AlbumInput, nowIso: string): AlbumRecord {
  const artworkUrl = input.artworkUrl?.trim()
    ? upgradeCoverArtUrl(input.artworkUrl.trim(), '1200')
    : isMusicBrainzUuid(input.musicbrainzReleaseGroupId)
      ? buildCoverArtUrl('release-group', input.musicbrainzReleaseGroupId, '1200')
      : null;
  return {
    id: stableNegativeId(`album:${input.musicbrainzReleaseGroupId}`),
    musicbrainzReleaseGroupId: input.musicbrainzReleaseGroupId,
    musicbrainzReleaseId: input.musicbrainzReleaseId ?? null,
    title: input.title.trim(),
    artistName: input.artistName.trim(),
    releaseDate: input.releaseDate ?? null,
    artworkUrl,
    trackCount: input.trackCount ?? null,
    primaryType: input.primaryType ?? null,
    createdAt: nowIso,
  };
}

function readFallbackArtworkMap(): Record<string, string> {
  try {
    const raw = localStorage.getItem(FALLBACK_ARTWORK_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw);
    return parsed && typeof parsed === 'object' ? (parsed as Record<string, string>) : {};
  } catch {
    return {};
  }
}

function writeFallbackArtworkMap(map: Record<string, string>): void {
  try {
    localStorage.setItem(FALLBACK_ARTWORK_KEY, JSON.stringify(map));
  } catch (error) {
    console.error('Could not write guest custom artwork fallback:', error);
  }
}

async function loadGuestCustomArtworkMap(): Promise<Record<string, string>> {
  if (!hasIndexedDB()) return readFallbackArtworkMap();
  try {
    const db = await openGuestDb();
    try {
      const entries = await new Promise<Array<{ key: string; value?: unknown }>>(
        (resolve, reject) => {
          const tx = db.transaction(META_STORE, 'readonly');
          const req = tx.objectStore(META_STORE).getAll();
          req.onsuccess = () =>
            resolve((req.result as Array<{ key: string; value?: unknown }>) ?? []);
          req.onerror = () => reject(req.error);
        },
      );
      const map: Record<string, string> = {};
      for (const entry of entries) {
        if (
          typeof entry.key === 'string' &&
          entry.key.startsWith(CUSTOM_ARTWORK_PREFIX) &&
          typeof entry.value === 'string' &&
          isCustomArtworkDataUrl(entry.value)
        ) {
          map[entry.key.slice(CUSTOM_ARTWORK_PREFIX.length)] = entry.value;
        }
      }
      return map;
    } finally {
      db.close();
    }
  } catch {
    return readFallbackArtworkMap();
  }
}

function buildGuestTrackCompletionRecords(
  tracks: TrackCompletionInput[],
  sessionDate: string,
  sessionId: number,
  albumId: number,
  rgId: string,
  nowIso: string,
): TrackCompletionRecord[] {
  const deduped = deduplicateTrackCompletions(
    tracks.map((t) => ({
      ...t,
      trackKey: isValidTrackKey(t.trackKey)
        ? t.trackKey.trim()
        : makeTrackKey(t.discNumber, t.trackNumber),
    })),
  );
  return deduped.map((t) => ({
    id: stableNegativeId(`track:${sessionDate}:${rgId}:${t.trackKey}`),
    profileId: 0,
    gymSessionId: sessionId,
    albumId,
    trackKey: t.trackKey,
    providerTrackId: t.providerTrackId ?? null,
    discNumber: t.discNumber,
    trackNumber: t.trackNumber,
    trackTitle: t.trackTitle.trim() || `Track ${t.trackNumber}`,
    durationMs:
      typeof t.durationMs === 'number' && t.durationMs > 0 ? Math.round(t.durationMs) : null,
    createdAt: nowIso,
  }));
}

function applyArtworkMapToSessions(
  sessions: GymSessionRecord[],
  customMap: Record<string, string>,
): GymSessionRecord[] {
  return sessions.map((session) => ({
    ...session,
    logs: session.logs.map((log) => {
      const custom = customMap[log.album.musicbrainzReleaseGroupId];
      const nextUrl = custom
        ? custom
        : log.album.artworkUrl
          ? upgradeCoverArtUrl(log.album.artworkUrl, '1200')
          : isMusicBrainzUuid(log.album.musicbrainzReleaseGroupId)
            ? buildCoverArtUrl('release-group', log.album.musicbrainzReleaseGroupId, '1200')
            : null;
      const normalizedPartial = Boolean(log.isPartial);
      const normalizedSnapshot = log.totalTracksSnapshot ?? null;
      const normalizedTracks = Array.isArray(log.trackCompletions) ? log.trackCompletions : [];
      if (
        nextUrl === log.album.artworkUrl &&
        log.isPartial === normalizedPartial &&
        log.totalTracksSnapshot === normalizedSnapshot &&
        log.trackCompletions === normalizedTracks
      ) {
        return log;
      }
      return {
        ...log,
        isPartial: normalizedPartial,
        totalTracksSnapshot: normalizedSnapshot,
        trackCompletions: normalizedTracks,
        album: {
          ...log.album,
          artworkUrl: nextUrl,
        },
      };
    }),
  }));
}

export async function loadGuestSessions(): Promise<GymSessionRecord[]> {
  if (!hasIndexedDB()) {
    const customMap = readFallbackArtworkMap();
    return sortSessionsDesc(applyArtworkMapToSessions(readFallbackSessions(), customMap));
  }
  try {
    const db = await openGuestDb();
    try {
      const rows = await new Promise<GymSessionRecord[]>((resolve, reject) => {
        const tx = db.transaction(SESSIONS_STORE, 'readonly');
        const store = tx.objectStore(SESSIONS_STORE);
        const req = store.getAll();
        req.onsuccess = () => resolve((req.result as GymSessionRecord[]) ?? []);
        req.onerror = () => reject(req.error);
      });
      const customMap = await loadGuestCustomArtworkMap();
      return sortSessionsDesc(applyArtworkMapToSessions(rows, customMap));
    } finally {
      db.close();
    }
  } catch (error) {
    console.error('IndexedDB read failed, using localStorage fallback:', error);
    const customMap = readFallbackArtworkMap();
    return sortSessionsDesc(applyArtworkMapToSessions(readFallbackSessions(), customMap));
  }
}

async function putGuestSessionRecord(session: GymSessionRecord): Promise<void> {
  if (!hasIndexedDB()) {
    const existing = readFallbackSessions().filter((s) => s.sessionDate !== session.sessionDate);
    writeFallbackSessions(sortSessionsDesc([session, ...existing]));
    return;
  }
  try {
    const db = await openGuestDb();
    try {
      await new Promise<void>((resolve, reject) => {
        const tx = db.transaction(SESSIONS_STORE, 'readwrite');
        tx.objectStore(SESSIONS_STORE).put(session);
        tx.oncomplete = () => resolve();
        tx.onerror = () => reject(tx.error);
        tx.onabort = () => reject(tx.error);
      });
    } finally {
      db.close();
    }
  } catch (error) {
    console.error('IndexedDB write failed, persisting to localStorage fallback:', error);
    const existing = readFallbackSessions().filter((s) => s.sessionDate !== session.sessionDate);
    writeFallbackSessions(sortSessionsDesc([session, ...existing]));
  }
}

export async function upsertGuestSession(
  sessionDate: string,
  mode: 'music' | 'none',
  albumInputs: AlbumInput[],
): Promise<GymSessionRecord> {
  const existingSessions = await loadGuestSessions();
  const existing = existingSessions.find((s) => s.sessionDate === sessionDate) ?? null;
  const nowIso = new Date().toISOString();
  const sessionId = existing?.id ?? stableNegativeId(`session:${sessionDate}`);

  const seen = new Set<string>();
  const dedupedInputs =
    mode === 'none'
      ? []
      : albumInputs.filter((a) => {
          if (seen.has(a.musicbrainzReleaseGroupId)) return false;
          seen.add(a.musicbrainzReleaseGroupId);
          return true;
        });

  const customMap = await loadGuestCustomArtworkMap();
  const logs: ListeningLogRecord[] = dedupedInputs.map((input, idx) => {
    const existingLog = existing?.logs.find(
      (l) => l.album.musicbrainzReleaseGroupId === input.musicbrainzReleaseGroupId,
    );
    const savedCustom = customMap[input.musicbrainzReleaseGroupId];
    const album = existingLog
      ? {
          ...existingLog.album,
          musicbrainzReleaseId: existingLog.album.musicbrainzReleaseId ?? input.musicbrainzReleaseId ?? null,
          trackCount: existingLog.album.trackCount ?? input.trackCount ?? null,
          releaseDate: existingLog.album.releaseDate ?? input.releaseDate ?? null,
          artworkUrl:
            savedCustom ??
            (isCustomArtworkDataUrl(existingLog.album.artworkUrl)
              ? existingLog.album.artworkUrl
              : existingLog.album.artworkUrl
                ? upgradeCoverArtUrl(existingLog.album.artworkUrl, '1200')
                : isMusicBrainzUuid(input.musicbrainzReleaseGroupId)
                  ? buildCoverArtUrl('release-group', input.musicbrainzReleaseGroupId, '1200')
                  : null),
        }
      : buildGuestAlbum(
          savedCustom ? { ...input, artworkUrl: savedCustom } : input,
          nowIso,
        );
    const hasExplicitPartial = typeof input.isPartial === 'boolean';
    const hasExplicitTracks = Array.isArray(input.trackCompletions);
    const isPartial = hasExplicitPartial ? Boolean(input.isPartial) : Boolean(existingLog?.isPartial);
    const totalTracksSnapshot =
      typeof input.totalTracksSnapshot === 'number' && input.totalTracksSnapshot > 0
        ? input.totalTracksSnapshot
        : input.totalTracksSnapshot === null
          ? null
          : (existingLog?.totalTracksSnapshot ?? album.trackCount ?? null);
    const trackCompletions = hasExplicitTracks
      ? buildGuestTrackCompletionRecords(
          input.trackCompletions ?? [],
          sessionDate,
          sessionId,
          album.id,
          input.musicbrainzReleaseGroupId,
          nowIso,
        )
      : (existingLog?.trackCompletions ?? []);
    return {
      id: existingLog?.id ?? stableNegativeId(`log:${sessionDate}:${input.musicbrainzReleaseGroupId}`),
      gymSessionId: sessionId,
      albumId: album.id,
      sortOrder: idx,
      isPartial,
      totalTracksSnapshot,
      trackCompletions,
      createdAt: existingLog?.createdAt ?? nowIso,
      album,
    };
  });

  const record: GymSessionRecord = {
    id: sessionId,
    profileId: 0,
    sessionDate,
    createdAt: existing?.createdAt ?? nowIso,
    updatedAt: nowIso,
    logs,
  };

  await putGuestSessionRecord(record);
  return record;
}

export async function upsertGuestPartialAlbumProgress(
  sessionDate: string,
  albumInput: AlbumInput,
  payload: {
    isPartial: boolean;
    totalTracksSnapshot?: number | null;
    tracks: TrackCompletionInput[];
  },
): Promise<GymSessionRecord> {
  const existingSessions = await loadGuestSessions();
  const existing = existingSessions.find((s) => s.sessionDate === sessionDate) ?? null;
  const nowIso = new Date().toISOString();
  const sessionId = existing?.id ?? stableNegativeId(`session:${sessionDate}`);
  const rgId = albumInput.musicbrainzReleaseGroupId;

  const customMap = await loadGuestCustomArtworkMap();
  const savedCustom = customMap[rgId];
  const existingLog = existing?.logs.find(
    (l) => l.album.musicbrainzReleaseGroupId === rgId,
  );
  const effectiveTrackCount =
    albumInput.trackCount ??
    existingLog?.album.trackCount ??
    (typeof payload.totalTracksSnapshot === 'number' && payload.totalTracksSnapshot > 0
      ? payload.totalTracksSnapshot
      : null);

  const album = existingLog
    ? {
        ...existingLog.album,
        musicbrainzReleaseId:
          existingLog.album.musicbrainzReleaseId ?? albumInput.musicbrainzReleaseId ?? null,
        trackCount: effectiveTrackCount,
        releaseDate: existingLog.album.releaseDate ?? albumInput.releaseDate ?? null,
        artworkUrl:
          savedCustom ??
          (isCustomArtworkDataUrl(existingLog.album.artworkUrl)
            ? existingLog.album.artworkUrl
            : existingLog.album.artworkUrl
              ? upgradeCoverArtUrl(existingLog.album.artworkUrl, '1200')
              : albumInput.artworkUrl
                ? upgradeCoverArtUrl(albumInput.artworkUrl, '1200')
                : null),
      }
    : buildGuestAlbum(
        {
          ...albumInput,
          trackCount: effectiveTrackCount,
          artworkUrl: savedCustom ?? albumInput.artworkUrl ?? null,
        },
        nowIso,
      );

  const tracks = buildGuestTrackCompletionRecords(
    payload.tracks,
    sessionDate,
    sessionId,
    album.id,
    rgId,
    nowIso,
  );

  const otherLogs = (existing?.logs ?? []).filter(
    (l) => l.album.musicbrainzReleaseGroupId !== rgId,
  );

  let nextLogs: ListeningLogRecord[];
  if (payload.isPartial && tracks.length === 0) {
    nextLogs = otherLogs.map((l, idx) => ({ ...l, sortOrder: idx }));
  } else {
    const updatedLog: ListeningLogRecord = {
      id: existingLog?.id ?? stableNegativeId(`log:${sessionDate}:${rgId}`),
      gymSessionId: sessionId,
      albumId: album.id,
      sortOrder: existingLog?.sortOrder ?? otherLogs.length,
      isPartial: payload.isPartial,
      totalTracksSnapshot:
        typeof payload.totalTracksSnapshot === 'number' && payload.totalTracksSnapshot > 0
          ? payload.totalTracksSnapshot
          : effectiveTrackCount,
      trackCompletions: tracks,
      createdAt: existingLog?.createdAt ?? nowIso,
      album,
    };
    nextLogs = existingLog
      ? (existing?.logs ?? []).map((l) =>
          l.album.musicbrainzReleaseGroupId === rgId ? updatedLog : l,
        )
      : [...otherLogs, updatedLog];
  }

  const record: GymSessionRecord = {
    id: sessionId,
    profileId: 0,
    sessionDate,
    createdAt: existing?.createdAt ?? nowIso,
    updatedAt: nowIso,
    logs: nextLogs,
  };

  await putGuestSessionRecord(record);
  return record;
}

export async function removeAlbumFromGuestSession(
  sessionDate: string,
  albumId: number,
  musicbrainzReleaseGroupId?: string,
): Promise<GymSessionRecord | null> {
  const existingSessions = await loadGuestSessions();
  const existing = existingSessions.find((s) => s.sessionDate === sessionDate);
  if (!existing) return null;

  const updated: GymSessionRecord = {
    ...existing,
    updatedAt: new Date().toISOString(),
    logs: existing.logs
      .filter((log) => {
        if (musicbrainzReleaseGroupId && log.album.musicbrainzReleaseGroupId === musicbrainzReleaseGroupId) {
          return false;
        }
        return log.albumId !== albumId;
      })
      .map((log, idx) => ({ ...log, sortOrder: idx })),
  };

  await putGuestSessionRecord(updated);
  return updated;
}

export async function deleteGuestSession(sessionDate: string): Promise<boolean> {
  if (!hasIndexedDB()) {
    const existing = readFallbackSessions();
    const next = existing.filter((s) => s.sessionDate !== sessionDate);
    writeFallbackSessions(next);
    return next.length !== existing.length;
  }
  try {
    const db = await openGuestDb();
    try {
      await new Promise<void>((resolve, reject) => {
        const tx = db.transaction(SESSIONS_STORE, 'readwrite');
        tx.objectStore(SESSIONS_STORE).delete(sessionDate);
        tx.oncomplete = () => resolve();
        tx.onerror = () => reject(tx.error);
        tx.onabort = () => reject(tx.error);
      });
      return true;
    } finally {
      db.close();
    }
  } catch (error) {
    console.error('IndexedDB delete failed:', error);
    const existing = readFallbackSessions();
    const next = existing.filter((s) => s.sessionDate !== sessionDate);
    writeFallbackSessions(next);
    return true;
  }
}

export async function deleteGuestSessionsByDates(sessionDates: string[]): Promise<void> {
  if (sessionDates.length === 0) return;
  if (!hasIndexedDB()) {
    const removeSet = new Set(sessionDates);
    const next = readFallbackSessions().filter((s) => !removeSet.has(s.sessionDate));
    writeFallbackSessions(next);
    return;
  }
  try {
    const db = await openGuestDb();
    try {
      await new Promise<void>((resolve, reject) => {
        const tx = db.transaction(SESSIONS_STORE, 'readwrite');
        const store = tx.objectStore(SESSIONS_STORE);
        for (const d of sessionDates) {
          store.delete(d);
        }
        tx.oncomplete = () => resolve();
        tx.onerror = () => reject(tx.error);
        tx.onabort = () => reject(tx.error);
      });
    } finally {
      db.close();
    }
  } catch (error) {
    console.error('Could not clear migrated guest dates:', error);
  }
}

export async function enrichGuestAlbumMetadata(
  rgId: string,
  details: {
    musicbrainzReleaseId?: string | null;
    trackCount?: number | null;
    releaseDate?: string | null;
    artworkUrl?: string | null;
  },
): Promise<void> {
  const customMap = await loadGuestCustomArtworkMap();
  const sessions = await loadGuestSessions();
  for (const session of sessions) {
    let changed = false;
    const logs = session.logs.map((log) => {
      if (log.album.musicbrainzReleaseGroupId !== rgId) return log;
      changed = true;
      const keepCustom = customMap[rgId] || (isCustomArtworkDataUrl(log.album.artworkUrl) ? log.album.artworkUrl : null);
      const nextArtworkUrl = keepCustom
        ? keepCustom
        : details.artworkUrl && !isCustomArtworkDataUrl(details.artworkUrl)
          ? upgradeCoverArtUrl(details.artworkUrl, '1200')
          : log.album.artworkUrl;
      return {
        ...log,
        album: {
          ...log.album,
          musicbrainzReleaseId: details.musicbrainzReleaseId ?? log.album.musicbrainzReleaseId,
          trackCount: details.trackCount ?? log.album.trackCount,
          releaseDate: details.releaseDate ?? log.album.releaseDate,
          artworkUrl: nextArtworkUrl,
        },
      };
    });
    if (changed) {
      await putGuestSessionRecord({ ...session, logs });
    }
  }
}

export async function setGuestAlbumArtwork(
  rgId: string,
  artworkDataUrl: string | null,
): Promise<string> {
  const nextArtwork =
    artworkDataUrl && isCustomArtworkDataUrl(artworkDataUrl)
      ? artworkDataUrl
      : isMusicBrainzUuid(rgId)
        ? buildCoverArtUrl('release-group', rgId, '1200')
        : '';
  const isCustom = artworkDataUrl !== null && isCustomArtworkDataUrl(artworkDataUrl);

  if (!hasIndexedDB()) {
    const map = readFallbackArtworkMap();
    if (isCustom) {
      map[rgId] = nextArtwork;
    } else {
      delete map[rgId];
    }
    writeFallbackArtworkMap(map);
  } else {
    try {
      const db = await openGuestDb();
      try {
        await new Promise<void>((resolve, reject) => {
          const tx = db.transaction(META_STORE, 'readwrite');
          const store = tx.objectStore(META_STORE);
          if (isCustom) {
            store.put({ key: `${CUSTOM_ARTWORK_PREFIX}${rgId}`, value: nextArtwork });
          } else {
            store.delete(`${CUSTOM_ARTWORK_PREFIX}${rgId}`);
          }
          tx.oncomplete = () => resolve();
          tx.onerror = () => reject(tx.error);
          tx.onabort = () => reject(tx.error);
        });
      } finally {
        db.close();
      }
    } catch (error) {
      console.error('IndexedDB custom artwork write failed, using fallback:', error);
      const map = readFallbackArtworkMap();
      if (isCustom) {
        map[rgId] = nextArtwork;
      } else {
        delete map[rgId];
      }
      writeFallbackArtworkMap(map);
    }
  }

  // Propagate immediately to all stored sessions containing this album
  const sessions = await loadGuestSessions();
  for (const session of sessions) {
    let changed = false;
    const logs = session.logs.map((log) => {
      if (log.album.musicbrainzReleaseGroupId !== rgId) return log;
      changed = true;
      return {
        ...log,
        album: {
          ...log.album,
          artworkUrl: nextArtwork,
        },
      };
    });
    if (changed) {
      await putGuestSessionRecord({ ...session, logs });
    }
  }

  return nextArtwork;
}

export async function loadGuestDisplayName(): Promise<string> {
  if (!hasIndexedDB()) {
    try {
      return localStorage.getItem(FALLBACK_NAME_KEY) || 'Guest';
    } catch {
      return 'Guest';
    }
  }
  try {
    const db = await openGuestDb();
    try {
      const value = await new Promise<string | undefined>((resolve, reject) => {
        const tx = db.transaction(META_STORE, 'readonly');
        const req = tx.objectStore(META_STORE).get('displayName');
        req.onsuccess = () => resolve((req.result as { value?: string } | undefined)?.value);
        req.onerror = () => reject(req.error);
      });
      return value?.trim() || 'Guest';
    } finally {
      db.close();
    }
  } catch {
    return 'Guest';
  }
}

export async function saveGuestDisplayName(displayName: string): Promise<string> {
  const cleaned = displayName.trim().slice(0, 80) || 'Guest';
  if (!hasIndexedDB()) {
    try {
      localStorage.setItem(FALLBACK_NAME_KEY, cleaned);
    } catch {
      // Ignore storage error
    }
    return cleaned;
  }
  try {
    const db = await openGuestDb();
    try {
      await new Promise<void>((resolve, reject) => {
        const tx = db.transaction(META_STORE, 'readwrite');
        tx.objectStore(META_STORE).put({ key: 'displayName', value: cleaned });
        tx.oncomplete = () => resolve();
        tx.onerror = () => reject(tx.error);
      });
    } finally {
      db.close();
    }
  } catch {
    try {
      localStorage.setItem(FALLBACK_NAME_KEY, cleaned);
    } catch {
      // Ignore storage error
    }
  }
  return cleaned;
}

export async function loadCachedTracklist(
  rgId: string,
): Promise<AlbumTracklistResponse | null> {
  if (!hasIndexedDB()) {
    try {
      const raw = localStorage.getItem(`${FALLBACK_TRACKLIST_PREFIX}${rgId}`);
      if (!raw) return null;
      const parsed = JSON.parse(raw) as AlbumTracklistResponse;
      return parsed && Array.isArray(parsed.tracks) ? parsed : null;
    } catch {
      return null;
    }
  }
  try {
    const db = await openGuestDb();
    try {
      const value = await new Promise<unknown>((resolve, reject) => {
        const tx = db.transaction(META_STORE, 'readonly');
        const req = tx.objectStore(META_STORE).get(`${TRACKLIST_CACHE_PREFIX}${rgId}`);
        req.onsuccess = () => resolve((req.result as { value?: unknown } | undefined)?.value);
        req.onerror = () => reject(req.error);
      });
      if (
        value &&
        typeof value === 'object' &&
        Array.isArray((value as AlbumTracklistResponse).tracks)
      ) {
        return value as AlbumTracklistResponse;
      }
      return null;
    } finally {
      db.close();
    }
  } catch {
    try {
      const raw = localStorage.getItem(`${FALLBACK_TRACKLIST_PREFIX}${rgId}`);
      if (!raw) return null;
      const parsed = JSON.parse(raw) as AlbumTracklistResponse;
      return parsed && Array.isArray(parsed.tracks) ? parsed : null;
    } catch {
      return null;
    }
  }
}

export async function saveCachedTracklist(
  rgId: string,
  data: AlbumTracklistResponse,
): Promise<void> {
  if (!data || !Array.isArray(data.tracks) || data.tracks.length === 0) return;
  if (!hasIndexedDB()) {
    try {
      localStorage.setItem(`${FALLBACK_TRACKLIST_PREFIX}${rgId}`, JSON.stringify(data));
    } catch {
      // Ignore storage quota errors
    }
    return;
  }
  try {
    const db = await openGuestDb();
    try {
      await new Promise<void>((resolve, reject) => {
        const tx = db.transaction(META_STORE, 'readwrite');
        tx.objectStore(META_STORE).put({
          key: `${TRACKLIST_CACHE_PREFIX}${rgId}`,
          value: data,
        });
        tx.oncomplete = () => resolve();
        tx.onerror = () => reject(tx.error);
      });
    } finally {
      db.close();
    }
  } catch {
    try {
      localStorage.setItem(`${FALLBACK_TRACKLIST_PREFIX}${rgId}`, JSON.stringify(data));
    } catch {
      // Ignore storage quota errors
    }
  }
}
