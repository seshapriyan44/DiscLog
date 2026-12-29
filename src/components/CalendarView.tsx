import React, { useEffect, useMemo, useState } from 'react';
import {
  ChevronLeft,
  ChevronRight,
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
import { AlbumArtwork } from './AlbumArtwork.tsx';

interface CalendarViewProps {
  sessions: GymSessionRecord[];
  selectedDate: string;
  onSelectDate: (dateStr: string) => void;
  onEditDate: (dateStr: string) => void;
  onRemoveAlbum: (dateStr: string, albumId: number, rgId: string) => Promise<void>;
  onDeleteSession: (dateStr: string) => Promise<void>;
  onOpenAlbum: (album: AlbumRecord) => void;
}

const WEEKDAY_LABELS = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];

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
    <div className="space-y-10">
      <header className="flex flex-col gap-5 border-b border-[#F0EDE6]/[0.14] pb-7 sm:flex-row sm:items-end sm:justify-between">
        <div>
          <p className="font-mono text-[11px] text-[#9B9991] tabular-nums">
            {monthStats.visits} {monthStats.visits === 1 ? 'visit' : 'visits'}
            <span aria-hidden="true" className="mx-2 text-[#6C6B64]">
              /
            </span>
            {monthStats.musicVisits} music
            <span aria-hidden="true" className="mx-2 text-[#6C6B64]">
              /
            </span>
            {monthStats.noneVisits} None
            <span aria-hidden="true" className="mx-2 text-[#6C6B64]">
              /
            </span>
            {monthStats.albumLogs} album {monthStats.albumLogs === 1 ? 'log' : 'logs'}
          </p>
          <h1 className="mt-2 type-display text-[clamp(2.5rem,6vw,4.5rem)] font-extrabold leading-[0.94] text-[#F0EDE6]">
            Calendar
          </h1>
        </div>

        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={() => setViewYear((y) => y - 1)}
            className="min-h-[40px] border border-[#F0EDE6]/[0.14] px-3 font-mono text-xs text-[#9B9991] transition-colors hover:border-[#F0EDE6]/40 hover:text-[#F0EDE6] tabular-nums"
            aria-label="Previous year"
          >
            {viewYear - 1}
          </button>
          <button
            type="button"
            onClick={jumpToToday}
            className="type-condensed min-h-[40px] border border-[#F0EDE6]/[0.25] bg-[#121210] px-4 text-xs font-bold text-[#F0EDE6] transition-colors hover:border-[#C9F23D] hover:text-[#C9F23D]"
          >
            Today
          </button>
          <button
            type="button"
            onClick={() => setViewYear((y) => y + 1)}
            className="min-h-[40px] border border-[#F0EDE6]/[0.14] px-3 font-mono text-xs text-[#9B9991] transition-colors hover:border-[#F0EDE6]/40 hover:text-[#F0EDE6] tabular-nums"
            aria-label="Next year"
          >
            {viewYear + 1}
          </button>
        </div>
      </header>

      <div className="grid grid-cols-1 gap-10 lg:grid-cols-12 lg:gap-0">
        {/* Editorial Wall-Planner Matrix */}
        <section className="lg:col-span-7 lg:pr-10">
          <div className="mb-5 flex items-center justify-between">
            <h2 className="type-display text-2xl font-bold text-[#F0EDE6] sm:text-3xl">
              {formatMonthTitle(viewYear, viewMonth)}
            </h2>
            <div className="flex items-center gap-1.5">
              <button
                type="button"
                onClick={goPrevMonth}
                className="inline-flex h-[42px] w-[42px] items-center justify-center border border-[#F0EDE6]/[0.16] text-[#9B9991] transition-colors hover:border-[#F0EDE6]/45 hover:text-[#F0EDE6]"
                aria-label="Previous month"
              >
                <ChevronLeft className="h-4 w-4" />
              </button>
              <button
                type="button"
                onClick={goNextMonth}
                className="inline-flex h-[42px] w-[42px] items-center justify-center border border-[#F0EDE6]/[0.16] text-[#9B9991] transition-colors hover:border-[#F0EDE6]/45 hover:text-[#F0EDE6]"
                aria-label="Next month"
              >
                <ChevronRight className="h-4 w-4" />
              </button>
            </div>
          </div>

          <div className="border-t border-l border-[#F0EDE6]/[0.12]">
            <div className="grid grid-cols-7 bg-[#121210]">
              {WEEKDAY_LABELS.map((label) => (
                <div
                  key={label}
                  className="border-b border-r border-[#F0EDE6]/[0.12] py-2.5 text-center font-mono text-[10px] text-[#6C6B64]"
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
                    className={`relative flex aspect-square min-h-[48px] flex-col items-start justify-between border-b border-r border-[#F0EDE6]/[0.12] p-2 text-left transition-colors duration-150 sm:p-2.5 ${
                      !cell.inMonth
                        ? 'text-[#3A3934] hover:bg-[#121210]'
                        : isSelected
                          ? 'bg-[#1A1A17] text-[#F0EDE6] ring-2 ring-inset ring-[#F0EDE6]'
                          : 'text-[#C8C5BC] hover:bg-[#141412]'
                    }`}
                  >
                    <span
                      className={`font-mono text-xs tabular-nums ${
                        isToday ? 'font-bold text-[#C9F23D]' : ''
                      }`}
                    >
                      {cell.day}
                    </span>

                    <span className="flex w-full items-center justify-between gap-1">
                      {hasMusic ? (
                        <>
                          <span
                            className="h-[4px] flex-1 bg-[#C9F23D]"
                            aria-hidden="true"
                          />
                          {session!.logs.length > 1 && (
                            <span className="hidden font-mono text-[9px] leading-none text-[#C9F23D] tabular-nums sm:inline">
                              {session!.logs.length}
                            </span>
                          )}
                        </>
                      ) : isNone ? (
                        <span
                          className="h-[4px] w-full bg-[#6C6B64]"
                          aria-hidden="true"
                        />
                      ) : null}
                    </span>
                  </button>
                );
              })}
            </div>
          </div>

          <div className="mt-4 flex flex-wrap items-center gap-6 font-mono text-[11px] text-[#9B9991]">
            <span className="inline-flex items-center gap-2">
              <span className="h-[4px] w-5 bg-[#C9F23D]" aria-hidden="true" />
              <span>Music session</span>
            </span>
            <span className="inline-flex items-center gap-2">
              <span className="h-[4px] w-5 bg-[#6C6B64]" aria-hidden="true" />
              <span>None session</span>
            </span>
            <span className="inline-flex items-center gap-2">
              <span
                className="h-[4px] w-5 border border-[#F0EDE6]/20"
                aria-hidden="true"
              />
              <span>No visit</span>
            </span>
          </div>
        </section>

        {/* Selected Date Listening Ledger */}
        <section className="lg:col-span-5 lg:border-l lg:border-[#F0EDE6]/[0.12] lg:pl-10">
          <div key={selectedDate} className="day-select-in">
            <p className="font-mono text-[11px] text-[#6C6B64] tabular-nums">{selectedDate}</p>
            <h3 className="mt-1.5 type-display text-3xl font-extrabold leading-tight text-[#F0EDE6]">
              {formatDisplayDate(selectedDate, { weekday: true })}
            </h3>

            {!selectedSession ? (
              <div className="mt-6 border-t border-[#F0EDE6]/[0.12] pt-6">
                <p className="text-sm text-[#9B9991]">No gym visit recorded on this date.</p>
                <button
                  type="button"
                  onClick={() => onEditDate(selectedDate)}
                  className="type-condensed mt-6 inline-flex min-h-[48px] w-full items-center justify-center gap-2 bg-[#C9F23D] px-5 text-sm font-bold text-[#0B0B0A] transition-colors hover:bg-[#D8FA5E]"
                >
                  <Plus className="h-4 w-4" strokeWidth={2.5} />
                  <span>Log gym visit</span>
                </button>
              </div>
            ) : (
              <div className="mt-6 space-y-6 border-t border-[#F0EDE6]/[0.12] pt-6">
                <div className="flex items-center justify-between gap-3">
                  <div>
                    <p className="font-mono text-[10px] text-[#6C6B64]">Attendance</p>
                    <p className="mt-1 text-sm font-semibold">
                      {selectedSession.logs.length > 0 ? (
                        <span className="text-[#C9F23D]">
                          Attended · {selectedSession.logs.length}{' '}
                          {selectedSession.logs.length === 1 ? 'album' : 'albums'}
                        </span>
                      ) : (
                        <span className="inline-flex items-center gap-1.5 text-[#F0EDE6]">
                          <VolumeX className="h-4 w-4 text-[#9B9991]" />
                          <span>Attended · None (no music)</span>
                        </span>
                      )}
                    </p>
                  </div>
                  {selectedSession.pendingSync && (
                    <span className="font-mono text-[11px] text-amber-300">Pending sync</span>
                  )}
                </div>

                {selectedSession.logs.length > 0 && (
                  <ul className="divide-y divide-[#F0EDE6]/[0.08] border-y border-[#F0EDE6]/[0.12]">
                    {selectedSession.logs.map((log, idx) => {
                      const key = `${selectedDate}:${log.album.musicbrainzReleaseGroupId}`;
                      const isRemoving = removingKey === key;
                      return (
                        <li
                          key={log.id}
                          className="flex items-center justify-between gap-3 py-3.5"
                        >
                          <button
                            type="button"
                            onClick={() => onOpenAlbum(log.album)}
                            className="group flex min-w-0 flex-1 items-center gap-3.5 text-left"
                          >
                            <span className="w-5 font-mono text-[11px] text-[#6C6B64] tabular-nums">
                              {String(idx + 1).padStart(2, '0')}
                            </span>
                            <div className="w-12 shrink-0">
                              <AlbumArtwork
                                title={log.album.title}
                                artistName={log.album.artistName}
                                artworkUrl={log.album.artworkUrl}
                                releaseGroupId={log.album.musicbrainzReleaseGroupId}
                                releaseId={log.album.musicbrainzReleaseId}
                                size="sm"
                              />
                            </div>
                            <div className="min-w-0">
                              <p className="truncate font-display text-sm font-bold text-[#F0EDE6] transition-colors group-hover:text-[#C9F23D]">
                                {log.album.title}
                              </p>
                              <p className="truncate text-xs text-[#9B9991]">
                                {log.album.artistName}
                                {getReleaseYear(log.album.releaseDate)
                                  ? ` · ${getReleaseYear(log.album.releaseDate)}`
                                  : ''}
                              </p>
                              {log.isPartial ? (() => {
                                const prog = computeAlbumProgress(
                                  log.album.musicbrainzReleaseGroupId,
                                  sessions,
                                  { knownTrackCount: log.totalTracksSnapshot ?? log.album.trackCount },
                                );
                                const entry = prog.sessions.find(
                                  (e) => e.sessionDate === selectedDate && e.isPartial,
                                );
                                const completedToday = Boolean(entry?.completedRunOnDate);
                                return (
                                  <p className="mt-1 font-mono text-[10px] text-[#C9F23D] tabular-nums">
                                    {formatTrackRangeLabel(log.trackCompletions ?? [])} ·{' '}
                                    {completedToday ? 'Completed' : 'In progress'}
                                  </p>
                                );
                              })() : (
                                <p className="mt-1 font-mono text-[10px] text-[#6C6B64]">
                                  Full album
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
                            className="inline-flex h-9 w-9 shrink-0 items-center justify-center text-[#6C6B64] transition-colors hover:text-[#F0EDE6] disabled:opacity-50"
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
                    className="type-condensed inline-flex min-h-[44px] flex-1 items-center justify-center gap-2 border border-[#F0EDE6]/[0.25] bg-[#121210] px-4 text-sm font-bold text-[#F0EDE6] transition-colors hover:border-[#C9F23D] hover:text-[#C9F23D]"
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
                        className="type-condensed inline-flex min-h-[44px] items-center gap-1.5 bg-red-600 px-3.5 text-xs font-bold text-white hover:bg-red-700 disabled:opacity-60"
                      >
                        {deleting && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
                        <span>Delete</span>
                      </button>
                      <button
                        type="button"
                        onClick={() => setConfirmDelete(false)}
                        className="type-condensed inline-flex min-h-[44px] items-center border border-[#F0EDE6]/[0.16] px-3 text-xs text-[#9B9991]"
                      >
                        Cancel
                      </button>
                    </div>
                  ) : (
                    <button
                      type="button"
                      onClick={() => setConfirmDelete(true)}
                      className="inline-flex min-h-[44px] min-w-[44px] items-center justify-center border border-[#F0EDE6]/[0.14] text-[#9B9991] transition-colors hover:border-red-500/50 hover:text-red-300"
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
    </div>
  );
};
