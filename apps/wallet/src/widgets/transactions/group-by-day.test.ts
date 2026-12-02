import { describe, expect, it } from 'vitest';
import { dayLabel, groupByDay, timeLabel, updatedLabel } from './groupByDay';

const now = new Date(2026, 11, 2, 14, 5);
const at = (y: number, m: number, d: number, h = 12, min = 0) => new Date(y, m, d, h, min).toISOString();

describe('activity day groups', () => {
  it('names today, yesterday, a day of this year and a day of an earlier year', () => {
    expect(dayLabel(new Date(2026, 11, 2, 0, 1), now)).toBe('Today');
    expect(dayLabel(new Date(2026, 11, 1, 23, 59), now)).toBe('Yesterday');
    expect(dayLabel(new Date(2026, 10, 30), now)).toBe('Mon, 30 Nov');
    expect(dayLabel(new Date(2025, 10, 30), now)).toBe('30 Nov 2025');
  });

  it('groups rows by local day, newest day first, undated rows last', () => {
    const rows = [
      { id: 'a', t: at(2026, 11, 2, 9) },
      { id: 'b', t: null },
      { id: 'c', t: at(2026, 11, 1, 8) },
      { id: 'd', t: at(2026, 11, 2, 13) },
      { id: 'e', t: 'not a date' },
    ];
    const groups = groupByDay(rows, (row) => row.t, now);
    expect(groups.map((group) => group.label)).toEqual(['Today', 'Yesterday', 'Earlier']);
    expect(groups[0].rows.map((row) => row.id)).toEqual(['a', 'd']);
    expect(groups[2].rows.map((row) => row.id)).toEqual(['b', 'e']);
  });

  it('gives relative times under one hour, then the 24 hour clock', () => {
    expect(timeLabel(at(2026, 11, 2, 14, 5), now)).toBe('Just now');
    expect(timeLabel(at(2026, 11, 2, 13, 50), now)).toBe('15 min ago');
    expect(timeLabel(at(2026, 11, 2, 9, 7), now)).toBe('09:07');
    expect(timeLabel(null, now)).toBe('');
    expect(updatedLabel(now.getTime())).toBe('last updated 14:05');
  });
});
