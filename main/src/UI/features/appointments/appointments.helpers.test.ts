import { describe, expect, it } from 'vitest';
import type { AppointmentDto } from '@kernel/models/appointment/appointment.dto';
import {
  composeStartsAt,
  dayKeyOfInstant,
  minutesOfDayOf,
  parseYmdKey,
  shiftMonth,
  zonedTimeToInstant,
} from './appointments.zone.helpers';
import {
  buildDaySlots,
  buildMonthGrid,
  countDay,
  defaultRequestStart,
  dayRange,
  groupAppointmentsByDay,
  groupDaySlots,
  minutesToTimeValue,
  monthGridRange,
  slotIndexForMinutes,
  snapUp,
  stepMinutes,
  timeValueToMinutes,
} from './appointments.calendar.helpers';
import {
  findOverlaps,
  getAppointmentActions,
} from './appointments.rules.helpers';
import {
  capitalizeFirst,
  formatDayHeading,
  formatMonthTitle,
  formatTime,
  weekdayLabels,
} from './appointments.format.helpers';

const TZ = 'Europe/Warsaw';

const visit = (over: Partial<AppointmentDto> = {}): AppointmentDto => ({
  id: 'a1',
  stylist_account_id: 's1',
  client_user_id: null,
  my_side: 'STYLIST',
  counterpart: null,
  is_guest: true,
  guest_name: null,
  starts_at: '2026-12-09T09:00:00.000Z',
  duration_minutes: 60,
  note: null,
  session_id: null,
  status: 'CONFIRMED',
  proposed_by: 'STYLIST',
  cancelled_by: null,
  revision: 1,
  awaiting_me: false,
  pair_active: false,
  created_at: '2026-12-01T09:00:00.000Z',
  updated_at: '2026-12-01T09:00:00.000Z',
  ...over,
});

describe('zonedTimeToInstant (Europe/Warsaw)', () => {
  const at = (y: number, m: number, d: number, h: number, min: number) =>
    zonedTimeToInstant(
      { year: y, month: m, day: d, hour: h, minute: min },
      TZ
    ).toISOString();

  it('uses +1 h in winter and +2 h in summer', () => {
    expect(at(2026, 12, 9, 10, 0)).toBe('2026-12-09T09:00:00.000Z');
    expect(at(2026, 7, 1, 10, 0)).toBe('2026-07-01T08:00:00.000Z');
  });

  it('moves a time inside the spring-forward gap to the instant after it', () => {
    // 2026-03-29 02:30 does not exist in Warsaw (02:00 jumps to 03:00).
    expect(at(2026, 3, 29, 2, 30)).toBe('2026-03-29T01:30:00.000Z');
    expect(at(2026, 3, 29, 1, 59)).toBe('2026-03-29T00:59:00.000Z');
    expect(at(2026, 3, 29, 3, 0)).toBe('2026-03-29T01:00:00.000Z');
  });

  it('takes the earlier of the two instants for a repeated local time', () => {
    // 2026-10-25 02:30 happens twice (CEST then CET).
    expect(at(2026, 10, 25, 2, 30)).toBe('2026-10-25T00:30:00.000Z');
    expect(at(2026, 10, 25, 3, 0)).toBe('2026-10-25T02:00:00.000Z');
  });

  it('round-trips through the zone readers', () => {
    const iso = composeStartsAt('2026-10-25', 9 * 60 + 5, TZ);
    expect(iso).toBe('2026-10-25T08:05:00.000Z');
    expect(dayKeyOfInstant(iso ?? '', TZ)).toBe('2026-10-25');
    expect(minutesOfDayOf(iso ?? '', TZ)).toBe(9 * 60 + 5);
  });

  it('refuses an impossible day key', () => {
    expect(composeStartsAt('2026-02-30', 600, TZ)).toBeNull();
    expect(parseYmdKey('2026-13-01')).toBeNull();
    expect(parseYmdKey('nope')).toBeNull();
  });
});

