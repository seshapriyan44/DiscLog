import React, { useMemo } from 'react';
import { getArtworkCandidates } from '../../lib/artwork.ts';
import { parseDateParts } from '../../lib/date.ts';

interface VinylProgressRingProps {
  /** Completion percentage from 0 to 100. */
  percent: number;
  /** Diameter in px. Defaults to 44. */
  size?: number;
  /** Stroke width in px. Defaults to 3. */
  strokeWidth?: number;
  /** Label rendered inside the ring (e.g. "8/22" or "64%"). */
  label?: React.ReactNode;
  /** Optional small sub-label below label for larger dials. */
  sublabel?: React.ReactNode;
  /** Sub-label only used for aria-label context. */
  ariaLabel?: string;
  /** Highlight completed state with full ivory/brass finish. */
  tone?: 'brass' | 'ivory';
  className?: string;
}

/**
 * Circular SVG vinyl-groove progress ring.
 * Subtle concentric deadwax rings evoke an LP record while showing real track/ratio progress.
 */
export const VinylProgressRing: React.FC<VinylProgressRingProps> = ({
  percent,
  size = 44,
  strokeWidth = 3,
  label,
  sublabel,
  ariaLabel,
  tone = 'brass',
  className = '',
}) => {
  const clamped = Math.max(0, Math.min(100, Number.isFinite(percent) ? percent : 0));
  const center = size / 2;
  const radius = center - strokeWidth - 2;
  const grooveOuter = center - 1.25;
  const grooveInner = radius * 0.72;
  const circumference = 2 * Math.PI * radius;
  const dashOffset = circumference - (clamped / 100) * circumference;
  const strokeColor = tone === 'ivory' ? '#F5F5F2' : '#B7F000';

  return (
    <div
      className={`relative inline-flex shrink-0 items-center justify-center ${className}`}
      style={{ width: size, height: size }}
      role={ariaLabel ? 'img' : undefined}
      aria-label={ariaLabel}
    >
      <svg
        viewBox={`0 0 ${size} ${size}`}
        className="h-full w-full -rotate-90"
        fill="none"
        aria-hidden="true"
      >
        <circle
          cx={center}
          cy={center}
          r={grooveOuter}
          fill="#0E0E0E"
          stroke="rgba(245, 245, 242, 0.09)"
          strokeWidth="0.75"
        />
        {size >= 40 && (
          <>
            <circle
              cx={center}
              cy={center}
              r={radius * 0.84}
              stroke="rgba(245, 245, 242, 0.045)"
              strokeWidth="0.75"
            />
            <circle
              cx={center}
              cy={center}
              r={grooveInner}
              stroke="rgba(245, 245, 242, 0.06)"
              strokeWidth="0.75"
            />
          </>
        )}
        <circle
          cx={center}
          cy={center}
          r={radius}
          stroke="rgba(245, 245, 242, 0.13)"
          strokeWidth={strokeWidth}
        />
        {clamped > 0 && (
          <circle
            cx={center}
            cy={center}
            r={radius}
            stroke={strokeColor}
            strokeWidth={strokeWidth}
            strokeLinecap="round"
            strokeDasharray={circumference}
            strokeDashoffset={dashOffset}
            className="transition-[stroke-dashoffset] duration-500 ease-out"
          />
        )}
      </svg>
      {(label !== undefined || sublabel !== undefined) && (
        <span className="pointer-events-none absolute inset-0 flex flex-col items-center justify-center text-center leading-none">
          {label !== undefined && (
            <span
              className={`font-mono font-bold text-[#F5F5F2] tabular-nums ${
                size >= 96 ? 'text-xl' : size >= 64 ? 'text-sm' : 'text-[9px]'
              }`}
            >
              {label}
            </span>
          )}
          {sublabel !== undefined && (
            <span className="mt-1 font-mono text-[9px] uppercase tracking-[0.1em] text-[#A1A1AA]">
              {sublabel}
            </span>
          )}
        </span>
      )}
    </div>
  );
};

interface AmbientSleeveBackdropProps {
  artworkUrl?: string | null;
  releaseGroupId?: string | null;
  releaseId?: string | null;
  className?: string;
}

/**
 * Low-opacity ambient color wash sampled directly from real album artwork.
 * Never fabricates images; silently disappears if no artwork is available.
 */
export const AmbientSleeveBackdrop: React.FC<AmbientSleeveBackdropProps> = ({
  artworkUrl,
  releaseGroupId,
  releaseId,
  className = '',
}) => {
  const candidates = useMemo(
    () =>
      getArtworkCandidates({
        artworkUrl,
        releaseGroupId,
        releaseId,
        preferSize: '500',
      }),
    [artworkUrl, releaseGroupId, releaseId],
  );
  const src = candidates[0] ?? null;

  if (!src) return null;

  return (
    <div
      className={`ambient-halo-in pointer-events-none absolute inset-0 overflow-hidden ${className}`}
      aria-hidden="true"
    >
      <img
        src={src}
        alt=""
        loading="lazy"
        decoding="async"
        referrerPolicy="no-referrer"
        className="h-full w-full scale-125 object-cover opacity-[0.16] blur-[58px] saturate-[1.15]"
      />
      <div
        className="atmo-glow-layer absolute inset-0 opacity-90"
      />
      <div
        className="absolute inset-0"
        style={{
          background:
            'radial-gradient(circle at 28% 45%, rgba(9,9,9,0.16) 0%, rgba(9,9,9,0.72) 56%, rgba(9,9,9,0.96) 100%)',
        }}
      />
    </div>
  );
};

