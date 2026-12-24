import { useEffect, useState } from 'react';

// Tracks whether the Statistics page has already played its one-time count-up in this session.
let hasStatsAnimatedOnce = false;

export function markStatsCountedOnce(): void {
  hasStatsAnimatedOnce = true;
}

export function shouldAnimateStatsNow(): boolean {
  if (hasStatsAnimatedOnce) return false;
  if (typeof window === 'undefined') return false;
  return !window.matchMedia('(prefers-reduced-motion: reduce)').matches;
}

/**
 * Restrained ease-out counter that runs only when `enabled` is true.
 */
export function useCountUp(target: number, enabled: boolean, durationMs = 680): number {
  const [value, setValue] = useState<number>(() => (enabled ? 0 : target));

  useEffect(() => {
    if (!enabled || target <= 0) {
      setValue(target);
      return;
    }

    let rafId = 0;
    const start = performance.now();

    const tick = (now: number) => {
      const progress = Math.min(1, (now - start) / durationMs);
      // Cubic ease-out for calm settling
      const eased = 1 - Math.pow(1 - progress, 3);
      setValue(Math.round(target * eased));
      if (progress < 1) {
        rafId = window.requestAnimationFrame(tick);
      } else {
        setValue(target);
      }
    };

    rafId = window.requestAnimationFrame(tick);
    return () => window.cancelAnimationFrame(rafId);
  }, [target, enabled, durationMs]);

  return value;
}
