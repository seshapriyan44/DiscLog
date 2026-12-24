import React from 'react';
import {
  BarChart3,
  CalendarDays,
  Cloud,
  Disc3,
  HardDrive,
  Home,
  Plus,
  RefreshCw,
  Settings,
  WifiOff,
} from 'lucide-react';
import type { AppView, ProfileRecord } from '../types.ts';
import { PWAInstallButton } from './PWAInstallButton.tsx';

interface AppShellProps {
  activeView: AppView;
  onNavigate: (view: AppView) => void;
  isGuest: boolean;
  profile: ProfileRecord | null;
  guestDisplayName: string;
  userEmail: string;
  isOnline: boolean;
  pendingCount: number;
  isSyncing: boolean;
  onSyncNow: () => void;
  onOpenSettings: () => void;
  children: React.ReactNode;
}

const DESKTOP_NAV: Array<{
  id: Exclude<AppView, 'album' | 'log'>;
  label: string;
}> = [
  { id: 'home', label: 'Home' },
  { id: 'diary', label: 'Album Diary' },
  { id: 'calendar', label: 'Calendar' },
  { id: 'stats', label: 'Statistics' },
];

const MOBILE_NAV: Array<{
  id: Exclude<AppView, 'album'>;
  label: string;
  icon: React.FC<{ className?: string; strokeWidth?: number }>;
}> = [
  { id: 'home', label: 'Home', icon: Home },
  { id: 'diary', label: 'Diary', icon: Disc3 },
  { id: 'log', label: 'Log', icon: Plus },
  { id: 'calendar', label: 'Calendar', icon: CalendarDays },
  { id: 'stats', label: 'Stats', icon: BarChart3 },
];

