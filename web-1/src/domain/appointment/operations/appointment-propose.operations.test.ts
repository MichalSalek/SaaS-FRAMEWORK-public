/**
 * proposeAppointmentTime_IO and the guest rules of both operations: the stylist's new time is
 * CONFIRMED at once and bumps the revision, the pair lock is taken, the client cannot propose, a
 * guest visit stays CONFIRMED and tells nobody. The revision fence and who may do what: appointment-transition.operations.test.ts;
 * the races: tests/postgres/appointment.pg.test.ts.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest';
import {
  CLIENT_USER,
  DAY,
  HOUR,
  makeGuestRow,
  makeRow,
  NOW,
  STYLIST_USER,
} from '../../../test-utils/appointment.fixture';
import { makeStylistCurrentUser } from '../../../test-utils/fixtures';
import type { AppointmentRow } from '../appointment.helper';
import {
  confirm,
  errorType,
  propose,
  setup,
} from './appointment-transition.kit';

const mocks = vi.hoisted(() => ({ lock: vi.fn(), notify: vi.fn() }));

vi.mock('@domain/visit/operations/visit-common.operations', () => ({
  requireActivePairingLocked_IO: mocks.lock,
}));
vi.mock('../appointment-notify.helper', () => ({
  collectAppointmentNotifications: mocks.notify,
  scheduleAppointmentEffects: vi.fn(),
}));

beforeEach(() => {
  mocks.lock.mockReset().mockResolvedValue({ success: true, data: true });
  mocks.notify.mockReset().mockResolvedValue([]);
});

describe('proposeAppointmentTime_IO', () => {
  const newStart = new Date(NOW.getTime() + 5 * DAY);

  it('moves a CONFIRMED visit, keeps it CONFIRMED, bumps the revision and tells the client', async () => {
    const confirmed = makeRow({
      status: 'CONFIRMED',
      proposed_by: 'CLIENT',
      reminder_sent_at: undefined,
    } as Partial<AppointmentRow>);
    const { updateMany } = setup({
      rows: [
        confirmed,
        confirmed,
        makeRow({
          status: 'CONFIRMED',
          revision: 2,
          proposed_by: 'STYLIST',
          starts_at: newStart,
        }),
      ],
    });
    const result = await propose({ duration_minutes: 90 });

    expect(result.success).toBe(true);
    const call = updateMany.mock.calls[0]?.[0];
    expect(call?.where).toEqual({
      id: 'apt_1',
      status: 'CONFIRMED',
      revision: 1,
    });
    expect(call?.data).toMatchObject({
      status: 'CONFIRMED',
      proposed_by: 'STYLIST',
      starts_at: newStart,
      duration_minutes: 90,
      reminder_sent_at: null,
      revision: { increment: 1 },
    });
    expect(mocks.notify.mock.calls[0]?.[0]).toMatchObject({
      kind: 'RESCHEDULED',
      recipient: 'CLIENT',
    });
  });

  it("books a client's PENDING request at the stylist's time: CONFIRMED, revision +1, client told", async () => {
    const { updateMany } = setup({ rows: [makeRow()] });
    const result = await propose();

    expect(result.success).toBe(true);
    const call = updateMany.mock.calls[0]?.[0];
    expect(call?.where).toEqual({
      id: 'apt_1',
      status: 'PENDING',
      revision: 1,
    });
    expect(call?.data).toMatchObject({
      status: 'CONFIRMED',
      proposed_by: 'STYLIST',
      cancelled_by: null,
      revision: { increment: 1 },
    });
    expect(mocks.lock).toHaveBeenCalledTimes(1);
    expect(mocks.notify.mock.calls[0]?.[0]).toMatchObject({
      kind: 'RESCHEDULED',
      recipient: 'CLIENT',
    });
  });

  it('a time less than a day ahead is booked with the reminder already spent', async () => {
    const soon = new Date(NOW.getTime() + 2 * HOUR);
    const { updateMany } = setup({ rows: [makeRow()] });
    await propose({ starts_at: soon.toISOString() });
    expect(updateMany.mock.calls[0]?.[0].data.reminder_sent_at).toEqual(NOW);
  });

  it('keeps the length when none is given', async () => {
    const { updateMany } = setup({ rows: [makeRow({ duration_minutes: 75 })] });
    await propose({ currentUser: STYLIST_USER });
    expect(updateMany.mock.calls[0]?.[0].data.duration_minutes).toBe(75);
  });

  it('the client cannot propose a time: NOT_ALLOWED, nothing written, no lock, no notice', async () => {
    for (const status of ['PENDING', 'CONFIRMED'] as const) {
      const { updateMany } = setup({
        rows: [makeRow({ status, proposed_by: 'STYLIST' })],
      });
      expect(errorType(await propose({ currentUser: CLIENT_USER }))).toBe(
        'APPOINTMENT_TRANSITION_NOT_ALLOWED'
      );
      expect(updateMany).not.toHaveBeenCalled();
    }
    expect(mocks.lock).not.toHaveBeenCalled();
    expect(mocks.notify).not.toHaveBeenCalled();
  });

  it('a new time in the past or beyond the horizon is refused', async () => {
    const { updateMany } = setup({ rows: [makeRow()] });
    expect(
      errorType(
        await propose({
          starts_at: new Date(NOW.getTime() - HOUR).toISOString(),
        })
      )
    ).toBe('APPOINTMENT_IN_PAST');
    expect(
      errorType(
        await propose({
          starts_at: new Date(NOW.getTime() + 400 * DAY).toISOString(),
        })
      )
    ).toBe('APPOINTMENT_TOO_FAR');
    expect(updateMany).not.toHaveBeenCalled();
  });

  it('a stale revision is STALE', async () => {
    setup({ rows: [makeRow({ revision: 4 })] });
    expect(errorType(await propose({ revision: 3 }))).toBe('APPOINTMENT_STALE');
  });

  it('a final appointment cannot be moved', async () => {
    setup({ rows: [makeRow({ status: 'DECLINED' })] });
    expect(errorType(await propose())).toBe(
      'APPOINTMENT_TRANSITION_NOT_ALLOWED'
    );
  });

  it('is not limited by the open-request cap (the cap belongs to create)', async () => {
    const { count } = setup({ rows: [makeRow({ status: 'CONFIRMED' })] });
    expect((await propose()).success).toBe(true);
    expect(count).not.toHaveBeenCalled();
  });
});

describe('guest appointments', () => {
  it('cancel by the stylist works with no pair lock and no notification', async () => {
    const { updateMany } = setup({
      rows: [
        makeGuestRow(),
        makeGuestRow({ status: 'CANCELLED', cancelled_by: 'STYLIST' }),
      ],
    });
    const result = await confirm({ action: 'CANCEL' });
    expect(result.success).toBe(true);
    expect(updateMany.mock.calls[0]?.[0].data).toMatchObject({
      status: 'CANCELLED',
      cancelled_by: 'STYLIST',
    });
    expect(mocks.lock).not.toHaveBeenCalled();
    expect(mocks.notify).not.toHaveBeenCalled();
    if (result.success) {
      expect(result.data.effects).toEqual([]);
    }
  });

  it('propose-time moves the time, stays CONFIRMED, bumps the revision, tells nobody', async () => {
    const newStart = new Date(NOW.getTime() + 6 * DAY);
    const { updateMany } = setup({
      rows: [
        makeGuestRow(),
        makeGuestRow({ revision: 2, starts_at: newStart }),
      ],
    });
    const result = await propose({ starts_at: newStart.toISOString() });
    expect(result.success).toBe(true);
    expect(updateMany.mock.calls[0]?.[0].data).toMatchObject({
      status: 'CONFIRMED',
      proposed_by: 'STYLIST',
      starts_at: newStart,
      reminder_sent_at: null,
      revision: { increment: 1 },
    });
    expect(mocks.lock).not.toHaveBeenCalled();
    expect(mocks.notify).not.toHaveBeenCalled();
  });

  it('CONFIRM and DECLINE do not apply', async () => {
    setup({ rows: [makeGuestRow()] });
    expect(errorType(await confirm({ action: 'CONFIRM' }))).toBe(
      'APPOINTMENT_TRANSITION_NOT_ALLOWED'
    );
    expect(errorType(await confirm({ action: 'DECLINE' }))).toBe(
      'APPOINTMENT_TRANSITION_NOT_ALLOWED'
    );
  });

  it('is invisible to every client and to another stylist', async () => {
    const { updateMany } = setup({ rows: [makeGuestRow()] });
    expect(
      errorType(await confirm({ currentUser: CLIENT_USER, action: 'CANCEL' }))
    ).toBe('APPOINTMENT_NOT_FOUND');
    const other = makeStylistCurrentUser({
      user: { id: 'usr_other_stylist' },
      account: {
        account_id: 'acc_other',
        created_by_user_id: 'usr_other_stylist',
      },
    });
    expect(
      errorType(await confirm({ currentUser: other, action: 'CANCEL' }))
    ).toBe('APPOINTMENT_NOT_FOUND');
    expect(updateMany).not.toHaveBeenCalled();
  });
});
