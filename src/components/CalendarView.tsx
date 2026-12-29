import React, { useEffect, useMemo, useState } from 'react';
import {
  BookOpen,
  CalendarDays,
  Check,
  ChevronLeft,
  ChevronRight,
  Disc3,
  Layers,
  Loader2,
  Pencil,
  Plus,
  Trash2,
  VolumeX,
  X,
} from 'lucide-react';
import type { AlbumRecord, GymSessionRecord } from '../types.ts';
import {
  buildMonthGrid,
  formatDisplayDate,
  formatMonthKeyLong,
  formatMonthTitle,
  getReleaseYear,
  getTodayLocalDateStr,
  parseDateParts,
} from '../lib/date.ts';
import {
  collectCompletedListenEvents,
  computeAlbumProgress,
  formatTrackRangeLabel,
} from '../lib/progress.ts';
import { triggerHaptic } from '../lib/haptics.ts';
import { AlbumArtwork } from './AlbumArtwork.tsx';
import {
  CatalogMeta,
  EmptySleeveState,
  SessionDateStamp,
  VinylProgressRing,
} from './ui/VinylPrimitives.tsx';

interface CalendarViewProps {
  sessions: GymSessionRecord[];
  selectedDate: string;
  onSelectDate: (dateStr: string) => void;
  onEditDate: (dateStr: string) => void;
  onRemoveAlbum: (dateStr: string, albumId: number, rgId: string) => Promise<void>;
  onDeleteSession: (dateStr: string) => Promise<void>;
  onOpenAlbum: (album: AlbumRecord) => void;
}

type ViewMode = 'calendar' | 'journal';
type JournalGroupMode = 'date' | 'album';

const WEEKDAY_LABELS = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];

interface GroupedAlbumJournalEntry {
  album: AlbumRecord;
  rgId: string;
  latestDate: string;
  totalSessions: number;
  completedRuns: number;
  status: 'completed' | 'in_progress' | 'not_started';
  completedCount: number;
  totalTracks: number | null;
  percentComplete: number | null;
  entries: Array<{
    sessionDate: string;
    isPartial: boolean;
    completedRunOnDate: boolean;
    trackLabel: string;
    trackCount: number;
  }>;
}

