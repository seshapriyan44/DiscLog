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
import { isNativePlatform, openExternalUrl } from '../lib/native.ts';
import { PWAInstallButton } from './PWAInstallButton.tsx';

const CREATOR_GITHUB_URL = 'https://github.com/seshapriyan44';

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
  index: string;
  label: string;
  icon: React.FC<{ className?: string; strokeWidth?: number }>;
}> = [
  { id: 'home', index: '01', label: 'Home', icon: Home },
  { id: 'diary', index: '02', label: 'Collection', icon: Disc3 },
  { id: 'calendar', index: '03', label: 'Journal', icon: CalendarDays },
  { id: 'stats', index: '04', label: 'Statistics', icon: BarChart3 },
];

const MOBILE_NAV: Array<{
  id: Exclude<AppView, 'album'>;
  label: string;
  icon: React.FC<{ className?: string; strokeWidth?: number }>;
}> = [
  { id: 'home', label: 'Home', icon: Home },
  { id: 'diary', label: 'Crate', icon: Disc3 },
  { id: 'log', label: 'Log', icon: Plus },
  { id: 'calendar', label: 'Journal', icon: CalendarDays },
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
    <div className="flex min-h-dvh bg-[#090909] text-[#F5F5F2]">
      {/* Desktop Listening-Room Archive Rail (Fixed Left Sidebar) */}
      <aside className="laptop-sidebar sticky top-0 z-30 hidden h-dvh w-[204px] shrink-0 flex-col justify-between border-r border-[#F5F5F2]/[0.10] bg-[#0C0C0C] px-4 py-6 lg:flex xl:w-[228px] xl:px-5 xl:py-7 2xl:w-[238px]">
        <div className="laptop-sidebar-stack space-y-6 xl:space-y-8">
          {/* Brand Wordmark */}
          <button
            type="button"
            onClick={() => onNavigate('home')}
            aria-label="DiscLog home"
            className="group flex w-full items-center gap-2.5 text-left transition-opacity hover:opacity-90"
          >
            <svg
              width="34"
              height="34"
              viewBox="0 0 512 512"
              aria-hidden="true"
              className="h-[34px] w-[34px] shrink-0"
            >
              <circle cx="256" cy="256" r="248" fill="#121210" />
              <circle cx="256" cy="256" r="245.5" fill="none" stroke="#2D2C28" strokeWidth="5" />
              <circle cx="256" cy="256" r="209" fill="none" stroke="#262521" strokeWidth="12.4" />
              <circle cx="256" cy="256" r="164.5" fill="none" stroke="#36352F" strokeWidth="6.2" />
              <circle cx="256" cy="256" r="114.5" fill="none" stroke="#C9F23D" strokeWidth="17.8" />
              <circle cx="256" cy="256" r="43.6" fill="#C9F23D" />
              <circle cx="256" cy="256" r="13.7" fill="#0B0B0A" />
            </svg>
            <span className="font-sans text-[22px] font-bold leading-none tracking-[-0.03em] text-[#F5F5F2]">
              DiscLog
            </span>
          </button>

          {/* Primary Action */}
          <button
            type="button"
            onClick={() => onNavigate('log')}
            className={`type-ui press-tactile flex h-[46px] w-full items-center justify-center gap-2 rounded-[2px] px-4 text-[13px] font-semibold transition-colors ${
              activeView === 'log'
                ? 'bg-[#C8F533] text-[#090909]'
                : 'bg-[#B7F000] text-[#090909] hover:bg-[#C8F533]'
            }`}
          >
            <Plus className="h-4 w-4" strokeWidth={2.5} />
            <span>Log Visit</span>
          </button>

          {/* Indexed Vertical Navigation */}
          <nav className="space-y-1" aria-label="Main navigation">
            <p className="mb-3 px-2 font-mono text-[10px] uppercase tracking-[0.14em] text-[#71717A]">
              Gym Ledger
            </p>
            {DESKTOP_NAV.map((item) => {
              const Icon = item.icon;
              const active = effectiveNav === item.id;
              return (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => onNavigate(item.id)}
                  aria-current={active ? 'page' : undefined}
                  className={`laptop-sidebar-nav-btn group relative flex min-h-[42px] w-full items-center justify-between gap-2.5 rounded-[2px] px-2.5 text-left transition-colors xl:min-h-[44px] xl:gap-3 ${
                    active
                      ? 'bg-[#141414] text-[#F5F5F2]'
                      : 'text-[#A1A1AA] hover:bg-[#141414]/60 hover:text-[#F5F5F2]'
                  }`}
                >
                  <span className="flex items-center gap-3">
                    <span
                      className={`font-mono text-[10px] tabular-nums transition-colors ${
                        active ? 'text-[#B7F000]' : 'text-[#71717A] group-hover:text-[#A1A1AA]'
                      }`}
                    >
                      {item.index}
                    </span>
                    <Icon
                      className={`h-4 w-4 transition-colors ${
                        active ? 'text-[#B7F000]' : 'text-[#71717A] group-hover:text-[#F5F5F2]'
                      }`}
                      strokeWidth={active ? 2 : 1.6}
                    />
                    <span className="type-ui text-[14px] font-medium whitespace-nowrap">
                      {item.label}
                    </span>
                  </span>
                  {active && (
                    <span
                      aria-hidden="true"
                      className="h-1.5 w-1.5 rounded-full bg-[#B7F000]"
                    />
                  )}
                </button>
              );
            })}
          </nav>
        </div>

        {/* Bottom Utility Zone */}
        <div className="laptop-sidebar-footer space-y-2.5 border-t border-[#F5F5F2]/[0.09] pt-4 xl:space-y-3 xl:pt-5">
          {!isGuest && (!isOnline || pendingCount > 0) && (
            <button
              type="button"
              onClick={onSyncNow}
              disabled={!isOnline || isSyncing}
              className="flex min-h-[38px] w-full items-center justify-center gap-2 rounded-[2px] border border-[#F5F5F2]/[0.14] px-3 font-mono text-[11px] text-[#F5F5F2] tabular-nums transition-colors hover:border-[#B7F000] disabled:opacity-60"
            >
              {!isOnline ? (
                <WifiOff className="h-3.5 w-3.5 text-[#EAB308]" />
              ) : (
                <RefreshCw
                  className={`h-3.5 w-3.5 text-[#B7F000] ${isSyncing ? 'animate-spin' : ''}`}
                />
              )}
              <span>
                {!isOnline
                  ? pendingCount > 0
                    ? `Offline · ${pendingCount}`
                    : 'Offline'
                  : isSyncing
                    ? 'Syncing…'
                    : `Sync ${pendingCount}`}
              </span>
            </button>
          )}

          {isGuest && !isOnline && (
            <p className="flex items-center gap-2 px-1 font-mono text-[10px] text-[#EAB308]">
              <WifiOff className="h-3.5 w-3.5 shrink-0" />
              <span>Offline · local only</span>
            </p>
          )}

          <PWAInstallButton />

          <button
            type="button"
            onClick={onOpenSettings}
            className="group flex w-full items-center justify-between gap-2 rounded-[2px] border border-[#F5F5F2]/[0.12] bg-[#141414]/70 px-3 py-2.5 text-left transition-colors hover:border-[#B7F000]/60"
            aria-label="Settings and Account"
            title={isGuest ? 'Settings (Local guest mode)' : 'Settings & Account'}
          >
            <div className="flex min-w-0 items-center gap-2.5">
              {isGuest ? (
                <HardDrive className="h-4 w-4 shrink-0 text-[#A1A1AA]" />
              ) : (
                <Cloud className="h-4 w-4 shrink-0 text-[#B7F000]" />
              )}
              <div className="min-w-0">
                <p className="truncate text-xs font-medium text-[#F5F5F2]">{displayName}</p>
                <p className="truncate font-mono text-[10px] text-[#71717A]">
                  {isGuest ? 'Local guest' : 'Cloud synced'}
                </p>
              </div>
            </div>
            <Settings
              className="h-4 w-4 shrink-0 text-[#71717A] transition-colors group-hover:text-[#B7F000]"
              strokeWidth={1.65}
            />
          </button>

          <p className="px-1 font-mono text-[10px] text-[#71717A]">
            Made by{' '}
            <a
              href={CREATOR_GITHUB_URL}
              target="_blank"
              rel="noopener noreferrer"
              onClick={(e) => {
                if (isNativePlatform()) {
                  e.preventDefault();
                  void openExternalUrl(CREATOR_GITHUB_URL);
                }
              }}
              className="text-[#B7F000] underline-offset-4 transition-colors hover:text-[#C8F533] hover:underline"
            >
              Seshapriyan
            </a>
          </p>
        </div>
      </aside>

      {/* Content Column (Mobile Top Bar + Main Editorial Canvas + Mobile Bottom Rail) */}
      <div className="flex min-h-dvh min-w-0 flex-1 flex-col">
        {/* Mobile & Tablet Compact Top Bar */}
        <header className="sticky top-0 z-30 border-b border-[#F5F5F2]/[0.10] bg-[#0C0C0C]/95 backdrop-blur-xs pt-safe lg:hidden">
          <div className="flex h-[52px] items-center justify-between gap-4 px-4">
            <button
              type="button"
              onClick={() => onNavigate('home')}
              aria-label="DiscLog home"
              className="flex shrink-0 items-center gap-2 whitespace-nowrap transition-opacity hover:opacity-90"
            >
              <svg
                width="26"
                height="26"
                viewBox="0 0 512 512"
                aria-hidden="true"
                className="h-[26px] w-[26px] shrink-0"
              >
                <circle cx="256" cy="256" r="248" fill="#121210" />
                <circle cx="256" cy="256" r="245.5" fill="none" stroke="#2D2C28" strokeWidth="5" />
                <circle cx="256" cy="256" r="209" fill="none" stroke="#262521" strokeWidth="12.4" />
                <circle cx="256" cy="256" r="164.5" fill="none" stroke="#36352F" strokeWidth="6.2" />
                <circle cx="256" cy="256" r="114.5" fill="none" stroke="#C9F23D" strokeWidth="17.8" />
                <circle cx="256" cy="256" r="43.6" fill="#C9F23D" />
                <circle cx="256" cy="256" r="13.7" fill="#0B0B0A" />
              </svg>
              <span className="font-sans text-[19px] font-bold leading-none tracking-[-0.03em] text-[#F5F5F2]">
                DiscLog
              </span>
            </button>

            <div className="flex shrink-0 items-center gap-1.5">
              {!isOnline && (
                <button
                  type="button"
                  onClick={onSyncNow}
                  disabled
                  className="inline-flex h-9 shrink-0 items-center gap-1 rounded-[2px] border border-[#EAB308]/35 px-2 font-mono text-[10px] text-[#EAB308] tabular-nums whitespace-nowrap"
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
                  className="inline-flex h-9 shrink-0 items-center gap-1 rounded-[2px] border border-[#F5F5F2]/[0.14] px-2 font-mono text-[10px] text-[#F5F5F2] tabular-nums whitespace-nowrap"
                  aria-label="Sync pending changes"
                >
                  <RefreshCw
                    className={`h-3.5 w-3.5 text-[#B7F000] ${isSyncing ? 'animate-spin' : ''}`}
                  />
                  <span>{pendingCount}</span>
                </button>
              )}
              <PWAInstallButton compact />
              <button
                type="button"
                onClick={onOpenSettings}
                className="inline-flex h-9 w-9 items-center justify-center rounded-[2px] border border-[#F5F5F2]/[0.14] text-[#A1A1AA] transition-colors hover:border-[#F5F5F2]/35 hover:text-[#F5F5F2]"
                aria-label="Settings and Account"
                title={isGuest ? 'Settings (Local guest mode)' : 'Settings & Account'}
              >
                <Settings className="h-4 w-4" strokeWidth={1.65} />
              </button>
            </div>
          </div>
        </header>

        {/* Main Editorial Canvas */}
        <main className="flex-1">
          <div
            key={activeView}
            className="laptop-canvas archive-enter mx-auto w-full max-w-[1440px] px-4 pb-10 pt-5 sm:px-6 md:px-8 lg:px-6 lg:pb-14 lg:pt-5 xl:px-8 xl:pt-6 2xl:px-12 2xl:pb-16 2xl:pt-8"
          >
            {children}
          </div>

          {/* Quiet Mobile & Tablet Colophon Footer */}
          <footer className="border-t border-[#F5F5F2]/[0.08] bg-[#0C0C0C] px-4 pb-[calc(80px+env(safe-area-inset-bottom,0px))] pt-5 sm:px-6 md:px-8 lg:hidden">
            <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1 text-[11px] text-[#71717A]">
              <span>
                <span className="type-display font-semibold text-[#A1A1AA]">DiscLog</span>
                <span aria-hidden="true" className="mx-2">
                  ·
                </span>
                <span>Gym album ledger</span>
              </span>
              <span>
                Made by{' '}
                <a
                  href={CREATOR_GITHUB_URL}
                  target="_blank"
                  rel="noopener noreferrer"
                  onClick={(e) => {
                    if (isNativePlatform()) {
                      e.preventDefault();
                      void openExternalUrl(CREATOR_GITHUB_URL);
                    }
                  }}
                  className="text-[#B7F000] underline-offset-4 transition-colors hover:text-[#C8F533] hover:underline"
                >
                  Seshapriyan
                </a>
              </span>
            </div>
          </footer>
        </main>
      </div>

      {/* Mobile & Tablet Fixed Bottom Tab Rail (60px + safe area) */}
      <nav
        aria-label="Mobile navigation"
        className="fixed bottom-0 left-0 right-0 z-30 border-t border-[#F5F5F2]/[0.12] bg-[#0C0C0C]/97 backdrop-blur-xs pb-safe lg:hidden"
      >
        <div className="mx-auto grid h-[60px] max-w-lg grid-cols-5 items-stretch">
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
                aria-label={isLogBtn ? 'Log visit' : undefined}
                className="relative flex min-h-[44px] flex-col items-center justify-center gap-0.5 transition-colors"
              >
                {!isLogBtn && active && (
                  <span
                    aria-hidden="true"
                    className="absolute top-0 left-4 right-4 h-[2px] bg-[#B7F000]"
                  />
                )}
                {isLogBtn ? (
                  <span
                    className={`flex h-10 w-10 items-center justify-center rounded-full shadow-[0_4px_16px_rgba(183, 240, 0,0.28)] transition-transform active:scale-95 ${
                      active
                        ? 'bg-[#C8F533] text-[#090909]'
                        : 'bg-[#B7F000] text-[#090909]'
                    }`}
                  >
                    <Icon className="h-5 w-5" strokeWidth={2.5} />
                  </span>
                ) : (
                  <>
                    <Icon
                      className={`h-[19px] w-[19px] ${
                        active ? 'text-[#B7F000]' : 'text-[#71717A]'
                      }`}
                      strokeWidth={active ? 2 : 1.6}
                    />
                    <span
                      className={`type-ui text-[10px] font-medium ${
                        active ? 'text-[#F5F5F2]' : 'text-[#71717A]'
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
