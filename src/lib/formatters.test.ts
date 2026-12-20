import { describe, expect, it } from 'vitest';
import { localISODate, localISOMonth } from './formatters';

describe('localISODate / localISOMonth', () => {
  // B6 regression: at 00:30 IST the UTC day is still yesterday, so a plain
  // toISOString().slice(0, 10) showed the wrong date for every IST user.
  it('returns the local calendar date at 00:30 local time', () => {
    const at0030 = new Date(2026, 2, 10, 0, 30, 0, 0); // 10 Mar 2026, 00:30 local
    expect(localISODate(at0030)).toBe('2026-03-10');
    expect(localISOMonth(at0030)).toBe('2026-03');
  });

  it('diverges from the UTC date only when the zone is east of UTC past 00:30', () => {
    const at0030 = new Date(2026, 2, 10, 0, 30, 0, 0);
    const utcDate = at0030.toISOString().slice(0, 10);
    if (-at0030.getTimezoneOffset() > 30) {
      // East-of-UTC zone (e.g. IST +05:30): UTC still reports 9 Mar.
      expect(utcDate).toBe('2026-03-09');
      expect(localISODate(at0030)).not.toBe(utcDate);
    } else {
      // UTC or west: both expressions agree, helper must too.
      expect(localISODate(at0030)).toBe(utcDate);
    }
  });

  it('pads month and day components', () => {
    expect(localISODate(new Date(2026, 0, 5))).toBe('2026-01-05');
    expect(localISOMonth(new Date(2026, 11, 31, 23, 59))).toBe('2026-12');
  });
});
