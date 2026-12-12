/**
 * The rest of the appointment policy (kernel appointment.policy.ts): creation, the horizon check, the
 * reminder rule and the overlap helper. The state machine: appointment.policy.test.ts.
 */
import { describe, expect, it } from 'vitest';
import { APPOINTMENT_CONFIG } from '@kernel/domain/appointment/appointment.config';
import {
  checkAppointmentStart,
  decideAppointmentCreate,
  findOverlappingAppointments,
  reminderSentAtFor,
  type AppointmentStatusName,
} from '@kernel/domain/appointment/appointment.policy';

const NOW = new Date('2026-12-07T10:00:00.000Z');
const HOUR = 3_600_000;
const FUTURE = new Date(NOW.getTime() + 72 * HOUR);
const PAST = new Date(NOW.getTime() - HOUR);

describe('decideAppointmentCreate', () => {
  it('a client asks: PENDING, proposed by her, the stylist is told', () => {
    expect(decideAppointmentCreate({ side: 'CLIENT', isGuest: false })).toEqual(
      {
        allowed: true,
        status: 'PENDING',
        proposed_by: 'CLIENT',
        notify: { kind: 'REQUESTED', recipient: 'STYLIST' },
      }
    );
  });

  it('a stylist writes a time agreed by phone: CONFIRMED, the client is told', () => {
    expect(
      decideAppointmentCreate({ side: 'STYLIST', isGuest: false })
    ).toEqual({
      allowed: true,
      status: 'CONFIRMED',
      proposed_by: 'STYLIST',
      notify: { kind: 'CONFIRMED', recipient: 'CLIENT' },
    });
  });

  it('a guest appointment is CONFIRMED, stylist-made and tells nobody', () => {
    expect(decideAppointmentCreate({ side: 'STYLIST', isGuest: true })).toEqual(
      {
        allowed: true,
        status: 'CONFIRMED',
        proposed_by: 'STYLIST',
        notify: null,
      }
    );
  });

  it('a client cannot create a guest appointment', () => {
    expect(decideAppointmentCreate({ side: 'CLIENT', isGuest: true })).toEqual({
      allowed: false,
      reason: 'GUEST_NEEDS_STYLIST',
    });
  });
});

describe('checkAppointmentStart', () => {
  it('refuses the past and the present, accepts the horizon edge, refuses beyond it', () => {
    const day = 86_400_000;
    expect(checkAppointmentStart(PAST, NOW)).toBe('IN_PAST');
    expect(checkAppointmentStart(NOW, NOW)).toBe('IN_PAST');
    expect(checkAppointmentStart(FUTURE, NOW)).toBeNull();
    const edge = new Date(
      NOW.getTime() + APPOINTMENT_CONFIG.HORIZON_DAYS * day
    );
    expect(checkAppointmentStart(edge, NOW)).toBeNull();
    expect(checkAppointmentStart(new Date(edge.getTime() + 1), NOW)).toBe(
      'TOO_FAR'
    );
  });
});

describe('reminderSentAtFor', () => {
  const base = { startsAt: FUTURE, now: NOW, isGuest: false };

  it('stays open (null) when the visit is a day or more ahead', () => {
    expect(reminderSentAtFor({ ...base, status: 'CONFIRMED' })).toBeNull();
  });

  it('is already spent when the confirmation comes less than a day before', () => {
    const soon = new Date(NOW.getTime() + 23 * HOUR);
    expect(
      reminderSentAtFor({ ...base, startsAt: soon, status: 'CONFIRMED' })
    ).toEqual(NOW);
  });

  it('carries no state for PENDING, cancelled or guest rows', () => {
    const soon = new Date(NOW.getTime() + HOUR);
    for (const status of ['PENDING', 'DECLINED', 'CANCELLED'] as const) {
      expect(reminderSentAtFor({ ...base, startsAt: soon, status })).toBeNull();
    }
    expect(
      reminderSentAtFor({
        ...base,
        startsAt: soon,
        status: 'CONFIRMED',
        isGuest: true,
      })
    ).toBeNull();
  });
});

describe('findOverlappingAppointments (a warning, never a block)', () => {
  const at = (hhmm: string) => new Date(`2026-12-10T${hhmm}:00.000Z`);
  const visit = (
    id: string,
    start: string,
    duration: number | null,
    status: AppointmentStatusName = 'CONFIRMED'
  ) => ({ id, starts_at: at(start), duration_minutes: duration, status });

  const existing = [
    visit('a', '09:00', 60),
    visit('b', '10:00', null),
    visit('c', '12:00', 30),
    visit('pending', '10:30', 60, 'PENDING'),
    visit('cancelled', '10:30', 60, 'CANCELLED'),
    visit('declined', '10:30', 60, 'DECLINED'),
  ];

  it('treats a missing duration as the default length', () => {
    expect(APPOINTMENT_CONFIG.DEFAULT_OVERLAP_MINUTES).toBe(60);
    const hits = findOverlappingAppointments(
      { starts_at: at('10:30'), duration_minutes: 30 },
      existing
    );
    expect(hits.map(hit => hit.id)).toEqual(['b']);
  });

  it('uses half-open intervals: touching visits do not overlap', () => {
    expect(
      findOverlappingAppointments(
        { starts_at: at('11:00'), duration_minutes: 60 },
        existing
      )
    ).toEqual([]);
    expect(
      findOverlappingAppointments(
        { starts_at: at('08:00'), duration_minutes: 60 },
        existing
      )
    ).toEqual([]);
  });

  it('finds every confirmed visit in the interval and ignores the rest', () => {
    const hits = findOverlappingAppointments(
      { starts_at: at('09:30'), duration_minutes: 180 },
      existing
    );
    expect(hits.map(hit => hit.id)).toEqual(['a', 'b', 'c']);
  });

  it('leaves out the appointment that is being moved', () => {
    expect(
      findOverlappingAppointments(
        { starts_at: at('09:00'), duration_minutes: 60 },
        existing,
        'a'
      )
    ).toEqual([]);
  });

  it('a candidate without a duration is also 60 minutes long', () => {
    const hits = findOverlappingAppointments(
      { starts_at: at('08:30'), duration_minutes: null },
      existing
    );
    expect(hits.map(hit => hit.id)).toEqual(['a']);
  });
});

describe('APPOINTMENT_CONFIG', () => {
  it('offers 30 to 240 minutes in quarter hours', () => {
    const options = APPOINTMENT_CONFIG.DURATION_OPTIONS;
    expect(options[0]).toBe(30);
    expect(options[options.length - 1]).toBe(240);
    expect(options.every(value => value % 15 === 0)).toBe(true);
  });
});
