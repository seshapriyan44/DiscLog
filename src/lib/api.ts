import type {
  AlbumInput,
  AlbumRecord,
  AlbumSearchResponse,
  AlbumTracklistResponse,
  GymSessionRecord,
  PendingMutation,
  ProfileRecord,
  TrackCompletionInput,
} from '../types.ts';
import { authFetch } from './firebase.ts';
import { resolveApiUrl } from './apiBase.ts';

export class ApiError extends Error {
  readonly status: number;
  readonly code?: string;
  readonly retryAfterSeconds?: number;

  constructor(
    message: string,
    options: { status: number; code?: string; retryAfterSeconds?: number; cause?: unknown },
  ) {
    super(message, { cause: options.cause });
    this.name = 'ApiError';
    this.status = options.status;
    this.code = options.code;
    this.retryAfterSeconds = options.retryAfterSeconds;
  }
}

async function parseJsonOrThrow<T>(response: Response, fallbackMessage: string): Promise<T> {
  let payload: unknown = null;
  try {
    payload = await response.json();
  } catch {
    payload = null;
  }
  if (!response.ok) {
    const obj = payload && typeof payload === 'object' ? (payload as Record<string, unknown>) : null;
    const msg = obj && typeof obj['error'] === 'string' ? obj['error'] : fallbackMessage;
    const code = obj && typeof obj['code'] === 'string' ? obj['code'] : undefined;
    const retryAfterSeconds =
      obj && typeof obj['retryAfterSeconds'] === 'number' ? obj['retryAfterSeconds'] : undefined;
    throw new ApiError(msg, { status: response.status, code, retryAfterSeconds });
  }
  return payload as T;
}

export async function fetchProfile(): Promise<ProfileRecord> {
  const res = await authFetch('/api/me');
  const data = await parseJsonOrThrow<{ profile: ProfileRecord }>(res, 'Could not load profile.');
  return data.profile;
}

export async function updateDisplayName(displayName: string): Promise<ProfileRecord> {
  const res = await authFetch('/api/me', {
    method: 'PATCH',
    body: JSON.stringify({ displayName }),
  });
  const data = await parseJsonOrThrow<{ profile: ProfileRecord }>(res, 'Could not update profile.');
  return data.profile;
}

export async function fetchSessions(): Promise<GymSessionRecord[]> {
  const res = await authFetch('/api/sessions');
  const data = await parseJsonOrThrow<{ sessions: GymSessionRecord[] }>(
    res,
    'Could not load gym sessions.',
  );
  return data.sessions;
}

export async function saveSession(
  sessionDate: string,
  mode: 'music' | 'none',
  albums: AlbumInput[],
): Promise<GymSessionRecord> {
  const res = await authFetch(`/api/sessions/${encodeURIComponent(sessionDate)}`, {
    method: 'PUT',
    body: JSON.stringify({ mode, albums }),
  });
  const data = await parseJsonOrThrow<{ session: GymSessionRecord }>(
    res,
    'Could not save gym session.',
  );
  return data.session;
}

export async function addAlbumToSessionApi(
  sessionDate: string,
  album: AlbumInput,
): Promise<GymSessionRecord> {
  const res = await authFetch(`/api/sessions/${encodeURIComponent(sessionDate)}/albums`, {
    method: 'POST',
    body: JSON.stringify(album),
  });
  const data = await parseJsonOrThrow<{ session: GymSessionRecord }>(
    res,
    'Could not add album to session.',
  );
  return data.session;
}

export async function savePartialProgressApi(
  sessionDate: string,
  album: AlbumInput,
  payload: {
    isPartial: boolean;
    totalTracksSnapshot?: number | null;
    tracks: TrackCompletionInput[];
  },
): Promise<GymSessionRecord> {
  const res = await authFetch(
    `/api/sessions/${encodeURIComponent(sessionDate)}/albums/progress`,
    {
      method: 'PUT',
      body: JSON.stringify({
        album,
        isPartial: payload.isPartial,
        totalTracksSnapshot: payload.totalTracksSnapshot ?? null,
        tracks: payload.tracks,
      }),
    },
  );
  const data = await parseJsonOrThrow<{ session: GymSessionRecord }>(
    res,
    'Could not save listening progress.',
  );
  return data.session;
}

export async function removeAlbumFromSessionApi(
  sessionDate: string,
  albumId: number,
): Promise<GymSessionRecord | null> {
  const res = await authFetch(
    `/api/sessions/${encodeURIComponent(sessionDate)}/albums/${albumId}`,
    { method: 'DELETE' },
  );
  const data = await parseJsonOrThrow<{ session: GymSessionRecord | null }>(
    res,
    'Could not remove album.',
  );
  return data.session;
}