export const AppShell: React.FC<AppShellProps> = ({
  activeView,
  onNavigate,
  isGuest,
  profile,
  guestDisplayName,
  userEmail,
  isOnline,
  pendingCount,
  isSyncing,
  onSyncNow,
  onOpenSettings,
  children,
}) => {
  const effectiveNav = activeView === 'album' ? 'diary' : activeView;
  const displayName = isGuest
    ? guestDisplayName || 'Guest'
    : profile?.displayName || userEmail.split('@')[0] || 'Account';

  return (
    <div className="flex min-h-dvh flex-col bg-[#0B0B0A] text-[#F0EDE6]">
      {/* Desktop Editorial Masthead Bar — 3-Zone Top Bar Contract */}
      <header className="sticky top-0 z-30 hidden border-b border-[#F0EDE6]/[0.12] bg-[#0B0B0A]/95 lg:block">
        <div className="mx-auto flex h-[64px] max-w-[1380px] items-center justify-between gap-8 px-8 xl:px-12">
          {/* Zone 1: Brand Wordmark */}
          <button
            type="button"
            onClick={() => onNavigate('home')}
            className="group flex items-center gap-2.5 text-left whitespace-nowrap shrink-0"
          >
            <Disc3
              className="h-5 w-5 text-[#C9F23D] transition-transform duration-500 ease-out group-hover:rotate-90"
              strokeWidth={2}
            />
            <span className="type-display text-[21px] font-extrabold text-[#F0EDE6]">
              DiscLog
            </span>
          </button>

          {/* Zone 2: Condensed Grotesk Text Navigation */}
          <nav className="flex items-center gap-8" aria-label="Main navigation">
            {DESKTOP_NAV.map((item) => {
              const active = effectiveNav === item.id;
              return (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => onNavigate(item.id)}
                  aria-current={active ? 'page' : undefined}
                  className={`type-condensed relative flex h-[64px] items-center text-[15px] font-semibold transition-colors whitespace-nowrap shrink-0 ${
                    active ? 'text-[#F0EDE6]' : 'text-[#9B9991] hover:text-[#F0EDE6]'
                  }`}
                >
                  <span>{item.label}</span>
                  <span
                    aria-hidden="true"
                    className={`absolute bottom-0 left-0 right-0 h-[2px] bg-[#C9F23D] transition-transform duration-200 origin-left ${
                      active ? 'scale-x-100' : 'scale-x-0'
                    }`}
                  />
                </button>
              );
            })}
          </nav>

          {/* Zone 3: Primary Action + Quick Settings Access */}
          <div className="flex items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={() => onNavigate('log')}
              className="type-condensed inline-flex h-[40px] items-center gap-2 bg-[#C9F23D] px-5 text-[14px] font-bold text-[#0B0B0A] transition-all duration-150 hover:bg-[#D8FA5E] active:translate-y-[1px] whitespace-nowrap shrink-0"
            >
              <Plus className="h-4 w-4" strokeWidth={2.5} />
              <span>Log Visit</span>
            </button>
            <button
              type="button"
              onClick={onOpenSettings}
              className="inline-flex h-[40px] w-[40px] items-center justify-center border border-[#F0EDE6]/[0.14] text-[#9B9991] transition-colors hover:border-[#F0EDE6]/40 hover:text-[#F0EDE6] shrink-0"
              aria-label="Settings and Account"
              title={isGuest ? 'Settings (Local guest mode)' : 'Settings & Account'}
            >
              <Settings className="h-4 w-4" strokeWidth={1.75} />
            </button>
          </div>
        </div>
      </header>

      {/* Mobile & Tablet Compact Top Bar */}
      <header className="sticky top-0 z-30 border-b border-[#F0EDE6]/[0.12] bg-[#0B0B0A]/96 pt-safe lg:hidden">
        <div className="flex h-[52px] items-center justify-between gap-4 px-4">
        <button
          type="button"
          onClick={() => onNavigate('home')}
          className="flex items-center gap-2 whitespace-nowrap shrink-0"
        >
          <Disc3 className="h-[18px] w-[18px] text-[#C9F23D]" strokeWidth={2} />
          <span className="type-display text-[18px] font-extrabold text-[#F0EDE6]">
            DiscLog
          </span>
        </button>

        <div className="flex items-center gap-1.5 shrink-0">
          {!isOnline && (
            <button
              type="button"
              onClick={onSyncNow}
              disabled
              className="inline-flex h-9 items-center gap-1 border border-[#F0EDE6]/[0.16] px-2 font-mono text-[10px] text-amber-300 tabular-nums whitespace-nowrap shrink-0"
              aria-label="Offline mode"
            >
              <WifiOff className="h-3.5 w-3.5" />
              <span>{pendingCount > 0 ? pendingCount : 'Offline'}</span>
            </button>
          )}
          {!isGuest && isOnline && pendingCount > 0 && (
            <button
              type="button"
              onClick={onSyncNow}
              disabled={isSyncing}
              className="inline-flex h-9 items-center gap-1 border border-[#F0EDE6]/[0.16] px-2 font-mono text-[10px] text-[#F0EDE6] tabular-nums whitespace-nowrap shrink-0"
              aria-label="Sync pending changes"
            >
              <RefreshCw
                className={`h-3.5 w-3.5 text-[#C9F23D] ${isSyncing ? 'animate-spin' : ''}`}
              />
              <span>{pendingCount}</span>
            </button>
          )}
          <PWAInstallButton compact />
          <button
            type="button"
            onClick={onOpenSettings}
            className="inline-flex h-9 w-9 items-center justify-center border border-[#F0EDE6]/[0.14] text-[#9B9991] transition-colors hover:border-[#F0EDE6]/35 hover:text-[#F0EDE6]"
            aria-label="Settings and Account"
            title={isGuest ? 'Settings (Local guest mode)' : 'Settings & Account'}
          >
            <Settings className="h-4 w-4" strokeWidth={1.75} />
          </button>
        </div>
        </div>
      </header>

      {/* Main Editorial Canvas */}
      <main className="flex-1">
        <div
          key={activeView}
          className="archive-enter mx-auto w-full max-w-[1380px] px-4 pb-8 pt-6 sm:px-6 md:px-8 lg:px-8 lg:pb-16 lg:pt-10 xl:px-12"
        >
          {children}
        </div>

        {/* Quiet Mobile & Tablet Colophon Footer (clears fixed bottom rail + safe area) */}
        <footer className="border-t border-[#F0EDE6]/[0.1] bg-[#0B0B0A] px-4 pb-[calc(74px+env(safe-area-inset-bottom,0px))] pt-4 sm:px-6 md:px-8 lg:hidden">
          <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1 text-[11px] text-[#6C6B64]">
            <span>
              <span className="font-display font-semibold text-[#9B9991]">DiscLog</span>
              <span aria-hidden="true" className="mx-2">
                ·
              </span>
              <span>Personal gym listening archive</span>
            </span>
            <span className="text-[#6C6B64]">Made by Seshapriyan</span>
          </div>
        </footer>
      </main>

      {/* Desktop Quiet Archival Colophon Footer (carries Account, Sync & Install cleanly off the masthead) */}
      <footer className="hidden border-t border-[#F0EDE6]/[0.1] bg-[#0B0B0A] lg:block">
        <div className="mx-auto flex max-w-[1380px] items-center justify-between gap-6 px-8 py-5 xl:px-12">
          <div className="flex items-center gap-3 text-xs text-[#9B9991]">
            <span className="font-display font-semibold text-[#F0EDE6]">DiscLog</span>
            <span aria-hidden="true" className="text-[#6C6B64]">
              ·
            </span>
            <span>Personal gym listening archive</span>
            <span aria-hidden="true" className="text-[#6C6B64]">
              ·
            </span>
            <span className="text-[#6C6B64]">Made by Seshapriyan</span>
          </div>

          <div className="flex items-center gap-4">
            {!isGuest && (!isOnline || pendingCount > 0) && (
              <button
                type="button"
                onClick={onSyncNow}
                disabled={!isOnline || isSyncing}
                className="inline-flex h-9 items-center gap-2 border border-[#F0EDE6]/[0.16] px-3 font-mono text-[11px] text-[#F0EDE6] transition-colors hover:border-[#C9F23D] disabled:opacity-60 tabular-nums whitespace-nowrap"
              >
                {!isOnline ? (
                  <WifiOff className="h-3.5 w-3.5 text-amber-300" />
                ) : (
                  <RefreshCw
                    className={`h-3.5 w-3.5 text-[#C9F23D] ${isSyncing ? 'animate-spin' : ''}`}
                  />
                )}
                <span>
                  {!isOnline
                    ? pendingCount > 0
                      ? `Offline · ${pendingCount} queued`
                      : 'Offline'
                    : isSyncing
                      ? 'Syncing…'
                      : `Sync ${pendingCount}`}
                </span>
              </button>
            )}

            {isGuest && !isOnline && (
              <span className="inline-flex items-center gap-1.5 font-mono text-[11px] text-amber-300">
                <WifiOff className="h-3.5 w-3.5" />
                <span>Offline · local only</span>
              </span>
            )}

            <PWAInstallButton compact />

            <button
              type="button"
              onClick={onOpenSettings}
              className="group inline-flex h-9 items-center gap-2.5 border border-[#F0EDE6]/[0.14] px-3.5 text-xs text-[#F0EDE6] transition-colors hover:border-[#F0EDE6]/40 hover:bg-[#121210] whitespace-nowrap"
            >
              {isGuest ? (
                <HardDrive className="h-3.5 w-3.5 text-[#9B9991]" />
              ) : (
                <Cloud className="h-3.5 w-3.5 text-[#C9F23D]" />
              )}
              <span className="font-medium">{displayName}</span>
              <span aria-hidden="true" className="text-[#6C6B64]">
                ·
              </span>
              <span className="text-[#9B9991] transition-colors group-hover:text-[#F0EDE6]">
                {isGuest ? 'Settings & Sync' : 'Account'}
              </span>
              <Settings className="h-3.5 w-3.5 text-[#6C6B64] transition-colors group-hover:text-[#F0EDE6]" />
            </button>
          </div>
        </div>
      </footer>

      {/* Mobile & Tablet Fixed Bottom Tab Rail (58px + safe area) */}
      <nav
        aria-label="Mobile navigation"
        className="fixed bottom-0 left-0 right-0 z-30 border-t border-[#F0EDE6]/[0.14] bg-[#0B0B0A]/97 pb-safe lg:hidden"
      >
        <div className="mx-auto grid h-[58px] max-w-lg grid-cols-5 items-stretch">
          {MOBILE_NAV.map((item) => {
            const Icon = item.icon;
            const active = effectiveNav === item.id;
            const isLogBtn = item.id === 'log';
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => onNavigate(item.id)}
                aria-current={active ? 'page' : undefined}
                className="relative flex min-h-[44px] flex-col items-center justify-center gap-0.5 transition-colors"
              >
                {!isLogBtn && active && (
                  <span
                    aria-hidden="true"
                    className="absolute top-0 left-3 right-3 h-[2px] bg-[#C9F23D]"
                  />
                )}
                {isLogBtn ? (
                  <span
                    className={`flex h-10 w-12 items-center justify-center transition-transform active:scale-95 ${
                      active
                        ? 'bg-[#D8FA5E] text-[#0B0B0A]'
                        : 'bg-[#C9F23D] text-[#0B0B0A]'
                    }`}
                  >
                    <Icon className="h-5 w-5" strokeWidth={2.5} />
                  </span>
                ) : (
                  <>
                    <Icon
                      className={`h-[19px] w-[19px] ${
                        active ? 'text-[#C9F23D]' : 'text-[#6C6B64]'
                      }`}
                      strokeWidth={active ? 2.2 : 1.7}
                    />
                    <span
                      className={`type-condensed text-[10px] font-semibold ${
                        active ? 'text-[#F0EDE6]' : 'text-[#6C6B64]'
                      }`}
                    >
                      {item.label}
                    </span>
                  </>
                )}
              </button>
            );
          })}
        </div>
      </nav>
    </div>
  );
};
