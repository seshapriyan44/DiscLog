import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Disc3 } from 'lucide-react';
import { AlbumArtwork, type ArtworkLoadInfo } from './AlbumArtwork.tsx';
import { getArtworkCandidates } from '../lib/artwork.ts';

export interface VinylAlbumProps {
  title: string;
  artistName: string;
  artworkUrl?: string | null;
  releaseGroupId?: string | null;
  releaseId?: string | null;
  releaseDate?: string | null;
  size?: 'xs' | 'sm' | 'md' | 'lg' | 'xl';
  /** 'card' rests with ~13% vinyl peek and slides out on hover or toggle; 'detail' emerges smoothly and spins slowly while visible. */
  variant?: 'card' | 'detail';
  /** Controlled reveal state (used by explicit toggle button on touch/hybrid/keyboard). */
  revealed?: boolean;
  /** Allow pausing rotation on the detail view when needed. */
  spinning?: boolean;
  /** Show the subtle clear polyethylene outer sleeve layer over the artwork. */
  polySleeve?: boolean;
  /** Eagerly load hero album artwork above the fold. */
  priority?: boolean;
  /** Reports natural dimensions of the loaded sleeve image. */
  onArtworkInfo?: (info: ArtworkLoadInfo | null) => void;
  className?: string;
  sleeveClassName?: string;
}

export const VinylAlbum: React.FC<VinylAlbumProps> = ({
  title,
  artistName,
  artworkUrl,
  releaseGroupId,
  releaseId,
  releaseDate,
  size = 'md',
  variant = 'card',
  revealed = false,
  spinning = true,
  polySleeve = true,
  priority = false,
  onArtworkInfo,
  className = '',
  sleeveClassName = '',
}) => {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const [labelIdx, setLabelIdx] = useState(0);
  const [isVisible, setIsVisible] = useState(true);
  const [detailEntered, setDetailEntered] = useState(false);
  const [tabActive, setTabActive] = useState(
    () => typeof document === 'undefined' || document.visibilityState === 'visible',
  );

  // Small center label stays lightweight with 500px archive thumbnails, while always honoring custom artwork
  const labelCandidates = useMemo(
    () =>
      getArtworkCandidates({
        artworkUrl,
        releaseGroupId,
        releaseId,
        preferSize: '500',
      }),
    [artworkUrl, releaseGroupId, releaseId],
  );
  const labelCandidatesKey = useMemo(() => labelCandidates.join('|'), [labelCandidates]);
  const labelUrl = labelCandidates[labelIdx] ?? null;

  useEffect(() => {
    setLabelIdx(0);
  }, [labelCandidatesKey]);

  // Monitor visibility only when vinyl is actively spinning (detail view or revealed card)
  const needsVisibilityTracking = variant === 'detail' || revealed;

  useEffect(() => {
    if (!needsVisibilityTracking) {
      setIsVisible(true);
      return;
    }

    const handleVisibility = () => {
      setTabActive(document.visibilityState === 'visible');
    };
    handleVisibility();
    document.addEventListener('visibilitychange', handleVisibility);

    const node = containerRef.current;
    let observer: IntersectionObserver | null = null;
    if (node && typeof IntersectionObserver !== 'undefined') {
      observer = new IntersectionObserver(
        (entries) => {
          const entry = entries[0];
          if (entry) setIsVisible(entry.isIntersecting);
        },
        { threshold: 0.05 },
      );
      observer.observe(node);
    }

    return () => {
      document.removeEventListener('visibilitychange', handleVisibility);
      observer?.disconnect();
    };
  }, [needsVisibilityTracking]);

  useEffect(() => {
    if (variant !== 'detail') return;
    setDetailEntered(false);
    const id = window.requestAnimationFrame(() => {
      setDetailEntered(true);
    });
    return () => window.cancelAnimationFrame(id);
  }, [variant, releaseGroupId, title]);

  const shouldSpin =
    spinning && isVisible && tabActive && (variant === 'detail' || revealed);

  const rootClasses = [
    'vinyl-album',
    variant === 'detail' ? 'vinyl-album--detail' : 'vinyl-album--interactive',
    variant === 'detail' && detailEntered ? 'vinyl-album--entered' : '',
    variant === 'card' && revealed ? 'vinyl-album--revealed' : '',
    shouldSpin ? 'vinyl-album--spinning' : '',
    className,
  ]
    .filter(Boolean)
    .join(' ');

  return (
    <div ref={containerRef} className={rootClasses}>
      {/* Realistic CSS-generated vinyl disc always partially exposed behind the sleeve */}
      <div className="vinyl-disc-slot" aria-hidden="true">
        <div className="vinyl-disc">
          <div className="vinyl-spin-layer">
            <div className="vinyl-label">
              {labelUrl ? (
                <img
                  key={labelUrl}
                  src={labelUrl}
                  alt=""
                  loading="lazy"
                  decoding="async"
                  referrerPolicy="no-referrer"
                  onError={() => setLabelIdx((prev) => prev + 1)}
                  className="vinyl-label-img"
                />
              ) : (
                <span className="font-mono text-[7px] font-bold tracking-[0.08em] text-[#C9F23D]/80">
                  LP
                </span>
              )}
              <span className="vinyl-label-pip" />
              <span className="vinyl-spindle" />
            </div>
          </div>
        </div>
      </div>

      {/* Square album jacket with optional clear polyethylene protective outer sleeve */}
      <div className={`vinyl-sleeve ${sleeveClassName}`}>
        <AlbumArtwork
          title={title}
          artistName={artistName}
          artworkUrl={artworkUrl}
          releaseGroupId={releaseGroupId}
          releaseId={releaseId}
          releaseDate={releaseDate}
          size={size}
          priority={priority}
          onArtworkInfo={onArtworkInfo}
          className="h-full w-full"
        />
        {polySleeve && <div className="vinyl-poly-sleeve" aria-hidden="true" />}
      </div>
    </div>
  );
};