describe('Warsaw day grouping across DST', () => {
  it('puts a 23:30 local visit on its own day, not the UTC day', () => {
    const lateWinter = visit({
      id: 'late',
      starts_at: '2026-12-09T22:30:00.000Z',
    });
    const early = visit({ id: 'early', starts_at: '2026-12-09T23:30:00.000Z' });
    const groups = groupAppointmentsByDay([early, lateWinter], TZ);
    expect([...groups.keys()]).toEqual(['2026-12-09', '2026-12-10']);
    expect(groups.get('2026-12-09')?.map(a => a.id)).toEqual(['late']);
    expect(groups.get('2026-12-10')?.map(a => a.id)).toEqual(['early']);
  });

  it('keeps a summer 00:30 visit on the right local day', () => {
    // 2026-07-01T22:30Z is 2026-07-02 00:30 in CEST.
    const groups = groupAppointmentsByDay(
      [visit({ starts_at: '2026-07-01T22:30:00.000Z' })],
      TZ
    );
    expect([...groups.keys()]).toEqual(['2026-07-02']);
  });

  it('measures the transition days as 23 h and 25 h', () => {
    const hours = (key: string) => {
      const ymd = parseYmdKey(key);
      if (ymd === null) {
        throw new Error('bad key');
      }
      const r = dayRange(ymd, TZ);
      return (Date.parse(r.to) - Date.parse(r.from)) / 3_600_000;
    };
    expect(hours('2026-03-29')).toBe(23);
    expect(hours('2026-10-25')).toBe(25);
    expect(hours('2026-12-09')).toBe(24);
  });

  it('sorts a day by start and counts only confirmed and pending', () => {
    const groups = groupAppointmentsByDay(
      [
        visit({ id: 'b', starts_at: '2026-12-09T10:00:00.000Z' }),
        visit({
          id: 'a',
          starts_at: '2026-12-09T08:00:00.000Z',
          status: 'PENDING',
        }),
        visit({
          id: 'c',
          starts_at: '2026-12-09T11:00:00.000Z',
          status: 'CANCELLED',
        }),
        visit({
          id: 'd',
          starts_at: '2026-12-09T12:00:00.000Z',
          status: 'DECLINED',
        }),
      ],
      TZ
    );
    const day = groups.get('2026-12-09') ?? [];
    expect(day.map(a => a.id)).toEqual(['a', 'b', 'c', 'd']);
    expect(countDay(day)).toEqual({ confirmed: 1, pending: 1, total: 2 });
  });
});

describe('month grid', () => {
  it('starts on Monday and pads with the neighbouring months', () => {
    const grid = buildMonthGrid({ year: 2026, month: 12 });
    // 1 Dec 2026 is a Tuesday: the first row opens on Monday 30 Nov.
    expect(grid[0]?.[0]?.key).toBe('2026-11-30');
    expect(grid[0]?.[0]?.inMonth).toBe(false);
    expect(grid[0]?.[1]?.key).toBe('2026-12-01');
    expect(grid[0]?.[1]?.inMonth).toBe(true);
    expect(grid.at(-1)?.at(-1)?.key).toBe('2027-01-03');
    expect(grid.every(week => week.length === 7)).toBe(true);
  });

  it('uses 4 rows when February fits exactly and never more than 6', () => {
    expect(buildMonthGrid({ year: 2027, month: 2 })).toHaveLength(4);
    for (let month = 1; month <= 12; month += 1) {
      const rows = buildMonthGrid({ year: 2026, month }).length;
      expect(rows).toBeGreaterThanOrEqual(4);
      expect(rows).toBeLessThanOrEqual(6);
    }
  });

  it('asks for a window that covers the grid and stays inside 62 days', () => {
    for (let month = 1; month <= 12; month += 1) {
      const range = monthGridRange(buildMonthGrid({ year: 2026, month }), TZ);
      const days = (Date.parse(range.to) - Date.parse(range.from)) / 86_400_000;
      expect(days).toBeLessThanOrEqual(43);
      expect(days).toBeGreaterThanOrEqual(28);
    }
    // March 2026 holds the DST jump; the window still starts and ends at local midnights.
    const march = monthGridRange(buildMonthGrid({ year: 2026, month: 3 }), TZ);
    expect(minutesOfDayOf(march.from, TZ)).toBe(0);
    expect(minutesOfDayOf(march.to, TZ)).toBe(0);
  });

  it('shifts months across a year boundary', () => {
    expect(shiftMonth({ year: 2026, month: 12 }, 1)).toEqual({
      year: 2027,
      month: 1,
    });
    expect(shiftMonth({ year: 2026, month: 1 }, -1)).toEqual({
      year: 2025,
      month: 12,
    });
    expect(shiftMonth({ year: 2026, month: 5 }, 0)).toEqual({
      year: 2026,
      month: 5,
    });
  });
});