interface VinylPlatterStatsProps {
  musicPct: number;
  repeatPct: number;
  completionRatioPct: number;
  size?: number;
  centerLabel: React.ReactNode;
  centerSublabel?: string;
  ariaLabel?: string;
  className?: string;
}

/**
 * Concentric LP record groove dial representing three real listening ratios:
 * outer arc = % visits with music, middle arc = album repeat rate, inner arc = completed vs total active.
 */
export const VinylPlatterStats: React.FC<VinylPlatterStatsProps> = ({
  musicPct,
  repeatPct,
  completionRatioPct,
  size = 188,
  centerLabel,
  centerSublabel = 'Music',
  ariaLabel,
  className = '',
}) => {
  const c = size / 2;
  const rings = [
    { r: c - 12, pct: musicPct, stroke: '#B7F000', width: 6 },
    { r: c - 26, pct: repeatPct, stroke: '#F5F5F2', width: 4.5 },
    { r: c - 38, pct: completionRatioPct, stroke: 'var(--atmo-accent, #A1A1AA)', width: 3.5 },
  ];

  return (
    <div
      className={`relative inline-flex aspect-square max-w-full shrink-0 items-center justify-center ${className}`}
      style={{ width: size, height: size }}
      role={ariaLabel ? 'img' : undefined}
      aria-label={ariaLabel}
    >
      <svg viewBox={`0 0 ${size} ${size}`} className="h-full w-full -rotate-90" fill="none">
        <circle
          cx={c}
          cy={c}
          r={c - 2}
          fill="#090909"
          stroke="rgba(245, 245, 242, 0.12)"
          strokeWidth="1"
        />
        {[c - 6, c - 19, c - 32, c - 46, c - 56].map(
          (r) =>
            r > 22 && (
              <circle
                key={r}
                cx={c}
                cy={c}
                r={r}
                stroke="rgba(245, 245, 242, 0.05)"
                strokeWidth="0.75"
              />
            ),
        )}
        {rings.map((ring) => {
          const clamped = Math.max(0, Math.min(100, Number.isFinite(ring.pct) ? ring.pct : 0));
          const circ = 2 * Math.PI * ring.r;
          const offset = circ - (clamped / 100) * circ;
          return (
            <React.Fragment key={ring.r}>
              <circle
                cx={c}
                cy={c}
                r={ring.r}
                stroke="rgba(245, 245, 242, 0.09)"
                strokeWidth={ring.width}
              />
              {clamped > 0 && (
                <circle
                  cx={c}
                  cy={c}
                  r={ring.r}
                  stroke={ring.stroke}
                  strokeWidth={ring.width}
                  strokeLinecap="round"
                  strokeDasharray={circ}
                  strokeDashoffset={offset}
                  className="transition-[stroke-dashoffset] duration-700 ease-out"
                />
              )}
            </React.Fragment>
          );
        })}
        <circle
          cx={c}
          cy={c}
          r={size * 0.23}
          fill="#141414"
          stroke="var(--atmo-vinyl-ring, rgba(183, 240, 0, 0.42))"
          strokeWidth="1"
        />
      </svg>
      <div className="pointer-events-none absolute inset-0 flex flex-col items-center justify-center text-center">
        <span className="type-display text-2xl font-medium leading-none text-[#F5F5F2] tabular-nums">
          {centerLabel}
        </span>
        <span className="mt-1 font-mono text-[9px] uppercase tracking-[0.12em] text-[#A1A1AA]">
          {centerSublabel}
        </span>
      </div>
    </div>
  );
};

interface EditorialSectionHeaderProps {
  title: string;
  /** Optional small index label above heading. */
  kicker?: string;
  /** Optional right-hand metadata text or action button. */
  aside?: React.ReactNode;
  className?: string;
}

export const EditorialSectionHeader: React.FC<EditorialSectionHeaderProps> = ({
  title,
  kicker,
  aside,
  className = '',
}) => (
  <div
    className={`flex flex-wrap items-end justify-between gap-4 border-b border-[#F5F5F2]/[0.12] pb-3.5 ${className}`}
  >
    <div>
      {kicker && (
        <p className="mb-1 font-mono text-[10px] uppercase tracking-[0.14em] text-[#71717A]">
          {kicker}
        </p>
      )}
      <h2 className="type-display text-[26px] font-medium leading-tight text-[#F5F5F2] sm:text-[30px]">
        {title}
      </h2>
    </div>
    {aside && <div className="shrink-0">{aside}</div>}
  </div>
);

