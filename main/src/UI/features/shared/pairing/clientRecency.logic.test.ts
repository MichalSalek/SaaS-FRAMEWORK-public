import { describe, expect, it } from 'vitest';
import {
  daysSinceVisit,
  formatVisitAgo,
  isLongAbsence,
  noVisitWithinWindow,
  orderPairsByAbsence,
} from './clientRecency.logic';

const now = new Date('2026-12-09T12:00:00Z');
const pair = (id: string, last_visit_at: string | null, inactive = false) => ({
  id,
  counterpart_inactive: inactive,
  last_visit_at,
});

describe('client recency', () => {
  it('counts whole days and marks only more than six weeks as a long absence', () => {
    expect(daysSinceVisit('2026-10-28T12:00:00Z', now)).toBe(42);
    expect(isLongAbsence(42)).toBe(false);
    expect(isLongAbsence(43)).toBe(true);
    expect(daysSinceVisit(null, now)).toBeNull();
    expect(isLongAbsence(null)).toBe(false);
  });
  it('says the time in days, weeks, then months', () => {
    expect(formatVisitAgo(3, 'pl')).toBe('3\u00a0dni temu');
    expect(formatVisitAgo(21, 'pl')).toBe('3\u00a0tygodnie temu');
    expect(formatVisitAgo(75, 'pl')).toBe('2\u00a0miesiące temu');
    expect(formatVisitAgo(21, 'de')).toBe('vor 3\u00a0Wochen');
  });
  it('puts the longest away first, undated after dated, inactive last', () => {
    const ordered = orderPairsByAbsence([
      pair('dead', '2026-01-01T00:00:00Z', true),
      pair('none', null),
      pair('recent', '2026-12-01T00:00:00Z'),
      pair('long', '2026-09-20T00:00:00Z'),
    ]);
    expect(ordered.map(p => p.id)).toEqual(['long', 'recent', 'none', 'dead']);
  });
  it('on Pro puts a client connected before the window with no visit inside it first (owner)', () => {
    const old = { ...pair('old', null), paired_at: '2026-06-01T00:00:00Z' };
    const fresh = { ...pair('fresh', null), paired_at: '2026-11-20T00:00:00Z' };
    expect(noVisitWithinWindow(old, 90, now)).toBe(true);
    expect(noVisitWithinWindow(fresh, 90, now)).toBe(false);
    expect(noVisitWithinWindow(old, null, now)).toBe(false);
    const ordered = orderPairsByAbsence(
      [fresh, pair('long', '2026-09-20T00:00:00Z'), old],
      90,
      now
    );
    expect(ordered.map(p => p.id)).toEqual(['old', 'long', 'fresh']);
  });
});
