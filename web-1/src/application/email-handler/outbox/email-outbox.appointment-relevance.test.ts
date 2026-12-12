import { beforeEach, describe, expect, it, vi } from 'vitest';
import { __setDb } from '../../../test-utils/setup';
import type { OutboxRow } from './email-outbox.policy';

const mocks = vi.hoisted(() => ({
  consent: vi.fn(async () => true),
  pairCurrent: vi.fn(async () => true),
  booking: vi.fn(async () => true),
}));
vi.mock('@app/feature-flags/feature-flags.guard', () => ({
  isBookingEnabled: mocks.booking,
}));
vi.mock('@app/email-handler/activity-email-consent', () => ({
  activityEmailsAllowed_IO: mocks.consent,
}));
vi.mock('@app/interceptors/salon-pair-access.gateway', () => ({
  clientPairAccessIsCurrent: mocks.pairCurrent,
}));
import {
  isAppointmentMailRelevant,
  loadOutboxRelevance,
} from './email-outbox.relevance';

const NOW = new Date('2026-12-07T10:00:00.000Z');
const FUTURE = new Date('2026-12-09T10:00:00.000Z');
const PAST = new Date('2026-12-06T10:00:00.000Z');

describe('isAppointmentMailRelevant', () => {
  const apt = (
    over: Partial<{ status: string; revision: number; starts_at: Date }> = {}
  ) => ({
    status: 'PENDING',
    revision: 2,
    starts_at: FUTURE,
    ...over,
  });

  it('is true while status and revision still match and the visit is ahead', () => {
    expect(
      isAppointmentMailRelevant('appointment-requested', 2, apt(), NOW)
    ).toBe(true);
    expect(
      isAppointmentMailRelevant(
        'appointment-confirmed',
        2,
        apt({ status: 'CONFIRMED' }),
        NOW
      )
    ).toBe(true);
    expect(
      isAppointmentMailRelevant(
        'appointment-reminder',
        2,
        apt({ status: 'CONFIRMED' }),
        NOW
      )
    ).toBe(true);
  });

  it('a rescheduled notice is true only while CONFIRMED at its own revision', () => {
    const confirmed = apt({ status: 'CONFIRMED' });
    expect(
      isAppointmentMailRelevant('appointment-rescheduled', 2, confirmed, NOW)
    ).toBe(true);
    // The stylist moved it again: the older notice names a time that is gone.
    expect(
      isAppointmentMailRelevant(
        'appointment-rescheduled',
        2,
        apt({ status: 'CONFIRMED', revision: 3 }),
        NOW
      )
    ).toBe(false);
    for (const status of ['PENDING', 'CANCELLED', 'DECLINED']) {
      expect(
        isAppointmentMailRelevant(
          'appointment-rescheduled',
          2,
          apt({ status }),
          NOW
        )
      ).toBe(false);
    }
    expect(
      isAppointmentMailRelevant(
        'appointment-rescheduled',
        2,
        apt({ status: 'CONFIRMED', starts_at: PAST }),
        NOW
      )
    ).toBe(false);
  });

  it('a request or confirmation queued before a cancel is dropped (status moved on)', () => {
    const cancelled = apt({ status: 'CANCELLED' });
    expect(
      isAppointmentMailRelevant('appointment-requested', 2, cancelled, NOW)
    ).toBe(false);
    expect(
      isAppointmentMailRelevant('appointment-confirmed', 2, cancelled, NOW)
    ).toBe(false);
    expect(
      isAppointmentMailRelevant('appointment-reminder', 2, cancelled, NOW)
    ).toBe(false);
  });

  it('a cancellation notice needs CANCELLED and stays true after the start time', () => {
    expect(
      isAppointmentMailRelevant(
        'appointment-cancelled',
        2,
        apt({ status: 'CANCELLED', starts_at: PAST }),
        NOW
      )
    ).toBe(true);
    expect(
      isAppointmentMailRelevant(
        'appointment-cancelled',
        2,
        apt({ status: 'CONFIRMED' }),
        NOW
      )
    ).toBe(false);
  });

  it('a new proposed time (another revision) makes the older mail stale', () => {
    expect(
      isAppointmentMailRelevant(
        'appointment-requested',
        1,
        apt({ revision: 2 }),
        NOW
      )
    ).toBe(false);
  });

  it('a mail for a visit that already began, or for a missing appointment or unknown rule, is dropped', () => {
    expect(
      isAppointmentMailRelevant(
        'appointment-requested',
        2,
        apt({ starts_at: PAST }),
        NOW
      )
    ).toBe(false);
    expect(
      isAppointmentMailRelevant('appointment-requested', 2, null, NOW)
    ).toBe(false);
    expect(isAppointmentMailRelevant('appointment-other', 2, apt(), NOW)).toBe(
      false
    );
  });
});

