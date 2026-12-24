import React, { useEffect, useMemo, useState } from 'react';
import { Disc3 } from 'lucide-react';
import { getReleaseYear } from '../lib/date.ts';
import { getArtworkCandidates } from '../lib/artwork.ts';

export interface ArtworkLoadInfo {
  width: number;
  height: number;
  src: string;
}

interface AlbumArtworkProps {
  title: string;
  artistName: string;
  artworkUrl?: string | null;
  releaseGroupId?: string | null;
  releaseId?: string | null;
  releaseDate?: string | null;
  size?: 'xs' | 'sm' | 'md' | 'lg' | 'xl';
  priority?: boolean;
  onArtworkInfo?: (info: ArtworkLoadInfo | null) => void;
  className?: string;
}

const FALLBACK_SURFACES = [
  'bg-[#181714] text-[#D8D3C8]',
  'bg-[#151614] text-[#D4D6CC]',
  'bg-[#191614] text-[#DCD3C9]',
  'bg-[#161719] text-[#D1D3D6]',
  'bg-[#181517] text-[#DBD0D6]',
  'bg-[#171814] text-[#D6D8C8]',
];

function hashString(input: string): number {
  let hash = 0;
  for (let i = 0; i < input.length; i++) {
    hash = (hash << 5) - hash + input.charCodeAt(i);
    hash |= 0;
  }
  return Math.abs(hash);
}

export const AlbumArtwork: React.FC<AlbumArtworkProps> = ({
  title,
  artistName,
  artworkUrl,
  releaseGroupId,
  releaseId,
  releaseDate,
  size = 'md',
  priority = false,
  onArtworkInfo,
  className = '',
}) => {
  const preferSize = size === 'xs' || size === 'sm' ? '500' : '1200';
  const candidates = useMemo(
    () =>
      getArtworkCandidates({
        artworkUrl,
        releaseGroupId,
        releaseId,
        preferSize,
      }),
    [artworkUrl, releaseGroupId, releaseId, preferSize],
  );
  const candidatesKey = useMemo(() => candidates.join('|'), [candidates]);

  const [candidateIndex, setCandidateIndex] = useState(0);
  const [loadedUrl, setLoadedUrl] = useState<string | null>(null);

  useEffect(() => {
    setCandidateIndex(0);
    setLoadedUrl(null);
  }, [candidatesKey]);

  const activeUrl = candidates[candidateIndex] ?? null;
  const isLoaded = activeUrl !== null && loadedUrl === activeUrl;

  useEffect(() => {
    if (!activeUrl && onArtworkInfo) {
      onArtworkInfo(null);
    }
  }, [activeUrl, onArtworkInfo]);

  const fallbackClass =
    FALLBACK_SURFACES[hashString(`${title}:${artistName}`) % FALLBACK_SURFACES.length];
  const year = getReleaseYear(releaseDate);
  const initials = useMemo(() => {
    const words = title
      .replace(/[^\p{L}\p{N}\s]/gu, '')
      .trim()
      .split(/\s+/)
      .filter(Boolean);
    if (words.length === 0) return 'DL';
    if (words.length === 1) return words[0].slice(0, 2).toUpperCase();
    return `${words[0][0]}${words[1][0]}`.toUpperCase();
  }, [title]);

  const handleError = () => {
    setCandidateIndex((prev) => prev + 1);
  };

  const handleLoad = (e: React.SyntheticEvent<HTMLImageElement>) => {
    if (!activeUrl) return;
    setLoadedUrl(activeUrl);
    if (onArtworkInfo) {
      const img = e.currentTarget;
      onArtworkInfo({
        width: img.naturalWidth,
        height: img.naturalHeight,
        src: activeUrl,
      });
    }
  };

  return (
    <div
      className={`relative aspect-square w-full overflow-hidden border border-[#F0EDE6]/[0.11] ${fallbackClass} select-none ${
        !isLoaded && activeUrl ? 'sleeve-loading' : ''
      } ${className}`}
    >
      {/* Typographic physical record sleeve fallback */}
      <div
        className={`absolute inset-0 flex flex-col items-center justify-center p-2 transition-opacity duration-200 ${
          isLoaded ? 'opacity-0' : 'opacity-100'
        }`}
        aria-hidden={isLoaded}
      >
        {size === 'xs' || size === 'sm' ? (
          activeUrl && !isLoaded ? (
            <span
              className="h-4 w-4 rounded-full border border-[#F0EDE6]/20 border-t-[#C9F23D] vinyl-loader-spin"
              aria-hidden="true"
            />
          ) : (
            <Disc3 className="h-4 w-4 opacity-45" strokeWidth={1.5} />
          )
        ) : (
          <div className="flex h-full w-full flex-col justify-between p-2.5 text-left">
            <div className="flex items-center justify-between border-b border-current/15 pb-1.5">
              <span className="font-mono text-[9px] tracking-[0.08em] opacity-55 tabular-nums">
                {year || 'LP'}
              </span>
              {activeUrl && !isLoaded ? (
                <span
                  className="inline-block h-3.5 w-3.5 rounded-full border border-current/25 border-t-[#C9F23D] vinyl-loader-spin"
                  aria-hidden="true"
                />
              ) : (
                <Disc3 className="h-3 w-3 opacity-35" strokeWidth={1.5} />
              )}
            </div>
            <span className="type-display text-2xl font-extrabold leading-none opacity-75 sm:text-3xl">
              {initials}
            </span>
            <span className="w-full truncate border-t border-current/15 pt-1.5 text-[10px] font-medium opacity-55">
              {artistName}
            </span>
          </div>
        )}
      </div>

      {activeUrl && (
        <img
          key={activeUrl}
          src={activeUrl}
          alt={`${title} by ${artistName}`}
          loading={priority ? 'eager' : 'lazy'}
          decoding="async"
          referrerPolicy="no-referrer"
          onLoad={handleLoad}
          onError={handleError}
          className={`absolute inset-0 h-full w-full object-cover transition-opacity duration-300 ${
            isLoaded ? 'opacity-100' : 'opacity-0'
          }`}
        />
      )}
    </div>
  );
};
