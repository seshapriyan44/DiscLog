/**
 * Subtle, non-blocking haptic feedback helper for supported mobile browsers & Android WebView.
 * Silently no-ops on desktop, iOS Safari, or when reduced motion is preferred.
 */
export function triggerHaptic(intensity: 'light' | 'medium' = 'light'): void {
  if (typeof window === 'undefined' || typeof navigator === 'undefined') return;
  if (typeof navigator.vibrate !== 'function') return;
  try {
    if (window.matchMedia?.('(prefers-reduced-motion: reduce)').matches) return;
    navigator.vibrate(intensity === 'medium' ? 16 : 8);
  } catch {
    // Non-fatal on restricted WebViews
  }
}