describe('loadOutboxRelevance for appointment mail', () => {
  const findFirst = vi.fn();
  const pairFindFirst = vi.fn();
  const row = (ruleId: string): OutboxRow =>
    ({
      ruleId,
      userId: 'stylist-user',
      accountId: 'stylist',
      outboxPayload: {
        subjectKey: 'k',
        infoEvent: 'e',
        vars: { appointmentId: 'apt', revision: '1' },
      },
    }) as unknown as OutboxRow;
  const stored = (over: Record<string, unknown> = {}) => ({
    status: 'PENDING',
    revision: 1,
    starts_at: new Date(Date.now() + 86_400_000),
    client_user_id: 'client-user',
    client_user: { is_active: true },
    stylist_account: {
      account_status: 'ACTIVE',
      created_by_user_id: 'stylist-user',
      created_by_user: { is_active: true },
    },
    ...over,
  });
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.consent.mockResolvedValue(true);
    mocks.pairCurrent.mockResolvedValue(true);
    mocks.booking.mockResolvedValue(true);
    pairFindFirst.mockResolvedValue({ salon_origin_account_id: null });
    __setDb({
      appointment: { findFirst },
      clientStylistPair: { findFirst: pairFindFirst },
    });
  });

  it('sends while everything still holds', async () => {
    findFirst.mockResolvedValue(stored());
    expect(await loadOutboxRelevance(row('appointment-requested'))).toBe(true);
  });
  it('a rescheduled notice goes to the client while CONFIRMED, and dies with the flag, the status or the pair', async () => {
    const toClient = {
      ...row('appointment-rescheduled'),
      userId: 'client-user',
    };
    findFirst.mockResolvedValue(stored({ status: 'CONFIRMED' }));
    expect(await loadOutboxRelevance(toClient)).toBe(true);
    findFirst.mockResolvedValue(stored({ status: 'CANCELLED' }));
    expect(await loadOutboxRelevance(toClient)).toBe(false);
    findFirst.mockResolvedValue(stored({ status: 'CONFIRMED' }));
    pairFindFirst.mockResolvedValue(null);
    expect(await loadOutboxRelevance(toClient)).toBe(false);
    pairFindFirst.mockResolvedValue({ salon_origin_account_id: null });
    mocks.booking.mockResolvedValue(false);
    expect(await loadOutboxRelevance(toClient)).toBe(false);
  });
  it('respects the activity-mail consent switch', async () => {
    mocks.consent.mockResolvedValue(false);
    findFirst.mockResolvedValue(stored());
    expect(await loadOutboxRelevance(row('appointment-requested'))).toBe(false);
  });
  it('drops the mail after a cancel, a revision change, or when the appointment is gone', async () => {
    findFirst.mockResolvedValue(stored({ status: 'CANCELLED' }));
    expect(await loadOutboxRelevance(row('appointment-requested'))).toBe(false);
    findFirst.mockResolvedValue(stored({ revision: 2 }));
    expect(await loadOutboxRelevance(row('appointment-requested'))).toBe(false);
    findFirst.mockResolvedValue(null);
    expect(await loadOutboxRelevance(row('appointment-requested'))).toBe(false);
  });
  it('drops the mail when the pair ended or a person is deactivated', async () => {
    findFirst.mockResolvedValue(stored());
    pairFindFirst.mockResolvedValue(null);
    expect(await loadOutboxRelevance(row('appointment-requested'))).toBe(false);
    pairFindFirst.mockResolvedValue({ salon_origin_account_id: null });
    findFirst.mockResolvedValue(stored({ client_user: { is_active: false } }));
    expect(await loadOutboxRelevance(row('appointment-requested'))).toBe(false);
  });
  it('a cancellation notice is still sent after the pair ended, but not to a stranger', async () => {
    findFirst.mockResolvedValue(stored({ status: 'CANCELLED' }));
    pairFindFirst.mockResolvedValue(null);
    expect(await loadOutboxRelevance(row('appointment-cancelled'))).toBe(true);
    expect(
      await loadOutboxRelevance({
        ...row('appointment-cancelled'),
        userId: 'stranger',
      })
    ).toBe(false);
  });
  it('drops every appointment mail while BOOKING_ENABLED is off, a cancellation included', async () => {
    mocks.booking.mockResolvedValue(false);
    findFirst.mockResolvedValue(stored());
    expect(await loadOutboxRelevance(row('appointment-requested'))).toBe(false);
    findFirst.mockResolvedValue(stored({ status: 'CANCELLED' }));
    expect(await loadOutboxRelevance(row('appointment-cancelled'))).toBe(false);
    expect(findFirst).not.toHaveBeenCalled();
  });
  it('a cancellation notice needs both people active even after the pair ended', async () => {
    findFirst.mockResolvedValue(
      stored({ status: 'CANCELLED', client_user: { is_active: false } })
    );
    pairFindFirst.mockResolvedValue(null);
    expect(await loadOutboxRelevance(row('appointment-cancelled'))).toBe(false);
    findFirst.mockResolvedValue(
      stored({
        status: 'CANCELLED',
        stylist_account: {
          account_status: 'ACTIVE',
          created_by_user_id: 'stylist-user',
          created_by_user: { is_active: false },
        },
      })
    );
    expect(await loadOutboxRelevance(row('appointment-cancelled'))).toBe(false);
  });
});
