import type { MetadataProviderName, MusicBrainzSearchResult } from '../../types.ts';

export type ProviderFailureKind =
  | 'unconfigured'
  | 'auth_failed'
  | 'rate_limited'
  | 'timeout'
  | 'network_error'
  | 'upstream_busy'
  | 'upstream_error'
  | 'invalid_query';

export interface ProviderSearchSuccess {
  ok: true;
  provider: MetadataProviderName;
  results: MusicBrainzSearchResult[];
  cached: boolean;
  latencyMs: number;
}

export interface ProviderSearchFailure {
  ok: false;
  provider: MetadataProviderName;
  kind: ProviderFailureKind;
  message: string;
  httpStatus?: number;
  retryAfterSeconds?: number;
  latencyMs: number;
}

export type ProviderSearchOutcome = ProviderSearchSuccess | ProviderSearchFailure;

export interface MetadataProvider {
  readonly name: MetadataProviderName;
  isConfigured(): boolean;
  searchAlbums(query: string, signal?: AbortSignal): Promise<ProviderSearchOutcome>;
}

export interface OrchestratedSearchResponse {
  results: MusicBrainzSearchResult[];
  cached: boolean;
  stale?: boolean;
  provider: MetadataProviderName;
  storefront?: string;
  fallbackUsed: boolean;
  attemptedProviders: MetadataProviderName[];
  responseMs: number;
}
