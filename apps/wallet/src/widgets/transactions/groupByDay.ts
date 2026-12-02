/** Day groups and time labels of the Activity list (local time). */

const WEEKDAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'] as const;
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'] as const;

function dayStart(date: Date): number {
  return new Date(date.getFullYear(), date.getMonth(), date.getDate()).getTime();
}

function parse(timestamp: string | null | undefined): Date | null {
  if (!timestamp) return null;
  const date = new Date(timestamp);
  return Number.isNaN(date.getTime()) ? null : date;
}

/** "Today", "Yesterday", "Mon, 30 Nov" within this year, else "30 Nov 2025". */
export function dayLabel(date: Date, now: Date): string {
  const days = Math.round((dayStart(now) - dayStart(date)) / 86_400_000);
  if (days === 0) return 'Today';
  if (days === 1) return 'Yesterday';
  if (date.getFullYear() === now.getFullYear())
    return `${WEEKDAYS[date.getDay()]}, ${date.getDate()} ${MONTHS[date.getMonth()]}`;
  return `${date.getDate()} ${MONTHS[date.getMonth()]} ${date.getFullYear()}`;
}

function clock(date: Date): string {
  return `${String(date.getHours()).padStart(2, '0')}:${String(date.getMinutes()).padStart(2, '0')}`;
}

/** Relative under one hour ("Just now", "12 min ago"), then the 24 h clock. */
export function timeLabel(timestamp: string | null | undefined, now: Date): string {
  const date = parse(timestamp);
  if (!date) return '';
  const minutes = Math.floor((now.getTime() - date.getTime()) / 60_000);
  if (minutes >= 0 && minutes < 1) return 'Just now';
  if (minutes >= 1 && minutes < 60) return `${minutes} min ago`;
  return clock(date);
}

/** "last updated 14:05". */
export function updatedLabel(time: number): string {
  return `last updated ${clock(new Date(time))}`;
}

export interface DayGroup<T> {
  key: string;
  label: string;
  rows: T[];
}

/**
 * Groups rows by local day, keeping their order (newest first as read). Rows without a readable time go to a last
 * group "Earlier".
 */
export function groupByDay<T>(rows: readonly T[], timestampOf: (row: T) => string | null | undefined, now: Date): DayGroup<T>[] {
  const groups: DayGroup<T>[] = [];
  const byKey = new Map<string, DayGroup<T>>();
  let undated: DayGroup<T> | null = null;
  for (const row of rows) {
    const date = parse(timestampOf(row));
    if (!date) {
      undated ??= { key: 'undated', label: 'Earlier', rows: [] };
      undated.rows.push(row);
      continue;
    }
    const key = String(dayStart(date));
    let group = byKey.get(key);
    if (!group) {
      group = { key, label: dayLabel(date, now), rows: [] };
      byKey.set(key, group);
      groups.push(group);
    }
    group.rows.push(row);
  }
  groups.sort((a, b) => Number(b.key) - Number(a.key));
  if (undated) groups.push(undated);
  return groups;
}