describe('day slots', () => {
  it('lists 28 half-hour slots from 07:00 to 20:30 by default', () => {
    const slots = buildDaySlots([], TZ);
    expect(slots).toHaveLength(28);
    expect(slots[0]?.minutes).toBe(7 * 60);
    expect(slots.at(-1)?.minutes).toBe(20 * 60 + 30);
  });

  it('puts a visit into the slot of its start and marks the slots it still covers', () => {
    // 10:15 Warsaw winter = 09:15Z, 90 minutes: covers 10:30 and 11:00.
    const slots = buildDaySlots(
      [visit({ starts_at: '2026-12-09T09:15:00.000Z', duration_minutes: 90 })],
      TZ
    );
    const at = (m: number) => slots.find(s => s.minutes === m);
    expect(at(10 * 60)?.appointments).toHaveLength(1);
    expect(at(10 * 60 + 30)?.continued).toHaveLength(1);
    expect(at(11 * 60)?.continued).toHaveLength(1);
    // 10:15 + 90 min = 11:45, so the 11:30 slot is still covered and 12:00 is free.
    expect(at(11 * 60 + 30)?.continued).toHaveLength(1);
    expect(at(12 * 60)?.continued).toHaveLength(0);
  });

  it('draws a long visit once: covered slots merge into one run, free slots stay their own', () => {
    // 10:00 Warsaw winter = 09:00Z, 120 minutes: covers 10:30, 11:00 and 11:30.
    const groups = groupDaySlots(
      buildDaySlots(
        [
          visit({
            starts_at: '2026-12-09T09:00:00.000Z',
            duration_minutes: 120,
          }),
        ],
        TZ
      )
    );
    const covered = groups.filter(g => g.covered);
    expect(covered).toHaveLength(1);
    expect(covered[0]?.slots.map(s => s.minutes)).toEqual([
      10 * 60 + 30,
      11 * 60,
      11 * 60 + 30,
    ]);
    expect(
      groups.filter(g => !g.covered).every(g => g.slots.length === 1)
    ).toBe(true);
    expect(groups.flatMap(g => g.slots)).toHaveLength(28);
  });

  it('splits a covered run when the set of running visits changes', () => {
    // A 10:00 visit of 90 min (to 11:30) and a 10:30 visit of 120 min (to 12:30).
    const slots = buildDaySlots(
      [
        visit({
          id: 'a',
          starts_at: '2026-12-09T09:00:00.000Z',
          duration_minutes: 90,
        }),
        visit({
          id: 'b',
          starts_at: '2026-12-09T09:30:00.000Z',
          duration_minutes: 120,
        }),
      ],
      TZ
    );
    const covered = groupDaySlots(slots).filter(g => g.covered);
    // 11:00 is covered by both visits, 11:30 and 12:00 only by the second one.
    expect(covered.map(g => g.slots.map(s => s.minutes))).toEqual([
      [11 * 60],
      [11 * 60 + 30, 12 * 60],
    ]);
  });

  it('widens the grid for an early or late visit and skips cancelled ones', () => {
    const slots = buildDaySlots(
      [
        visit({ id: 'e', starts_at: '2026-12-09T05:30:00.000Z' }), // 06:30
        visit({ id: 'l', starts_at: '2026-12-09T20:40:00.000Z' }), // 21:40
        visit({
          id: 'x',
          starts_at: '2026-12-09T08:00:00.000Z',
          status: 'CANCELLED',
        }),
      ],
      TZ
    );
    expect(slots[0]?.minutes).toBe(6 * 60 + 30);
    expect(slots.at(-1)?.minutes).toBe(21 * 60 + 30);
    expect(
      slots
        .flatMap(s => s.appointments)
        .map(a => a.id)
        .sort()
    ).toEqual(['e', 'l']);
  });

  it('scrolls to the slot of "now", clamped into the grid', () => {
    const slots = buildDaySlots([], TZ);
    expect(slotIndexForMinutes(slots, 9 * 60 + 10)).toBe(4);
    expect(slotIndexForMinutes(slots, 2 * 60)).toBe(0);
    expect(slotIndexForMinutes(slots, 23 * 60)).toBe(slots.length - 1);
  });
});