interface SessionDateStampProps {
  dateStr: string;
  /** Visual variant: 'accent' for music visits, 'muted' for None visits. */
  tone?: 'accent' | 'muted' | 'neutral';
  className?: string;
}

const MONTH_ABBR = [
  'Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun',
  'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec',
];
const WEEKDAY_ABBR = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];

/**
 * Printed listening-journal date stamp block.
 */
export const SessionDateStamp: React.FC<SessionDateStampProps> = ({
  dateStr,
  tone = 'accent',
  className = '',
}) => {
  const { year, month, day } = parseDateParts(dateStr);
  const dt = new Date(year, month - 1, day);
  const monthLabel = MONTH_ABBR[month - 1] ?? '';
  const weekdayLabel = WEEKDAY_ABBR[dt.getDay()] ?? '';

  return (
    <div
      className={`flex w-[54px] shrink-0 flex-col items-center justify-center rounded-[2px] border py-1.5 text-center leading-none tabular-nums ${
        tone === 'accent'
          ? 'border-[#B7F000]/40 bg-[#B7F000]/[0.08]'
          : tone === 'muted'
            ? 'border-[#F5F5F2]/[0.1] bg-[#141414]'
            : 'border-[#F5F5F2]/[0.14] bg-[#141414]'
      } ${className}`}
      aria-hidden="true"
    >
      <span
        className={`font-mono text-[9px] uppercase tracking-[0.12em] ${
          tone === 'accent' ? 'text-[#B7F000]' : 'text-[#71717A]'
        }`}
      >
        {monthLabel}
      </span>
      <span className="mt-1 type-display text-[20px] font-medium leading-none text-[#F5F5F2]">
        {String(day).padStart(2, '0')}
      </span>
      <span className="mt-1 font-mono text-[8px] uppercase tracking-[0.08em] text-[#71717A]">
        {weekdayLabel}
      </span>
    </div>
  );
};

interface EmptySleeveStateProps {
  title: string;
  description: string;
  action?: React.ReactNode;
  compact?: boolean;
  className?: string;
}

/**
 * Quiet editorial empty state featuring a restrained SVG vinyl groove emblem.
 */
export const EmptySleeveState: React.FC<EmptySleeveStateProps> = ({
  title,
  description,
  action,
  compact = false,
  className = '',
}) => (
  <div
    className={`flex flex-col items-center justify-center rounded-[2px] border border-dashed border-[#F5F5F2]/[0.15] bg-[#141414]/55 px-6 text-center ${
      compact ? 'py-10' : 'py-16 sm:py-20'
    } ${className}`}
  >
    <svg
      viewBox="0 0 96 96"
      className={compact ? 'mb-4 h-14 w-14' : 'mb-5 h-20 w-20'}
      fill="none"
      aria-hidden="true"
    >
      <circle cx="48" cy="48" r="44" stroke="rgba(245, 245, 242,0.16)" strokeWidth="1" />
      <circle cx="48" cy="48" r="35" stroke="rgba(245, 245, 242,0.1)" strokeWidth="0.75" />
      <circle cx="48" cy="48" r="26" stroke="rgba(245, 245, 242,0.08)" strokeWidth="0.75" />
      <circle cx="48" cy="48" r="15" stroke="#B7F000" strokeOpacity="0.65" strokeWidth="1" />
      <circle cx="48" cy="48" r="3" fill="#B7F000" fillOpacity="0.88" />
    </svg>
    <p className={`type-display font-medium text-[#F5F5F2] ${compact ? 'text-lg' : 'text-2xl'}`}>
      {title}
    </p>
    <p className="mx-auto mt-2 max-w-sm text-sm leading-relaxed text-[#A1A1AA]">{description}</p>
    {action && <div className="mt-6">{action}</div>}
  </div>
);

interface CatalogMetaProps {
  items: Array<React.ReactNode>;
  className?: string;
}

/**
 * Unboxed metadata string joined by quiet typographic middots.
 */
export const CatalogMeta: React.FC<CatalogMetaProps> = ({ items, className = '' }) => {
  const valid = items.filter(
    (item) => item !== null && item !== undefined && item !== false && item !== '',
  );
  if (valid.length === 0) return null;
  return (
    <span className={`inline-flex flex-wrap items-center gap-x-2 gap-y-0.5 ${className}`}>
      {valid.map((item, idx) => (
        <React.Fragment key={idx}>
          {idx > 0 && (
            <span aria-hidden="true" className="text-[#71717A]">
              ·
            </span>
          )}
          <span>{item}</span>
        </React.Fragment>
      ))}
    </span>
  );
};

export const GrooveDivider: React.FC<{ className?: string }> = ({ className = '' }) => (
  <div className={`flex items-center gap-3 ${className}`} aria-hidden="true">
    <span className="h-px flex-1 bg-[#F5F5F2]/[0.1]" />
    <span className="h-1.5 w-1.5 rounded-full border border-[#B7F000]/60" />
    <span className="h-px flex-1 bg-[#F5F5F2]/[0.1]" />
  </div>
);
