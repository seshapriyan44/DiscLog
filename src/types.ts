export type AlbumProgressStatus = 'not_started' | 'in_progress' | 'completed';

export interface AlbumTrack {
  trackKey: string; // Stable disc/track key e.g. "d1:t1", "d2:t3"
  providerTrackId: string | null;
  discNumber: number; // 1-indexed
  trackNumber: number; // 1-indexed within disc
  title: string;
  durationMs: number | null;
}

export interface TrackCompletionInput {
  trackKey: string;
  providerTrackId?: string | null;
  discNumber: number;
  trackNumber: number;
  trackTitle: string;
  durationMs?: number | null;
}

export interface TrackCompletionRecord extends TrackCompletionInput {
  id: number;
  profileId: number;
  gymSessionId: number;
  albumId: number;
  createdAt: string;
}

export interface AlbumInput {
  musicbrainzReleaseGroupId: string;
  musicbrainzReleaseId?: string | null;
  title: string;
  artistName: string;
  releaseDate?: string | null;
  artworkUrl?: string | null;
  trackCount?: number | null;
  primaryType?: string | null;
  isPartial?: boolean;
  totalTracksSnapshot?: number | null;
  trackCompletions?: TrackCompletionInput[];
}

export interface AlbumRecord {
  id: number;
  musicbrainzReleaseGroupId: string;
  musicbrainzReleaseId: string | null;
  title: string;
  artistName: string;
  releaseDate: string | null;
  artworkUrl: string | null;
  trackCount: number | null;
  primaryType: string | null;
  createdAt: string;
}

export interface ListeningLogRecord {
  id: number;
  gymSessionId: number;
  albumId: number;
  sortOrder: number;
  createdAt: string;
  album: AlbumRecord;
  isPartial?: boolean;
  totalTracksSnapshot?: number | null;
  trackCompletions?: TrackCompletionRecord[];
}

export interface GymSessionRecord {
  id: number;
  profileId: number;
  sessionDate: string; // YYYY-MM-DD strictly local date
  createdAt: string;
  updatedAt: string;
  logs: ListeningLogRecord[];
  pendingSync?: boolean;
}

export interface AlbumSessionHistoryEntry {
  sessionDate: string;
  isPartial: boolean;
  tracks: TrackCompletionRecord[];
  trackCount: number;
  trackRangeLabel: string;
  completedRunOnDate?: boolean;
}

export interface AlbumProgressSummary {
  status: AlbumProgressStatus;
  completedCount: number;
  totalTracks: number | null;
  remainingCount: number | null;
  percentComplete: number | null;
  completedTrackKeys: string[];
  trackSessionDateMap: Record<string, string>;
  nextTrack: {
    trackKey: string;
    discNumber: number;
    trackNumber: number;
    title?: string;
  } | null;
  completedListenCount: number;
  partialSessionCount: number;
  totalDistinctTracksLogged: number;
  inProgressSessionDates: string[];
  sessions: AlbumSessionHistoryEntry[];
}

export interface DiaryAlbumSummary {
  album: AlbumRecord;
  /** Completed album listen count (full-album logs + completed multi-day runs). */
  logCount: number;
  lastLoggedDate: string;
  firstLoggedDate: string;
  dates: string[];
  progress?: AlbumProgressSummary;
}

export type MetadataProviderName = 'spotify' | 'itunes' | 'musicbrainz';

export interface MusicBrainzSearchResult {
  musicbrainzReleaseGroupId: string;
  musicbrainzReleaseId: string | null;
  title: string;
  artistName: string;
  releaseDate: string | null;
  artworkUrl: string;
  artworkThumbUrl?: string | null;
  trackCount: number | null;
  primaryType: string | null;
  score: number;
  provider?: MetadataProviderName;
  providerId?: string;
  externalUrl?: string | null;
  matchedBySong?: string;
  matchedBySongArtist?: string;
}

export interface AlbumSearchResponse {
  results: MusicBrainzSearchResult[];
  cached: boolean;
  stale?: boolean;
  provider?: MetadataProviderName;
  fallbackUsed?: boolean;
  attemptedProviders?: MetadataProviderName[];
  responseMs?: number;
}

export interface AlbumTracklistResponse {
  musicbrainzReleaseGroupId: string;
  tracks: AlbumTrack[];
  totalTracks: number | null;
  source?: MetadataProviderName | 'unknown';
  provider?: MetadataProviderName;
  cached?: boolean;
  unavailable?: boolean;
  message?: string;
}

export interface ProfileRecord {
  id: number;
  uid: string;
  email: string;
  displayName: string;
  createdAt: string;
}

export interface PendingMutation {
  id: string;
  type:
    | 'upsert_session'
    | 'delete_session'
    | 'add_album'
    | 'remove_album'
    | 'set_artwork'
    | 'save_partial_progress';
  sessionDate: string;
  createdAt: string;
  payload?: {
    mode?: 'music' | 'none';
    albums?: AlbumInput[];
    album?: AlbumInput;
    albumId?: number;
    musicbrainzReleaseGroupId?: string;
    artworkDataUrl?: string | null;
    isPartial?: boolean;
    totalTracksSnapshot?: number | null;
    tracks?: TrackCompletionInput[];
  };
}

export type AppView = 'home' | 'diary' | 'log' | 'calendar' | 'stats' | 'album';
