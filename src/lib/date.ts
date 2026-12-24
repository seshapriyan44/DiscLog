/**
 * Pure local-calendar date utilities for DiscLog.
 *
 * All dates in DiscLog are represented as YYYY-MM-DD strings corresponding to
 * the user's local calendar date. We NEVER pass 'YYYY-MM-DD' directly to
 * `new Date('YYYY-MM-DD')` because ECMAScript parses that as UTC midnight and
 * shifts dates backward in negative UTC offsets.
 */

const DATE_RE = /^(\d{4})-(\d{2})-(\d{2})$/;

export function isValidDateStr(dateStr: string): boolean {
  const match = DATE_RE.exec(dateStr);
  if (!match) return false;
  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  if (month < 1 || month > 12 || day < 1 || day > 31) return false;
  const probe = new Date(Date.UTC(year, month - 1, day, 12, 0, 0));
  return (
    probe.getUTCFullYear() === year &&
    probe.getUTCMonth() === month - 1 &&
    probe.getUTCDate() === day
  );
}

export function parseDateParts(dateStr: string): { year: number; month: number; day: number } {
  const match = DATE_RE.exec(dateStr);
  if (!match) {
    throw new Error(`Invalid date string: ${dateStr}`);
  }
  return {
    year: Number(match[1]),
    month: Number(match[2]),
    day: Number(match[3]),
  };
}

export function formatDateParts(year: number, month: number, day: number): string {
  const y = String(year).padStart(4, '0');
  const m = String(month).padStart(2, '0');
  const d = String(day).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

export function getTodayLocalDateStr(now: Date = new Date()): string {
  return formatDateParts(now.getFullYear(), now.getMonth() + 1, now.getDate());
}

export function addDaysToDateStr(dateStr: string, deltaDays: number): string {
  const { year, month, day } = parseDateParts(dateStr);
  const utcMidday = new Date(Date.UTC(year, month - 1, day, 12, 0, 0));
  utcMidday.setUTCDate(utcMidday.getUTCDate() + deltaDays);
  return formatDateParts(
    utcMidday.getUTCFullYear(),
    utcMidday.getUTCMonth() + 1,
    utcMidday.getUTCDate(),
  );
}

export function diffDays(a: string, b: string): number {
  const pa = parseDateParts(a);
  const pb = parseDateParts(b);
  const ta = Date.UTC(pa.year, pa.month - 1, pa.day, 12, 0, 0);
  const tb = Date.UTC(pb.year, pb.month - 1, pb.day, 12, 0, 0);
  return Math.round((ta - tb) / 86_400_000);
}

export function getDaysInMonth(year: number, month: number): number {
  return new Date(Date.UTC(year, month, 0, 12, 0, 0)).getUTCDate();
}

/** Monday = 0, Tuesday = 1, ..., Sunday = 6 */
export function getWeekdayMonFirst(year: number, month: number, day: number): number {
  const jsDay = new Date(Date.UTC(year, month - 1, day, 12, 0, 0)).getUTCDay();
  return (jsDay + 6) % 7;
}

export function getMonthKey(dateStr: string): string {
  return dateStr.slice(0, 7); // YYYY-MM
}

export function getYearKey(dateStr: string): string {
  return dateStr.slice(0, 4); // YYYY
}

const MONTH_NAMES = [
  'January',
  'February',
  'March',
  'April',
  'May',
  'June',
  'July',
  'August',
  'September',
  'October',
  'November',
  'December',
];

const SHORT_MONTH_NAMES = [
  'Jan',
  'Feb',
  'Mar',
  'Apr',
  'May',
  'Jun',
  'Jul',
  'Aug',
  'Sep',
  'Oct',
  'Nov',
  'Dec',
];

export function formatMonthTitle(year: number, month: number): string {
  return `${MONTH_NAMES[month - 1] ?? ''} ${year}`;
}

export function formatMonthKeyShort(monthKey: string): string {
  const [yStr, mStr] = monthKey.split('-');
  const m = Number(mStr);
  return `${SHORT_MONTH_NAMES[m - 1] ?? mStr} ${yStr}`;
}

export function formatMonthKeyLong(monthKey: string): string {
  const [yStr, mStr] = monthKey.split('-');
  const m = Number(mStr);
  return `${MONTH_NAMES[m - 1] ?? mStr} ${yStr}`;
}

export function formatDisplayDate(
  dateStr: string,
  options: { includeYear?: boolean; weekday?: boolean } = {},
): string {
  const { year, month, day } = parseDateParts(dateStr);
  const localNoon = new Date(year, month - 1, day, 12, 0, 0);
  const fmtOptions: Intl.DateTimeFormatOptions = {
    month: 'short',
    day: 'numeric',
  };
  if (options.includeYear !== false) {
    fmtOptions.year = 'numeric';
  }
  if (options.weekday) {
    fmtOptions.weekday = 'short';
  }
  return localNoon.toLocaleDateString(undefined, fmtOptions);
}

export function formatRelativeDate(dateStr: string, todayStr: string = getTodayLocalDateStr()): string {
  const delta = diffDays(dateStr, todayStr);
  if (delta === 0) return 'Today';
  if (delta === -1) return 'Yesterday';
  if (delta === 1) return 'Tomorrow';
  const sameYear = getYearKey(dateStr) === getYearKey(todayStr);
  return formatDisplayDate(dateStr, { includeYear: !sameYear });
}

export function getReleaseYear(releaseDate: string | null | undefined): string {
  if (!releaseDate) return '';
  const match = /^(\d{4})/.exec(releaseDate);
  return match ? match[1] : '';
}

export function buildMonthGrid(year: number, month: number): Array<{ dateStr: string; day: number; inMonth: boolean }> {
  const firstWeekday = getWeekdayMonFirst(year, month, 1);
  const daysInMonth = getDaysInMonth(year, month);

  const prevMonth = month === 1 ? 12 : month - 1;
  const prevYear = month === 1 ? year - 1 : year;
  const daysInPrevMonth = getDaysInMonth(prevYear, prevMonth);

  const cells: Array<{ dateStr: string; day: number; inMonth: boolean }> = [];

  for (let i = firstWeekday - 1; i >= 0; i--) {
    const day = daysInPrevMonth - i;
    cells.push({
      dateStr: formatDateParts(prevYear, prevMonth, day),
      day,
      inMonth: false,
    });
  }

  for (let day = 1; day <= daysInMonth; day++) {
    cells.push({
      dateStr: formatDateParts(year, month, day),
      day,
      inMonth: true,
    });
  }

  const nextMonth = month === 12 ? 1 : month + 1;
  const nextYear = month === 12 ? year + 1 : year;
  const remainder = cells.length % 7;
  if (remainder !== 0) {
    const needed = 7 - remainder;
    for (let day = 1; day <= needed; day++) {
      cells.push({
        dateStr: formatDateParts(nextYear, nextMonth, day),
        day,
        inMonth: false,
      });
    }
  }

  return cells;
}
