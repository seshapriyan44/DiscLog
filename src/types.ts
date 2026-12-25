export interface AlbumInput {
  musicbrainzReleaseGroupId: string;
  musicbrainzReleaseId?: string | null;
  title: string;
  artistName: string;
  releaseDate?: string | null;
  artworkUrl?: string | null;
  trackCount?: number | null;
  primaryType?: string | null;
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

export interface DiaryAlbumSummary {
  album: AlbumRecord;
  logCount: number;
  lastLoggedDate: string;
  firstLoggedDate: string;
  dates: string[];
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

export interface ProfileRecord {
  id: number;
  uid: string;
  email: string;
  displayName: string;
  createdAt: string;
}

export interface PendingMutation {
  id: string;
  type: 'upsert_session' | 'delete_session' | 'add_album' | 'remove_album' | 'set_artwork';
  sessionDate: string;
  createdAt: string;
  payload?: {
    mode?: 'music' | 'none';
    albums?: AlbumInput[];
    album?: AlbumInput;
    albumId?: number;
    musicbrainzReleaseGroupId?: string;
    artworkDataUrl?: string | null;
  };
}

export type AppView = 'home' | 'diary' | 'log' | 'calendar' | 'stats' | 'album';