export async function deleteSessionApi(sessionDate: string): Promise<boolean> {
  const res = await authFetch(`/api/sessions/${encodeURIComponent(sessionDate)}`, {
    method: 'DELETE',
  });
  const data = await parseJsonOrThrow<{ deleted: boolean }>(res, 'Could not delete gym session.');
  return data.deleted;
}

// Public read-only multi-provider album search proxy - works for both guests and signed-in users
export async function searchAlbumsApi(
  query: string,
  signal?: AbortSignal,
): Promise<AlbumSearchResponse> {
  const url = resolveApiUrl(`/api/search/albums?q=${encodeURIComponent(query)}`);
  const res = await fetch(url, { signal });
  return await parseJsonOrThrow<AlbumSearchResponse>(
    res,
    'Album search failed. Please try again.',
  );
}

export async function fetchReleaseGroupDetailsApi(rgid: string): Promise<{
  musicbrainzReleaseGroupId: string;
  musicbrainzReleaseId: string | null;
  trackCount: number | null;
  releaseDate: string | null;
  artworkUrl: string;
}> {
  const res = await fetch(resolveApiUrl(`/api/musicbrainz/release-group/${encodeURIComponent(rgid)}`));
  const data = await parseJsonOrThrow<{
    details: {
      musicbrainzReleaseGroupId: string;
      musicbrainzReleaseId: string | null;
      trackCount: number | null;
      releaseDate: string | null;
      artworkUrl: string;
    };
  }>(res, 'Could not load album metadata.');
  return data.details;
}

export async function saveAlbumArtworkApi(
  rgid: string,
  artworkDataUrl: string,
): Promise<AlbumRecord> {
  const res = await authFetch(`/api/albums/by-rg/${encodeURIComponent(rgid)}/artwork`, {
    method: 'PUT',
    body: JSON.stringify({ artworkDataUrl }),
  });
  const data = await parseJsonOrThrow<{ album: AlbumRecord }>(
    res,
    'Could not save custom album artwork.',
  );
  return data.album;
}

export async function resetAlbumArtworkApi(rgid: string): Promise<AlbumRecord> {
  const res = await authFetch(`/api/albums/by-rg/${encodeURIComponent(rgid)}/artwork`, {
    method: 'DELETE',
  });
  const data = await parseJsonOrThrow<{ album: AlbumRecord }>(
    res,
    'Could not reset album artwork.',
  );
  return data.album;
}

export async function fetchAlbumTracklistApi(
  rgId: string,
  releaseId?: string | null,
  signal?: AbortSignal,
): Promise<AlbumTracklistResponse> {
  const qs = releaseId ? `?releaseId=${encodeURIComponent(releaseId)}` : '';
  const url = resolveApiUrl(`/api/albums/by-rg/${encodeURIComponent(rgId)}/tracks${qs}`);
  const res = await fetch(url, { signal });
  return await parseJsonOrThrow<AlbumTracklistResponse>(
    res,
    'Could not load album tracklist.',
  );
}

export async function replayMutation(mutation: PendingMutation): Promise<void> {
  if (mutation.type === 'upsert_session') {
    const mode = mutation.payload?.mode ?? 'none';
    const albums = mutation.payload?.albums ?? [];
    await saveSession(mutation.sessionDate, mode, albums);
    return;
  }
  if (mutation.type === 'delete_session') {
    await deleteSessionApi(mutation.sessionDate);
    return;
  }
  if (mutation.type === 'add_album' && mutation.payload?.album) {
    await addAlbumToSessionApi(mutation.sessionDate, mutation.payload.album);
    return;
  }
  if (mutation.type === 'save_partial_progress' && mutation.payload?.album) {
    await savePartialProgressApi(mutation.sessionDate, mutation.payload.album, {
      isPartial: mutation.payload.isPartial ?? true,
      totalTracksSnapshot: mutation.payload.totalTracksSnapshot ?? null,
      tracks: mutation.payload.tracks ?? [],
    });
    return;
  }
  if (mutation.type === 'remove_album' && mutation.payload?.albumId !== undefined) {
    if (mutation.payload.albumId < 0) return;
    await removeAlbumFromSessionApi(mutation.sessionDate, mutation.payload.albumId);
    return;
  }
  if (mutation.type === 'set_artwork' && mutation.payload?.musicbrainzReleaseGroupId) {
    const rgid = mutation.payload.musicbrainzReleaseGroupId;
    if (mutation.payload.artworkDataUrl) {
      await saveAlbumArtworkApi(rgid, mutation.payload.artworkDataUrl);
    } else {
      await resetAlbumArtworkApi(rgid);
    }
  }
}