export const CalendarView: React.FC<CalendarViewProps> = ({
  sessions,
  selectedDate,
  onSelectDate,
  onEditDate,
  onRemoveAlbum,
  onDeleteSession,
  onOpenAlbum,
}) => {
  const todayStr = getTodayLocalDateStr();
  const initialParts = parseDateParts(selectedDate || todayStr);
  const [viewMode, setViewMode] = useState<ViewMode>('calendar');
  const [journalGroup, setJournalGroup] = useState<JournalGroupMode>('date');
  const [viewYear, setViewYear] = useState(initialParts.year);
  const [viewMonth, setViewMonth] = useState(initialParts.month);
  const [removingKey, setRemovingKey] = useState<string | null>(null);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [deleting, setDeleting] = useState(false);

  useEffect(() => {
    const p = parseDateParts(selectedDate);
    setViewYear(p.year);
    setViewMonth(p.month);
    setConfirmDelete(false);
  }, [selectedDate]);

  const sessionMap = useMemo(() => {
    const map = new Map<string, GymSessionRecord>();
    for (const s of sessions) {
      map.set(s.sessionDate, s);
    }
    return map;
  }, [sessions]);

  const monthGrid = useMemo(() => buildMonthGrid(viewYear, viewMonth), [viewYear, viewMonth]);

  const monthKey = `${String(viewYear).padStart(4, '0')}-${String(viewMonth).padStart(2, '0')}`;
  const monthStats = useMemo(() => {
    let visits = 0;
    let musicVisits = 0;
    let noneVisits = 0;
    for (const s of sessions) {
      if (s.sessionDate.startsWith(monthKey)) {
        visits += 1;
        if (s.logs.length > 0) {
          musicVisits += 1;
        } else {
          noneVisits += 1;
        }
      }
    }
    const albumLogs = collectCompletedListenEvents(sessions).filter((e) =>
      e.sessionDate.startsWith(monthKey),
    ).length;
    return { visits, musicVisits, noneVisits, albumLogs };
  }, [sessions, monthKey]);

  const sortedSessions = useMemo(
    () => [...sessions].sort((a, b) => b.sessionDate.localeCompare(a.sessionDate)),
    [sessions],
  );

  // Journal grouped by month (By Date)
  const sessionsByMonth = useMemo(() => {
    const groups = new Map<string, GymSessionRecord[]>();
    for (const s of sortedSessions) {
      const mk = s.sessionDate.slice(0, 7);
      const list = groups.get(mk) ?? [];
      list.push(s);
      groups.set(mk, list);
    }
    return Array.from(groups.entries()).sort((a, b) => b[0].localeCompare(a[0]));
  }, [sortedSessions]);

  // Journal grouped by album (multiple listening sessions grouped under the same album!)
  const journalByAlbum: GroupedAlbumJournalEntry[] = useMemo(() => {
    const map = new Map<string, { album: AlbumRecord; rawSessions: Array<{ sessionDate: string; isPartial: boolean; tracks: NonNullable<GymSessionRecord['logs'][number]['trackCompletions']>; totalSnapshot: number | null }> }>();

    for (const s of sortedSessions) {
      for (const log of s.logs) {
        const rgId = log.album.musicbrainzReleaseGroupId;
        const existing = map.get(rgId);
        const rec = {
          sessionDate: s.sessionDate,
          isPartial: Boolean(log.isPartial),
          tracks: log.trackCompletions ?? [],
          totalSnapshot: log.totalTracksSnapshot ?? log.album.trackCount ?? null,
        };
        if (existing) {
          existing.rawSessions.push(rec);
        } else {
          map.set(rgId, { album: log.album, rawSessions: [rec] });
        }
      }
    }

    const result: GroupedAlbumJournalEntry[] = [];
    for (const [rgId, group] of map.entries()) {
      const prog = computeAlbumProgress(rgId, sessions, {
        knownTrackCount: group.album.trackCount,
      });
      const completedDateSet = new Set(
        prog.sessions.filter((e) => e.completedRunOnDate).map((e) => e.sessionDate),
      );
      const entries = group.rawSessions
        .sort((a, b) => b.sessionDate.localeCompare(a.sessionDate))
        .map((r) => ({
          sessionDate: r.sessionDate,
          isPartial: r.isPartial,
          completedRunOnDate: r.isPartial ? completedDateSet.has(r.sessionDate) : true,
          trackLabel: r.isPartial ? formatTrackRangeLabel(r.tracks) : 'Full album',
          trackCount: r.tracks.length,
        }));
      result.push({
        album: group.album,
        rgId,
        latestDate: entries[0]?.sessionDate ?? '',
        totalSessions: entries.length,
        completedRuns: prog.completedListenCount,
        status: prog.status,
        completedCount: prog.completedCount,
        totalTracks: prog.totalTracks,
        percentComplete: prog.percentComplete,
        entries,
      });
    }

    return result.sort((a, b) => b.latestDate.localeCompare(a.latestDate));
  }, [sortedSessions, sessions]);

  const selectedSession = sessionMap.get(selectedDate) ?? null;

  const goPrevMonth = () => {
    if (viewMonth === 1) {
      setViewYear((y) => y - 1);
      setViewMonth(12);
    } else {
      setViewMonth((m) => m - 1);
    }
  };

  const goNextMonth = () => {
    if (viewMonth === 12) {
      setViewYear((y) => y + 1);
      setViewMonth(1);
    } else {
      setViewMonth((m) => m + 1);
    }
  };

  const jumpToToday = () => {
    const p = parseDateParts(todayStr);
    setViewYear(p.year);
    setViewMonth(p.month);
    onSelectDate(todayStr);
  };

  const inspectDateOnCalendar = (dateStr: string) => {
    triggerHaptic('light');
    onSelectDate(dateStr);
    setViewMode('calendar');
  };

  const handleRemove = async (albumId: number, rgId: string) => {
    setRemovingKey(`${selectedDate}:${rgId}`);
    try {
      await onRemoveAlbum(selectedDate, albumId, rgId);
    } finally {
      setRemovingKey(null);
    }
  };

  const handleDelete = async () => {
    setDeleting(true);
    try {
      await onDeleteSession(selectedDate);
      setConfirmDelete(false);
    } finally {
      setDeleting(false);
    }
  };

  return (
    <div className="space-y-7 xl:space-y-9">
      {/* Masthead with Calendar / Journal View Switch */}
      <header className="flex flex-col gap-4 border-b border-[#F5F5F2]/[0.12] pb-5 sm:flex-row sm:items-end sm:justify-between xl:pb-6">
        <div>
          <p className="font-mono text-[10px] uppercase tracking-[0.14em] text-[#A1A1AA] tabular-nums">
            <CatalogMeta
              items={
                viewMode === 'calendar'
                  ? [
                      `${monthStats.visits} ${monthStats.visits === 1 ? 'visit' : 'visits'}`,
                      `${monthStats.musicVisits} music`,
                      `${monthStats.noneVisits} None`,
                      `${monthStats.albumLogs} completed`,
                    ]
                  : [
                      `${sessions.length} ${sessions.length === 1 ? 'entry' : 'entries'}`,
                      `${journalByAlbum.length} ${journalByAlbum.length === 1 ? 'record' : 'records'}`,
                    ]
              }
            />
          </p>
          <h1 className="mt-2 type-display text-[clamp(2rem,4.2vw,4rem)] font-medium leading-[0.98] text-[#F5F5F2]">
            Listening <span className="type-editorial-italic text-[#B7F000]">Journal</span>
          </h1>
        </div>

        <div className="flex flex-wrap items-center gap-3">
          {/* Calendar vs Journal Toggle */}
          <div
            className="inline-flex overflow-hidden rounded-[2px] border border-[#F5F5F2]/[0.16] bg-[#131313]"
            role="tablist"
            aria-label="Journal view mode"
          >
            <button
              type="button"
              role="tab"
              aria-selected={viewMode === 'calendar'}
              onClick={() => {
                triggerHaptic('light');
                setViewMode('calendar');
              }}
              className={`type-ui inline-flex min-h-[40px] items-center gap-1.5 px-3.5 text-xs font-medium transition-colors ${
                viewMode === 'calendar'
                  ? 'bg-[#B7F000] text-[#090909]'
                  : 'text-[#A1A1AA] hover:text-[#F5F5F2]'
              }`}
            >
              <CalendarDays className="h-3.5 w-3.5" />
              <span>Calendar</span>
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={viewMode === 'journal'}
              onClick={() => {
                triggerHaptic('light');
                setViewMode('journal');
              }}
              className={`type-ui inline-flex min-h-[40px] items-center gap-1.5 border-l border-[#F5F5F2]/[0.14] px-3.5 text-xs font-medium transition-colors ${
                viewMode === 'journal'
                  ? 'bg-[#B7F000] text-[#090909]'
                  : 'text-[#A1A1AA] hover:text-[#F5F5F2]'
              }`}
            >
              <BookOpen className="h-3.5 w-3.5" />
              <span>Journal</span>
            </button>
          </div>

          {viewMode === 'calendar' && (
            <button
              type="button"
              onClick={jumpToToday}
              className="type-ui min-h-[40px] rounded-[2px] border border-[#F5F5F2]/[0.18] bg-[#131313] px-4 text-xs font-medium text-[#F5F5F2] transition-colors hover:border-[#B7F000] hover:text-[#B7F000]"
            >
              Today
            </button>
          )}
        </div>
      </header>

      {viewMode === 'calendar' ? (
        <div className="grid grid-cols-1 gap-8 lg:grid-cols-12 lg:gap-0">
          {/* Editorial Artwork-Rich Wall Planner Matrix */}
          <section className="min-w-0 lg:col-span-7 lg:pr-6 xl:pr-9">
            <div className="mb-4 flex items-center justify-between">
              <div className="flex items-baseline gap-3">
                <h2 className="type-display text-2xl font-medium text-[#F5F5F2] sm:text-3xl">
                  {formatMonthTitle(viewYear, viewMonth)}
                </h2>
                <div className="hidden items-center gap-1.5 sm:flex">
                  <button
                    type="button"
                    onClick={() => setViewYear((y) => y - 1)}
                    className="font-mono text-[10px] text-[#71717A] hover:text-[#F5F5F2]"
                  >
                    {viewYear - 1}
                  </button>
                  <span className="text-[#3F3B36]">/</span>
                  <button
                    type="button"
                    onClick={() => setViewYear((y) => y + 1)}
                    className="font-mono text-[10px] text-[#71717A] hover:text-[#F5F5F2]"
                  >
                    {viewYear + 1}
                  </button>
                </div>
              </div>

              <div className="flex items-center gap-1.5">
                <button
                  type="button"
                  onClick={goPrevMonth}
                  className="inline-flex h-[40px] w-[40px] items-center justify-center rounded-[2px] border border-[#F5F5F2]/[0.14] text-[#A1A1AA] transition-colors hover:border-[#F5F5F2]/35 hover:text-[#F5F5F2]"
                  aria-label="Previous month"
                >
                  <ChevronLeft className="h-4 w-4" />
                </button>
                <button
                  type="button"
                  onClick={goNextMonth}
                  className="inline-flex h-[40px] w-[40px] items-center justify-center rounded-[2px] border border-[#F5F5F2]/[0.14] text-[#A1A1AA] transition-colors hover:border-[#F5F5F2]/35 hover:text-[#F5F5F2]"
                  aria-label="Next month"
                >
                  <ChevronRight className="h-4 w-4" />
                </button>
              </div>
            </div>

            <div className="overflow-hidden rounded-[2px] border border-[#F5F5F2]/[0.12] bg-[#0E0E0E]">
              <div className="grid grid-cols-7 border-b border-[#F5F5F2]/[0.10] bg-[#141414]">
                {WEEKDAY_LABELS.map((label) => (
                  <div
                    key={label}
                    className="py-2.5 text-center font-mono text-[10px] uppercase tracking-[0.1em] text-[#8B8B93]"
                  >
                    {label}
                  </div>
                ))}
              </div>

              <div className="grid grid-cols-7">
                {monthGrid.map((cell) => {
                  const session = sessionMap.get(cell.dateStr);
                  const hasMusic = Boolean(session && session.logs.length > 0);
                  const isNone = Boolean(session && session.logs.length === 0);
                  const hasPartial = Boolean(session?.logs.some((l) => l.isPartial));
                  const leadLog = hasMusic ? session!.logs[0] : null;
                  const isSelected = cell.dateStr === selectedDate;
                  const isToday = cell.dateStr === todayStr;

                  return (
                    <button
                      key={cell.dateStr}
                      type="button"
                      onClick={() => onSelectDate(cell.dateStr)}
                      aria-label={`${formatDisplayDate(cell.dateStr)}: ${
                        hasMusic
                          ? `${session!.logs.length} albums logged`
                          : isNone
                            ? 'Gym visit with None'
                            : 'No gym visit'
                      }`}
                      className={`group relative flex aspect-square min-h-[50px] flex-col items-start justify-between overflow-hidden border-b border-r border-[#F5F5F2]/[0.07] p-1.5 text-left transition-colors duration-150 sm:p-2 ${
                        !cell.inMonth
                          ? 'text-[#3F3B36] hover:bg-[#141414]'
                          : isSelected
                            ? 'bg-[#1C1C1C] text-[#F5F5F2] ring-1 ring-inset ring-[#B7F000]'
                            : 'text-[#D4D4D8] hover:bg-[#141414]'
                      }`}
                    >
                      {/* Subtle artwork thumbnail fill on desktop for music days */}
                      {leadLog && cell.inMonth && (
                        <div className="pointer-events-none absolute inset-0 hidden opacity-40 transition-opacity duration-200 group-hover:opacity-55 sm:block">
                          <AlbumArtwork
                            title={leadLog.album.title}
                            artistName={leadLog.album.artistName}
                            artworkUrl={leadLog.album.artworkUrl}
                            releaseGroupId={leadLog.album.musicbrainzReleaseGroupId}
                            releaseId={leadLog.album.musicbrainzReleaseId}
                            size="xs"
                            className="h-full w-full rounded-none border-0"
                          />
                          <div className="absolute inset-0 bg-gradient-to-b from-[#090909]/80 via-[#090909]/35 to-[#090909]/85" />
                        </div>
                      )}

                      <span
                        className={`relative z-10 font-mono text-[11px] tabular-nums sm:text-xs ${
                          isToday ? 'font-bold text-[#B7F000]' : ''
                        }`}
                      >
                        {cell.day}
                      </span>

                      <span className="relative z-10 flex w-full items-center justify-between gap-1">
                        {hasMusic ? (
                          <>
                            <span
                              className={`h-2 w-2 rounded-full ${
                                hasPartial
                                  ? 'border-[1.5px] border-[#B7F000] bg-[#B7F000]/35'
                                  : 'bg-[#B7F000]'
                              }`}
                              aria-hidden="true"
                            />
                            {session!.logs.length > 1 && (
                              <span className="hidden rounded-[2px] bg-[#090909]/80 px-1 py-0.5 font-mono text-[9px] leading-none text-[#B7F000] tabular-nums sm:inline">
                                ×{session!.logs.length}
                              </span>
                            )}
                          </>
                        ) : isNone ? (
                          <span
                            className="h-2 w-2 rounded-full border border-[#A1A1AA]"
                            aria-hidden="true"
                          />
                        ) : null}
                      </span>
                    </button>
                  );
                })}
              </div>
            </div>

            <div className="mt-4 flex flex-wrap items-center gap-5 font-mono text-[11px] text-[#A1A1AA]">
              <span className="inline-flex items-center gap-2">
                <span className="h-2 w-2 rounded-full bg-[#B7F000]" aria-hidden="true" />
                <span>Full album</span>
              </span>
              <span className="inline-flex items-center gap-2">
                <span
                  className="h-2 w-2 rounded-full border-[1.5px] border-[#B7F000] bg-[#B7F000]/35"
                  aria-hidden="true"
                />
                <span>Partial session</span>
              </span>
              <span className="inline-flex items-center gap-2">
                <span
                  className="h-2 w-2 rounded-full border border-[#A1A1AA]"
                  aria-hidden="true"
                />
                <span>None</span>
              </span>
            </div>
          </section>

          {/* Selected Date Journal Entry Folio */}
          <section className="min-w-0 lg:col-span-5 lg:border-l lg:border-[#F5F5F2]/[0.10] lg:pl-6 xl:pl-9">
            <div key={selectedDate} className="day-select-in">
              <div className="flex items-center gap-4">
                <SessionDateStamp
                  dateStr={selectedDate}
                  tone={
                    selectedSession
                      ? selectedSession.logs.length > 0
                        ? 'accent'
                        : 'muted'
                      : 'neutral'
                  }
                />
                <div className="min-w-0">
                  <p className="font-mono text-[10px] uppercase tracking-[0.1em] text-[#71717A] tabular-nums">
                    {selectedDate}
                  </p>
                  <h3 className="mt-0.5 type-display text-2xl font-medium leading-tight text-[#F5F5F2]">
                    {formatDisplayDate(selectedDate, { weekday: true })}
                  </h3>
                </div>
              </div>

              {!selectedSession ? (
                <div className="mt-6 border-t border-[#F5F5F2]/[0.10] pt-6">
                  <p className="text-sm text-[#A1A1AA]">No gym visit recorded on this date.</p>
                  <button
                    type="button"
                    onClick={() => onEditDate(selectedDate)}
                    className="press-tactile type-ui mt-6 inline-flex min-h-[48px] w-full items-center justify-center gap-2 rounded-[2px] bg-[#B7F000] px-5 text-sm font-semibold text-[#090909] transition-colors hover:bg-[#C8F533]"
                  >
                    <Plus className="h-4 w-4" strokeWidth={2.4} />
                    <span>Log gym visit</span>
                  </button>
                </div>
              ) : (
                <div className="mt-6 space-y-6 border-t border-[#F5F5F2]/[0.10] pt-6">
                  <div className="flex items-center justify-between gap-3">
                    <div>
                      <p className="font-mono text-[10px] uppercase tracking-[0.12em] text-[#71717A]">
                        Folio entry
                      </p>
                      <p className="mt-1 text-sm font-medium">
                        {selectedSession.logs.length > 0 ? (
                          <span className="text-[#B7F000]">
                            Attended · {selectedSession.logs.length}{' '}
                            {selectedSession.logs.length === 1 ? 'record' : 'records'}
                          </span>
                        ) : (
                          <span className="inline-flex items-center gap-1.5 text-[#F5F5F2]">
                            <VolumeX className="h-4 w-4 text-[#A1A1AA]" />
                            <span>Attended · None (no music)</span>
                          </span>
                        )}
                      </p>
                    </div>
                    {selectedSession.pendingSync && (
                      <span className="font-mono text-[11px] text-[#EAB308]">Pending sync</span>
                    )}
                  </div>

                  {selectedSession.logs.length > 0 && (
                    <ul className="space-y-3">
                      {selectedSession.logs.map((log) => {
                        const key = `${selectedDate}:${log.album.musicbrainzReleaseGroupId}`;
                        const isRemoving = removingKey === key;
                        const prog = log.isPartial
                          ? computeAlbumProgress(
                              log.album.musicbrainzReleaseGroupId,
                              sessions,
                              { knownTrackCount: log.totalTracksSnapshot ?? log.album.trackCount },
                            )
                          : null;
                        const entry = prog?.sessions.find(
                          (e) => e.sessionDate === selectedDate && e.isPartial,
                        );
                        const completedToday = Boolean(entry?.completedRunOnDate);

                        return (
                          <li
                            key={log.id}
                            className="flex items-center justify-between gap-3 rounded-[2px] border border-[#F5F5F2]/[0.10] bg-[#131313] p-3"
                          >
                            <button
                              type="button"
                              onClick={() => onOpenAlbum(log.album)}
                              className="group flex min-w-0 flex-1 items-center gap-3.5 text-left"
                            >
                              <div className="w-14 shrink-0">
                                <AlbumArtwork
                                  title={log.album.title}
                                  artistName={log.album.artistName}
                                  artworkUrl={log.album.artworkUrl}
                                  releaseGroupId={log.album.musicbrainzReleaseGroupId}
                                  releaseId={log.album.musicbrainzReleaseId}
                                  size="sm"
                                  className="crate-shelf-surface border-0"
                                />
                              </div>
                              <div className="min-w-0 flex-1">
                                <p className="truncate type-display text-base font-medium text-[#F5F5F2] transition-colors group-hover:text-[#B7F000]">
                                  {log.album.title}
                                </p>
                                <p className="truncate text-xs text-[#A1A1AA]">
                                  {log.album.artistName}
                                  {getReleaseYear(log.album.releaseDate)
                                    ? ` · ${getReleaseYear(log.album.releaseDate)}`
                                    : ''}
                                </p>
                                {log.isPartial ? (
                                  <p className="mt-1 inline-flex items-center gap-1.5 font-mono text-[10px] text-[#B7F000] tabular-nums">
                                    {completedToday ? (
                                      <Check className="h-3 w-3" strokeWidth={2.6} />
                                    ) : (
                                      <Disc3 className="h-3 w-3" />
                                    )}
                                    <span>
                                      {formatTrackRangeLabel(log.trackCompletions ?? [])} ·{' '}
                                      {completedToday ? 'Completed LP' : 'Partial session'}
                                    </span>
                                  </p>
                                ) : (
                                  <p className="mt-1 inline-flex items-center gap-1.5 font-mono text-[10px] text-[#D4D4D8]">
                                    <Check className="h-3 w-3 text-[#B7F000]" strokeWidth={2.4} />
                                    <span>Full album listen</span>
                                  </p>
                                )}
                              </div>
                            </button>

                            <button
                              type="button"
                              onClick={() =>
                                void handleRemove(log.albumId, log.album.musicbrainzReleaseGroupId)
                              }
                              disabled={isRemoving}
                              className="inline-flex h-9 w-9 shrink-0 items-center justify-center text-[#71717A] transition-colors hover:text-[#F5F5F2] disabled:opacity-50"
                              aria-label={`Remove ${log.album.title} from this session`}
                              title="Remove album"
                            >
                              {isRemoving ? (
                                <Loader2 className="h-3.5 w-3.5 animate-spin" />
                              ) : (
                                <X className="h-4 w-4" />
                              )}
                            </button>
                          </li>
                        );
                      })}
                    </ul>
                  )}

                  <div className="flex flex-wrap items-center gap-2.5">
                    <button
                      type="button"
                      onClick={() => onEditDate(selectedDate)}
                      className="type-ui inline-flex min-h-[44px] flex-1 items-center justify-center gap-2 rounded-[2px] border border-[#F5F5F2]/[0.20] bg-[#131313] px-4 text-sm font-medium text-[#F5F5F2] transition-colors hover:border-[#B7F000] hover:text-[#B7F000]"
                    >
                      <Pencil className="h-4 w-4" />
                      <span>Edit session</span>
                    </button>

                    {confirmDelete ? (
                      <div className="flex items-center gap-2">
                        <button
                          type="button"
                          onClick={() => void handleDelete()}
                          disabled={deleting}
                          className="type-ui inline-flex min-h-[44px] items-center gap-1.5 rounded-[2px] bg-[#B84A39] px-3.5 text-xs font-semibold text-[#F5F5F2] hover:bg-[#CC5846] disabled:opacity-60"
                        >
                          {deleting && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
                          <span>Delete</span>
                        </button>
                        <button
                          type="button"
                          onClick={() => setConfirmDelete(false)}
                          className="type-ui inline-flex min-h-[44px] items-center rounded-[2px] border border-[#F5F5F2]/[0.14] px-3 text-xs text-[#A1A1AA]"
                        >
                          Cancel
                        </button>
                      </div>
                    ) : (
                      <button
                        type="button"
                        onClick={() => setConfirmDelete(true)}
                        className="inline-flex min-h-[44px] min-w-[44px] items-center justify-center rounded-[2px] border border-[#F5F5F2]/[0.14] text-[#A1A1AA] transition-colors hover:border-[#E07A6B]/50 hover:text-[#E07A6B]"
                        aria-label="Delete session"
                        title="Delete session"
                      >
                        <Trash2 className="h-4 w-4" />
                      </button>
                    )}
                  </div>
                </div>
              )}
            </div>
          </section>
        </div>
      ) : (
        /* Printed Listening Journal View (By Date or Grouped By Album) */
        <div className="space-y-8">
          <div className="flex flex-wrap items-center justify-between gap-4">
            <div
              className="inline-flex items-center gap-5 border-b border-[#F5F5F2]/[0.10]"
              role="tablist"
              aria-label="Journal grouping"
            >
              <button
                type="button"
                role="tab"
                aria-selected={journalGroup === 'date'}
                onClick={() => {
                  triggerHaptic('light');
                  setJournalGroup('date');
                }}
                className={`inline-flex items-center gap-2 border-b-2 pb-2.5 font-mono text-xs uppercase tracking-[0.1em] transition-colors ${
                  journalGroup === 'date'
                    ? 'border-[#B7F000] text-[#F5F5F2]'
                    : 'border-transparent text-[#8B8B93] hover:text-[#F5F5F2]'
                }`}
              >
                <CalendarDays className="h-3.5 w-3.5" />
                <span>By Date</span>
              </button>
              <button
                type="button"
                role="tab"
                aria-selected={journalGroup === 'album'}
                onClick={() => {
                  triggerHaptic('light');
                  setJournalGroup('album');
                }}
                className={`inline-flex items-center gap-2 border-b-2 pb-2.5 font-mono text-xs uppercase tracking-[0.1em] transition-colors ${
                  journalGroup === 'album'
                    ? 'border-[#B7F000] text-[#F5F5F2]'
                    : 'border-transparent text-[#8B8B93] hover:text-[#F5F5F2]'
                }`}
              >
                <Layers className="h-3.5 w-3.5" />
                <span>By Album ({journalByAlbum.length})</span>
              </button>
            </div>
          </div>

          {sessions.length === 0 ? (
            <EmptySleeveState
              title="Your journal is blank"
              description="Log your first gym visit to start building your chronological listening record."
              action={
                <button
                  type="button"
                  onClick={() => onEditDate(todayStr)}
                  className="type-ui inline-flex min-h-[44px] items-center gap-2 rounded-[2px] bg-[#B7F000] px-5 text-sm font-semibold text-[#090909] hover:bg-[#C8F533]"
                >
                  <Plus className="h-4 w-4" />
                  <span>Log visit</span>
                </button>
              }
            />
          ) : journalGroup === 'date' ? (
            /* Chronological Timeline grouped by Month */
            <div className="space-y-12">
              {sessionsByMonth.map(([mk, monthSessions]) => (
                <section key={mk} className="space-y-5">
                  <div className="flex items-baseline justify-between border-b border-[#F5F5F2]/[0.12] pb-3">
                    <h2 className="type-display text-2xl font-medium text-[#F5F5F2] sm:text-3xl">
                      {formatMonthKeyLong(mk)}
                    </h2>
                    <span className="font-mono text-[11px] text-[#A1A1AA] tabular-nums">
                      {monthSessions.length} {monthSessions.length === 1 ? 'visit' : 'visits'}
                    </span>
                  </div>

                  <ol className="relative space-y-5 border-l border-[#F5F5F2]/[0.10] pl-5 sm:pl-7">
                    {monthSessions.map((session) => {
                      const hasMusic = session.logs.length > 0;
                      return (
                        <li key={session.sessionDate} className="relative">
                          <span
                            className={`absolute -left-[25px] top-4 h-2.5 w-2.5 rounded-full sm:-left-[33px] ${
                              hasMusic
                                ? 'bg-[#B7F000] ring-4 ring-[#090909]'
                                : 'border border-[#A1A1AA] bg-[#090909]'
                            }`}
                            aria-hidden="true"
                          />
                          <div className="flex flex-col gap-4 rounded-[2px] border border-[#F5F5F2]/[0.09] bg-[#131313] p-4 sm:flex-row sm:items-start sm:justify-between">
                            <div className="flex items-start gap-4">
                              <button
                                type="button"
                                onClick={() => inspectDateOnCalendar(session.sessionDate)}
                                className="shrink-0 transition-transform hover:scale-[1.03]"
                                title="View on calendar"
                              >
                                <SessionDateStamp
                                  dateStr={session.sessionDate}
                                  tone={hasMusic ? 'accent' : 'muted'}
                                />
                              </button>

                              <div className="min-w-0 flex-1 space-y-3">
                                <div>
                                  <button
                                    type="button"
                                    onClick={() => inspectDateOnCalendar(session.sessionDate)}
                                    className="type-display text-lg font-medium text-[#F5F5F2] hover:text-[#B7F000]"
                                  >
                                    {formatDisplayDate(session.sessionDate, { weekday: true })}
                                  </button>
                                  <p className="font-mono text-[10px] uppercase tracking-[0.1em] text-[#8B8B93]">
                                    {hasMusic
                                      ? `${session.logs.length} ${session.logs.length === 1 ? 'record' : 'records'} spun`
                                      : 'None · Gym attendance without music'}
                                  </p>
                                </div>

                                {hasMusic && (
                                  <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
                                    {session.logs.map((log) => (
                                      <button
                                        key={log.id}
                                        type="button"
                                        onClick={() => onOpenAlbum(log.album)}
                                        className="group flex items-center gap-3 rounded-[2px] border border-[#F5F5F2]/[0.07] bg-[#090909]/70 p-2 text-left transition-colors hover:border-[#B7F000]/45"
                                      >
                                        <div className="w-11 shrink-0">
                                          <AlbumArtwork
                                            title={log.album.title}
                                            artistName={log.album.artistName}
                                            artworkUrl={log.album.artworkUrl}
                                            releaseGroupId={log.album.musicbrainzReleaseGroupId}
                                            releaseId={log.album.musicbrainzReleaseId}
                                            size="xs"
                                            className="border-0"
                                          />
                                        </div>
                                        <div className="min-w-0 flex-1">
                                          <p className="truncate type-display text-sm font-medium text-[#F5F5F2] group-hover:text-[#B7F000]">
                                            {log.album.title}
                                          </p>
                                          <p className="truncate text-[11px] text-[#A1A1AA]">
                                            {log.album.artistName}
                                          </p>
                                          <p
                                            className={`mt-0.5 font-mono text-[10px] tabular-nums ${
                                              log.isPartial ? 'text-[#B7F000]' : 'text-[#8B8B93]'
                                            }`}
                                          >
                                            {log.isPartial
                                              ? `Partial · ${formatTrackRangeLabel(log.trackCompletions ?? [])}`
                                              : 'Completed'}
                                          </p>
                                        </div>
                                      </button>
                                    ))}
                                  </div>
                                )}
                              </div>
                            </div>

                            <button
                              type="button"
                              onClick={() => onEditDate(session.sessionDate)}
                              className="inline-flex shrink-0 items-center gap-1.5 self-start font-mono text-[11px] text-[#A1A1AA] underline underline-offset-4 hover:text-[#B7F000]"
                            >
                              <Pencil className="h-3 w-3" />
                              <span>Edit</span>
                            </button>
                          </div>
                        </li>
                      );
                    })}
                  </ol>
                </section>
              ))}
            </div>
          ) : (
            /* Grouped By Album - Multiple Listening Sessions under the SAME Album! */
            <div className="grid grid-cols-1 gap-5 xl:grid-cols-2 xl:items-start xl:gap-6">
              {journalByAlbum.map((item) => {
                const isPartialAlbum = item.status === 'in_progress';
                const ringPct = isPartialAlbum
                  ? item.percentComplete ?? 0
                  : item.completedRuns > 0
                    ? 100
                    : 0;
                return (
                  <article
                    key={item.rgId}
                    className={`flex flex-col rounded-[2px] border bg-[#131313] p-5 ${
                      isPartialAlbum ? 'border-[#B7F000]/45' : 'border-[#F5F5F2]/[0.11]'
                    }`}
                  >
                    <div className="flex items-start justify-between gap-4 border-b border-[#F5F5F2]/[0.09] pb-4">
                      <button
                        type="button"
                        onClick={() => onOpenAlbum(item.album)}
                        className="group flex min-w-0 flex-1 items-center gap-4 text-left"
                      >
                        <div className="w-16 shrink-0 xl:w-20">
                          <AlbumArtwork
                            title={item.album.title}
                            artistName={item.album.artistName}
                            artworkUrl={item.album.artworkUrl}
                            releaseGroupId={item.rgId}
                            releaseId={item.album.musicbrainzReleaseId}
                            size="sm"
                            className="crate-shelf-surface border-0"
                          />
                        </div>
                        <div className="min-w-0 flex-1">
                          <p
                            className={`font-mono text-[10px] uppercase tracking-[0.12em] tabular-nums ${
                              isPartialAlbum ? 'text-[#B7F000]' : 'text-[#A1A1AA]'
                            }`}
                          >
                            {isPartialAlbum
                              ? `In progress · ${item.completedCount}${item.totalTracks ? `/${item.totalTracks}` : ' trk'}`
                              : `Completed · ${item.completedRuns} ${item.completedRuns === 1 ? 'listen' : 'listens'}`}
                          </p>
                          <h3 className="mt-1 truncate type-display text-xl font-medium text-[#F5F5F2] group-hover:text-[#B7F000]">
                            {item.album.title}
                          </h3>
                          <p className="truncate text-xs text-[#A1A1AA]">
                            {item.album.artistName}
                            {getReleaseYear(item.album.releaseDate)
                              ? ` · ${getReleaseYear(item.album.releaseDate)}`
                              : ''}
                          </p>
                          <p className="mt-1 font-mono text-[10px] text-[#71717A] tabular-nums">
                            {item.totalSessions} {item.totalSessions === 1 ? 'session' : 'sessions'} logged
                          </p>
                        </div>
                      </button>

                      <VinylProgressRing
                        percent={ringPct}
                        size={48}
                        strokeWidth={3}
                        tone={isPartialAlbum ? 'brass' : 'ivory'}
                        label={
                          isPartialAlbum && item.totalTracks
                            ? `${item.completedCount}/${item.totalTracks}`
                            : `${item.totalSessions}`
                        }
                      />
                    </div>

                    {/* Indented session list for this album */}
                    <ol className="mt-4 space-y-2.5">
                      {item.entries.map((entry, idx) => (
                        <li
                          key={`${entry.sessionDate}-${idx}`}
                          className="flex items-center justify-between gap-3 rounded-[2px] bg-[#090909]/70 px-3 py-2"
                        >
                          <div className="flex min-w-0 items-center gap-2.5">
                            <span
                              className={`h-2 w-2 shrink-0 rounded-full ${
                                entry.isPartial && !entry.completedRunOnDate
                                  ? 'border-[1.5px] border-[#B7F000] bg-[#B7F000]/30'
                                  : 'bg-[#B7F000]'
                              }`}
                              aria-hidden="true"
                            />
                            <button
                              type="button"
                              onClick={() => inspectDateOnCalendar(entry.sessionDate)}
                              className="shrink-0 font-mono text-[11px] font-bold text-[#F5F5F2] tabular-nums hover:text-[#B7F000]"
                            >
                              {formatDisplayDate(entry.sessionDate, { includeYear: true })}
                            </button>
                            <span className="truncate font-mono text-[10px] text-[#A1A1AA] tabular-nums">
                              {entry.trackLabel}
                            </span>
                          </div>
                          <span
                            className={`shrink-0 font-mono text-[9px] uppercase tracking-[0.1em] ${
                              entry.isPartial && !entry.completedRunOnDate
                                ? 'text-[#B7F000]'
                                : 'text-[#D4D4D8]'
                            }`}
                          >
                            {entry.isPartial && !entry.completedRunOnDate
                              ? 'Partial'
                              : entry.isPartial && entry.completedRunOnDate
                                ? 'Finished'
                                : 'Full'}
                          </span>
                        </li>
                      ))}
                    </ol>
                  </article>
                );
              })}
            </div>
          )}
        </div>
      )}
    </div>
  );
};