interface VinylToggleButtonProps {
  albumTitle: string;
  revealed: boolean;
  onToggle: () => void;
  className?: string;
}

/**
 * Accessible 44×44px explicit vinyl peek/spin control for touch devices,
 * hybrid tablets, and keyboard users. Never nested inside the album link button.
 */
export const VinylToggleButton: React.FC<VinylToggleButtonProps> = ({
  albumTitle,
  revealed,
  onToggle,
  className = '',
}) => {
  return (
    <button
      type="button"
      onClick={onToggle}
      aria-pressed={revealed}
      aria-label={
        revealed
          ? `Slide vinyl back into sleeve for ${albumTitle}`
          : `Pull vinyl out of sleeve for ${albumTitle}`
      }
      title={revealed ? 'Return vinyl to sleeve' : 'Preview vinyl disc'}
      className={`vinyl-toggle-btn inline-flex h-[44px] w-[44px] shrink-0 items-center justify-center ${className}`}
    >
      <span
        className={`flex h-7 w-7 items-center justify-center rounded-full border backdrop-blur-[1px] transition-colors ${
          revealed
            ? 'border-[#C9F23D] bg-[#C9F23D] text-[#0B0B0A]'
            : 'border-[#F0EDE6]/25 bg-[#0B0B0A]/80 text-[#F0EDE6] hover:border-[#C9F23D] hover:text-[#C9F23D]'
        }`}
      >
        <Disc3
          className={`h-3.5 w-3.5 ${revealed ? 'vinyl-loader-spin' : ''}`}
          strokeWidth={2}
        />
      </span>
    </button>
  );
};

interface VinylLoaderProps {
  size?: 'xs' | 'sm' | 'md' | 'lg';
  label?: string;
  className?: string;
}

const LOADER_SIZE_CLASSES: Record<NonNullable<VinylLoaderProps['size']>, string> = {
  xs: 'h-4 w-4',
  sm: 'h-5 w-5',
  md: 'h-7 w-7',
  lg: 'h-10 w-10',
};

/** Lightweight CSS-only spinning vinyl loading indicator. */
export const VinylLoader: React.FC<VinylLoaderProps> = ({
  size = 'sm',
  label = 'Loading',
  className = '',
}) => {
  return (
    <span
      role="status"
      aria-label={label}
      className={`inline-flex shrink-0 items-center justify-center ${LOADER_SIZE_CLASSES[size]} ${className}`}
    >
      <svg
        viewBox="0 0 36 36"
        className="vinyl-loader-spin h-full w-full"
        fill="none"
        aria-hidden="true"
      >
        <circle
          cx="18"
          cy="18"
          r="16"
          fill="#121210"
          stroke="rgba(240,237,230,0.22)"
          strokeWidth="1.25"
        />
        <circle cx="18" cy="18" r="12.2" stroke="rgba(240,237,230,0.12)" strokeWidth="0.9" />
        <path
          d="M18 4.2A13.8 13.8 0 0 1 31.8 18"
          stroke="#C9F23D"
          strokeWidth="1.75"
          strokeLinecap="round"
        />
        <circle cx="18" cy="18" r="5.5" fill="#C9F23D" fillOpacity="0.9" />
        <circle cx="18" cy="18" r="1.9" fill="#0B0B0A" />
      </svg>
    </span>
  );
};