describe('defaultRequestStart', () => {
  it('opens tomorrow at 10:00 in the calendar zone, not the UTC day', () => {
    // 23:30 Warsaw on 9 Dec is still the 9th there, though 22:30Z.
    expect(
      defaultRequestStart(new Date('2026-12-09T22:30:00.000Z'), TZ)
    ).toEqual({
      dayKey: '2026-12-10',
      minutes: 600,
    });
    // 00:30 Warsaw on 10 Dec (23:30Z on the 9th) already counts as the 10th.
    expect(
      defaultRequestStart(new Date('2026-12-09T23:30:00.000Z'), TZ).dayKey
    ).toBe('2026-12-11');
  });
});

describe('time stepping (5 minutes)', () => {
  it('moves by 5 and snaps an off-grid time to the grid first', () => {
    expect(stepMinutes(600, 1)).toBe(605);
    expect(stepMinutes(600, -1)).toBe(595);
    expect(stepMinutes(603, 1)).toBe(605);
    expect(stepMinutes(603, -1)).toBe(600);
  });

  it('stays inside the day', () => {
    expect(stepMinutes(0, -1)).toBe(0);
    expect(stepMinutes(23 * 60 + 55, 1)).toBe(23 * 60 + 55);
  });

  it('rounds "now" up to the next 5 minutes', () => {
    expect(snapUp(601)).toBe(605);
    expect(snapUp(605)).toBe(605);
    expect(snapUp(23 * 60 + 58)).toBe(23 * 60 + 55);
  });

  it('converts to and from a native time value', () => {
    expect(minutesToTimeValue(9 * 60 + 5)).toBe('09:05');
    expect(timeValueToMinutes('09:05')).toBe(545);
    expect(timeValueToMinutes('')).toBeNull();
    expect(timeValueToMinutes('24:00')).toBeNull();
  });
});

describe('overlap (kernel rule)', () => {
  const existing = [
    visit({
      id: 'one',
      starts_at: '2026-12-09T09:00:00.000Z',
      duration_minutes: 60,
    }),
    visit({
      id: 'pending',
      starts_at: '2026-12-09T09:00:00.000Z',
      status: 'PENDING',
    }),
  ];

  it('warns about a confirmed visit that overlaps, never about a pending one', () => {
    const found = findOverlaps('2026-12-09T09:30:00.000Z', 60, existing);
    expect(found.map(f => f.id)).toEqual(['one']);
  });

  it('treats a visit that ends exactly at the start as free', () => {
    expect(findOverlaps('2026-12-09T10:00:00.000Z', 30, existing)).toEqual([]);
  });

  it('ignores the visit being moved', () => {
    expect(
      findOverlaps('2026-12-09T09:00:00.000Z', 60, existing, 'one')
    ).toEqual([]);
  });
});

