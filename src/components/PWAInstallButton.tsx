import React, { useState } from 'react';
import { createPortal } from 'react-dom';
import { Download, Share, X } from 'lucide-react';
import { usePWAInstall } from '../hooks/usePWAInstall.ts';

interface PWAInstallButtonProps {
  compact?: boolean;
}

export const PWAInstallButton: React.FC<PWAInstallButtonProps> = ({ compact = false }) => {
  const { isInstallable, isInstalled, isIOS, install } = usePWAInstall();
  const [showIOSGuide, setShowIOSGuide] = useState(false);

  if (isInstalled) return null;

  if (isInstallable) {
    return (
      <button
        type="button"
        onClick={() => void install()}
        className={
          compact
            ? 'inline-flex h-9 shrink-0 items-center justify-center gap-1.5 rounded-[2px] border border-[#F5F5F2]/[0.14] px-2.5 text-xs font-medium text-[#F5F5F2] whitespace-nowrap transition-colors hover:border-[#B7F000]'
            : 'inline-flex min-h-[40px] w-full shrink-0 items-center gap-2.5 rounded-[2px] border border-[#F5F5F2]/[0.14] px-3 py-2 text-xs font-medium text-[#F5F5F2] whitespace-nowrap transition-colors hover:border-[#B7F000]'
        }
        title="Install DiscLog"
      >
        <Download className="h-3.5 w-3.5 text-[#B7F000]" />
        {!compact && <span>Install App</span>}
      </button>
    );
  }

  if (isIOS) {
    return (
      <>
        <button
          type="button"
          onClick={() => setShowIOSGuide(true)}
          className={
            compact
              ? 'inline-flex h-9 shrink-0 items-center justify-center gap-1.5 rounded-[2px] border border-[#F5F5F2]/[0.14] px-2.5 text-xs font-medium text-[#F5F5F2] whitespace-nowrap transition-colors hover:border-[#B7F000]'
              : 'inline-flex min-h-[40px] w-full shrink-0 items-center gap-2.5 rounded-[2px] border border-[#F5F5F2]/[0.14] px-3 py-2 text-xs font-medium text-[#F5F5F2] whitespace-nowrap transition-colors hover:border-[#B7F000]'
          }
          title="Install on iPhone or iPad"
        >
          <Download className="h-3.5 w-3.5 text-[#B7F000]" />
          {!compact && <span>Add to Home</span>}
        </button>

        {showIOSGuide &&
          typeof document !== 'undefined' &&
          createPortal(
            <div
              className="settings-backdrop-in fixed inset-0 z-[120] flex items-end justify-center bg-black/80 p-4 pb-[max(1rem,env(safe-area-inset-bottom))] sm:items-center"
              role="dialog"
              aria-modal="true"
              aria-labelledby="ios-install-title"
            >
              <div className="settings-panel-in w-full max-w-sm rounded-[2px] border border-[#F5F5F2]/[0.16] bg-[#141414] p-6">
                <div className="flex items-start justify-between gap-4 border-b border-[#F5F5F2]/[0.10] pb-4">
                  <h3
                    id="ios-install-title"
                    className="type-display text-lg font-medium text-[#F5F5F2]"
                  >
                    Install on iPhone or iPad
                  </h3>
                  <button
                    type="button"
                    onClick={() => setShowIOSGuide(false)}
                    className="inline-flex h-8 w-8 items-center justify-center rounded-[2px] border border-[#F5F5F2]/[0.14] text-[#A1A1AA] transition-colors hover:border-[#F5F5F2]/35 hover:text-[#F5F5F2]"
                    aria-label="Close"
                  >
                    <X className="h-4 w-4" />
                  </button>
                </div>
                <ol className="mt-4 space-y-3 text-sm leading-relaxed text-[#A1A1AA]">
                  <li className="flex items-start gap-3">
                    <span className="font-mono text-xs text-[#B7F000] tabular-nums">01</span>
                    <span>
                      Tap the{' '}
                      <span className="inline-flex items-center gap-1 font-semibold text-[#F5F5F2]">
                        Share <Share className="inline h-3.5 w-3.5" />
                      </span>{' '}
                      button in Safari.
                    </span>
                  </li>
                  <li className="flex items-start gap-3">
                    <span className="font-mono text-xs text-[#B7F000] tabular-nums">02</span>
                    <span>
                      Choose <span className="font-semibold text-[#F5F5F2]">Add to Home Screen</span>.
                    </span>
                  </li>
                  <li className="flex items-start gap-3">
                    <span className="font-mono text-xs text-[#B7F000] tabular-nums">03</span>
                    <span>Tap Add to launch DiscLog in full-screen standalone mode.</span>
                  </li>
                </ol>
                <button
                  type="button"
                  onClick={() => setShowIOSGuide(false)}
                  className="type-ui mt-6 min-h-[44px] w-full rounded-[2px] bg-[#B7F000] px-4 py-2.5 text-sm font-semibold text-[#090909] transition-colors hover:bg-[#C8F533]"
                >
                  Got it
                </button>
              </div>
            </div>,
            document.body,
          )}
      </>
    );
  }

  return null;
};