describe('getAppointmentActions', () => {
  const now = new Date('2026-12-08T09:00:00.000Z');

  it('lets the stylist cancel or move her own guest visit and nothing else', () => {
    expect(getAppointmentActions(visit(), now)).toEqual({
      confirm: false,
      decline: false,
      cancel: true,
      propose: true,
    });
  });

  it('lets the stylist confirm, decline or book another time for a client request', () => {
    const request = visit({
      is_guest: false,
      client_user_id: 'c1',
      status: 'PENDING',
      proposed_by: 'CLIENT',
      awaiting_me: true,
      pair_active: true,
    });
    expect(getAppointmentActions(request, now)).toEqual({
      confirm: true,
      decline: true,
      cancel: false,
      propose: true,
    });
    // The client who asked can only withdraw: she never moves a time.
    expect(
      getAppointmentActions({ ...request, my_side: 'CLIENT' }, now)
    ).toEqual({ confirm: false, decline: false, cancel: true, propose: false });
  });

  it('lets the stylist cancel or change a confirmed visit and the client only look', () => {
    const confirmed = visit({
      is_guest: false,
      client_user_id: 'c1',
      status: 'CONFIRMED',
      proposed_by: 'STYLIST',
      pair_active: true,
    });
    expect(getAppointmentActions(confirmed, now)).toEqual({
      confirm: false,
      decline: false,
      cancel: true,
      propose: true,
    });
    expect(
      getAppointmentActions({ ...confirmed, my_side: 'CLIENT' }, now)
    ).toEqual({
      confirm: false,
      decline: false,
      cancel: false,
      propose: false,
    });
  });

  it('leaves only "cancel" when the pair is gone, and nothing once it is final or past', () => {
    const orphan = visit({
      is_guest: false,
      client_user_id: 'c1',
      pair_active: false,
      status: 'CONFIRMED',
    });
    expect(getAppointmentActions(orphan, now)).toEqual({
      confirm: false,
      decline: false,
      cancel: true,
      propose: false,
    });
    // A request whose pair was revoked can still be declined (the backend allows it), never confirmed.
    expect(
      getAppointmentActions(
        visit({
          is_guest: false,
          client_user_id: 'c1',
          status: 'PENDING',
          proposed_by: 'CLIENT',
          awaiting_me: true,
          pair_active: false,
        }),
        now
      )
    ).toEqual({ confirm: false, decline: true, cancel: false, propose: false });
    expect(getAppointmentActions(visit({ status: 'CANCELLED' }), now)).toEqual({
      confirm: false,
      decline: false,
      cancel: false,
      propose: false,
    });
    expect(
      getAppointmentActions(
        visit({ starts_at: '2026-12-01T09:00:00.000Z' }),
        now
      )
    ).toMatchObject({ cancel: false, propose: false });
  });
});

describe('capitalizeFirst', () => {
  it('raises only the first letter of a Polish heading', () => {
    expect(capitalizeFirst('wtorek, 9 grudnia', 'pl')).toBe(
      'Wtorek, 9 grudnia'
    );
    expect(capitalizeFirst('grudzień 2026', 'pl')).toBe('Grudzień 2026');
    expect(capitalizeFirst('', 'pl')).toBe('');
  });
});

describe('display in the calendar zone', () => {
  it('prints the salon clock whatever the device zone is', () => {
    expect(formatTime('2026-12-09T09:00:00.000Z', 'pl', TZ)).toBe('10:00');
    expect(formatTime('2026-07-01T08:00:00.000Z', 'de', TZ)).toBe('10:00');
    expect(formatTime('2026-07-01T08:00:00.000Z', 'en', TZ)).toBe('10:00');
  });

  it('names days and months in the locale', () => {
    expect(formatDayHeading({ year: 2026, month: 12, day: 9 }, 'pl')).toBe(
      'środa, 9 grudnia'
    );
    expect(formatMonthTitle({ year: 2026, month: 12 }, 'pl')).toMatch(
      /grudzień 2026/
    );
    expect(weekdayLabels('pl')).toHaveLength(7);
    expect(weekdayLabels('en')[0]).toMatch(/Mon/);
  });
});
