/**
 * setAppointmentStatus_IO and proposeAppointmentTime_IO: the revision fence (conditional update on id,
 * status and revision; zero rows is re-read into NOT_FOUND or STALE), who may do what, the pair lock
 * only where an active pair is needed, guest rules and the notification seam. The races themselves:
 * tests/postgres/appointment.pg.test.ts.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest';
import {
  CLIENT_ID,
  CLIENT_USER,
  HOUR,
  makeGuestRow,
  makeRow,
  NOW,
  STYLIST_ACCOUNT_ID,
  STYLIST_USER,
} from '../../../test-utils/appointment.fixture';
import { makeStylistCurrentUser } from '../../../test-utils/fixtures';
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

describe('setAppointmentStatus_IO: the revision fence', () => {
  it('writes ONE conditional update on id, status and revision', async () => {
    const after = makeRow({ status: 'CONFIRMED' });
    const { updateMany } = setup({ rows: [makeRow(), makeRow(), after] });
    const result = await confirm();

    expect(result.success).toBe(true);
    expect(updateMany).toHaveBeenCalledTimes(1);
    const call = updateMany.mock.calls[0]?.[0];
    expect(call?.where).toEqual({
      id: 'apt_1',
      status: 'PENDING',
      revision: 1,
    });
    expect(call?.data).toMatchObject({
      status: 'CONFIRMED',
      proposed_by: 'CLIENT',
      cancelled_by: null,
    });
    // CONFIRM answers what the caller saw: it does not bump the revision.
    expect(call?.data).not.toHaveProperty('revision');
    if (result.success) {
      expect(result.data.appointment.status).toBe('CONFIRMED');
    }
  });

  it('a revision other than the stored one is STALE and writes nothing', async () => {
    const { updateMany } = setup({ rows: [makeRow({ revision: 3 })] });
    const result = await confirm({ revision: 2 });
    expect(errorType(result)).toBe('APPOINTMENT_STALE');
    expect(updateMany).not.toHaveBeenCalled();
  });

  it('zero rows updated and the row still there: STALE', async () => {
    setup({ rows: [makeRow()], updated: 0, remaining: 1 });
    expect(errorType(await confirm())).toBe('APPOINTMENT_STALE');
  });

  it('zero rows updated and the row gone: NOT_FOUND', async () => {
    setup({ rows: [makeRow()], updated: 0, remaining: 0 });
    expect(errorType(await confirm())).toBe('APPOINTMENT_NOT_FOUND');
  });

  it('a missing appointment is NOT_FOUND', async () => {
    setup({ rows: [null] });
    expect(errorType(await confirm())).toBe('APPOINTMENT_NOT_FOUND');
  });

  it('a foreign appointment is the same NOT_FOUND (no existence oracle)', async () => {
    const { updateMany } = setup({
      rows: [makeRow({ stylist_account_id: 'acc_someone_else' })],
    });
    expect(errorType(await confirm())).toBe('APPOINTMENT_NOT_FOUND');
    const strangerClient = await confirm({
      currentUser: { ...CLIENT_USER, id: 'usr_stranger' },
    });
    expect(errorType(strangerClient)).toBe('APPOINTMENT_NOT_FOUND');
    expect(updateMany).not.toHaveBeenCalled();
    expect(mocks.lock).not.toHaveBeenCalled();
  });

  it('a stylist acting in the client role does not reach the stylist side', async () => {
    setup({ rows: [makeRow()] });
    const dual = {
      ...STYLIST_USER,
      account_type: 'CLIENT' as const,
    };
    expect(errorType(await confirm({ currentUser: dual }))).toBe(
      'APPOINTMENT_NOT_FOUND'
    );
  });
});

describe('setAppointmentStatus_IO: who may do what', () => {
  it('the proposer cannot confirm her own request', async () => {
    const { updateMany } = setup({ rows: [makeRow()] });
    const result = await confirm({ currentUser: CLIENT_USER });
    expect(errorType(result)).toBe('APPOINTMENT_TRANSITION_NOT_ALLOWED');
    expect(updateMany).not.toHaveBeenCalled();
  });

  it('the proposer may withdraw, and the other side is told it was cancelled', async () => {
    const { updateMany } = setup({
      rows: [
        makeRow(),
        makeRow({ status: 'CANCELLED', cancelled_by: 'CLIENT' }),
      ],
    });
    const result = await confirm({
      currentUser: CLIENT_USER,
      action: 'CANCEL',
    });
    expect(result.success).toBe(true);
    expect(updateMany.mock.calls[0]?.[0].data).toMatchObject({
      status: 'CANCELLED',
      cancelled_by: 'CLIENT',
    });
    expect(mocks.notify.mock.calls[0]?.[0]).toMatchObject({
      kind: 'CANCELLED',
      recipient: 'STYLIST',
    });
  });

  it('the client cannot cancel a CONFIRMED visit; the stylist can, and the client is told', async () => {
    const { updateMany } = setup({
      rows: [makeRow({ status: 'CONFIRMED', proposed_by: 'STYLIST' })],
    });
    expect(
      errorType(await confirm({ currentUser: CLIENT_USER, action: 'CANCEL' }))
    ).toBe('APPOINTMENT_TRANSITION_NOT_ALLOWED');
    expect(updateMany).not.toHaveBeenCalled();

    const stylist = setup({
      rows: [
        makeRow({ status: 'CONFIRMED', proposed_by: 'STYLIST' }),
        makeRow({ status: 'CANCELLED', cancelled_by: 'STYLIST' }),
      ],
    });
    expect((await confirm({ action: 'CANCEL' })).success).toBe(true);
    expect(stylist.updateMany.mock.calls[0]?.[0].data).toMatchObject({
      status: 'CANCELLED',
      cancelled_by: 'STYLIST',
    });
    expect(mocks.notify.mock.calls[0]?.[0]).toMatchObject({
      kind: 'CANCELLED',
      recipient: 'CLIENT',
    });
  });

  it('decline tells the client', async () => {
    setup({ rows: [makeRow(), makeRow({ status: 'DECLINED' })] });
    expect((await confirm({ action: 'DECLINE' })).success).toBe(true);
    expect(mocks.notify.mock.calls[0]?.[0]).toMatchObject({
      kind: 'DECLINED',
      recipient: 'CLIENT',
    });
  });

  it('a final status accepts nothing', async () => {
    setup({ rows: [makeRow({ status: 'CANCELLED' })] });
    expect(errorType(await confirm())).toBe(
      'APPOINTMENT_TRANSITION_NOT_ALLOWED'
    );
  });

  it('nothing happens once the start has passed', async () => {
    setup({
      rows: [makeRow({ starts_at: new Date(NOW.getTime() - HOUR) })],
    });
    expect(errorType(await confirm())).toBe('APPOINTMENT_IN_PAST');
  });

  it('confirming a visit less than a day ahead spends its reminder', async () => {
    const soon = new Date(NOW.getTime() + 5 * HOUR);
    const { updateMany } = setup({
      rows: [
        makeRow({ starts_at: soon }),
        makeRow({ starts_at: soon }),
        makeRow({ status: 'CONFIRMED', starts_at: soon }),
      ],
    });
    await confirm();
    expect(updateMany.mock.calls[0]?.[0].data.reminder_sent_at).toEqual(NOW);
  });
});

describe('a lapsed stylist (EXPIRED) writes nothing, like every other stylist write', () => {
  const expiredStylist = makeStylistCurrentUser({
    user: { id: STYLIST_USER.id },
    account: {
      account_id: STYLIST_ACCOUNT_ID,
      account_status: 'EXPIRED',
    },
  });

  it.each(['CONFIRM', 'DECLINE', 'CANCEL'] as const)(
    'refuses %s with ACCOUNT_INACTIVE: no lock, no write, no notice',
    async action => {
      const { updateMany } = setup({
        rows: [makeRow({ status: 'CONFIRMED', proposed_by: 'STYLIST' })],
      });
      const result = await confirm({ currentUser: expiredStylist, action });
      expect(errorType(result)).toBe('UNAUTHORIZED');
      expect(result.success ? null : result.error).toMatchObject({
        reason: 'ACCOUNT_INACTIVE',
        currentStatus: 'EXPIRED',
      });
      expect(mocks.lock).not.toHaveBeenCalled();
      expect(updateMany).not.toHaveBeenCalled();
      expect(mocks.notify).not.toHaveBeenCalled();
    }
  );

  it('refuses PROPOSE_TIME with ACCOUNT_INACTIVE', async () => {
    const { updateMany } = setup({ rows: [makeRow()] });
    const result = await propose({ currentUser: expiredStylist });
    expect(errorType(result)).toBe('UNAUTHORIZED');
    expect(updateMany).not.toHaveBeenCalled();
    expect(mocks.lock).not.toHaveBeenCalled();
  });

  it('refuses a guest appointment cancel too (a stylist write)', async () => {
    const { updateMany } = setup({ rows: [makeGuestRow()] });
    const result = await confirm({
      currentUser: expiredStylist,
      action: 'CANCEL',
    });
    expect(errorType(result)).toBe('UNAUTHORIZED');
    expect(updateMany).not.toHaveBeenCalled();
  });

  it('an EXPIRING stylist still writes (active set = ACTIVE and EXPIRING)', async () => {
    const expiring = makeStylistCurrentUser({
      user: { id: STYLIST_USER.id },
      account: {
        account_id: STYLIST_ACCOUNT_ID,
        account_status: 'EXPIRING',
      },
    });
    setup({ rows: [makeRow(), makeRow(), makeRow({ status: 'CONFIRMED' })] });
    expect((await confirm({ currentUser: expiring })).success).toBe(true);
  });

  it('a stranger still gets NOT_FOUND, not the account verdict (no oracle)', async () => {
    setup({ rows: [makeRow({ stylist_account_id: 'acc_someone_else' })] });
    expect(errorType(await confirm({ currentUser: expiredStylist }))).toBe(
      'APPOINTMENT_NOT_FOUND'
    );
  });

  it('the client may still withdraw her own pending request toward an EXPIRED stylist', async () => {
    const { updateMany } = setup({
      rows: [
        makeRow(),
        makeRow({ status: 'CANCELLED', cancelled_by: 'CLIENT' }),
      ],
    });
    const result = await confirm({
      currentUser: CLIENT_USER,
      action: 'CANCEL',
    });
    expect(result.success).toBe(true);
    expect(updateMany).toHaveBeenCalledTimes(1);
    // The withdrawal takes no pair lock, so the stylist's plan is never consulted.
    expect(mocks.lock).not.toHaveBeenCalled();
  });
});

describe('the pair lock', () => {
  it('CONFIRM takes it and decides on the row read after it', async () => {
    const { findUnique } = setup({
      rows: [makeRow(), makeRow({ status: 'CONFIRMED' })],
    });
    const result = await confirm();
    expect(mocks.lock).toHaveBeenCalledWith(
      expect.anything(),
      CLIENT_ID,
      STYLIST_ACCOUNT_ID,
      { requireActiveStylist: true }
    );
    expect(findUnique.mock.calls.length).toBeGreaterThanOrEqual(2);
    // The second read already shows CONFIRMED: the confirm lost the race and is refused.
    expect(errorType(result)).toBe('APPOINTMENT_TRANSITION_NOT_ALLOWED');
  });

  it('an inactive pair blocks CONFIRM and PROPOSE_TIME', async () => {
    const { updateMany } = setup({ rows: [makeRow()] });
    mocks.lock.mockResolvedValue({
      success: false,
      error: {
        type: 'CLIENT_UNAUTHORIZED_ACCESS',
        clientId: CLIENT_ID,
        stylistAccountId: STYLIST_ACCOUNT_ID,
      },
    });
    expect(errorType(await confirm())).toBe('CLIENT_UNAUTHORIZED_ACCESS');
    expect(errorType(await propose())).toBe('CLIENT_UNAUTHORIZED_ACCESS');
    expect(updateMany).not.toHaveBeenCalled();
  });

  it('an inactive stylist blocks CONFIRM and the stylist PROPOSE_TIME', async () => {
    const { updateMany } = setup({ rows: [makeRow()] });
    mocks.lock.mockResolvedValue({
      success: false,
      error: {
        type: 'CLIENT_UNAUTHORIZED_ACCESS',
        clientId: CLIENT_ID,
        stylistAccountId: STYLIST_ACCOUNT_ID,
      },
    });
    expect(errorType(await confirm())).toBe('CLIENT_UNAUTHORIZED_ACCESS');
    expect(errorType(await propose({ currentUser: STYLIST_USER }))).toBe(
      'CLIENT_UNAUTHORIZED_ACCESS'
    );
    for (const call of mocks.lock.mock.calls) {
      expect(call[3]).toEqual({ requireActiveStylist: true });
    }
    expect(updateMany).not.toHaveBeenCalled();
  });

  it('a client PROPOSE_TIME is NOT_ALLOWED even on a dead pair, and takes no lock', async () => {
    const { updateMany } = setup({ rows: [makeRow()] });
    mocks.lock.mockResolvedValue({
      success: false,
      error: {
        type: 'CLIENT_UNAUTHORIZED_ACCESS',
        clientId: CLIENT_ID,
        stylistAccountId: STYLIST_ACCOUNT_ID,
      },
    });
    expect(errorType(await propose({ currentUser: CLIENT_USER }))).toBe(
      'APPOINTMENT_TRANSITION_NOT_ALLOWED'
    );
    expect(mocks.lock).not.toHaveBeenCalled();
    expect(updateMany).not.toHaveBeenCalled();
  });

  it('CANCEL and DECLINE do not need the pair, so they work after a revoke', async () => {
    mocks.lock.mockResolvedValue({
      success: false,
      error: {
        type: 'CLIENT_UNAUTHORIZED_ACCESS',
        clientId: CLIENT_ID,
        stylistAccountId: STYLIST_ACCOUNT_ID,
      },
    });
    setup({
      rows: [
        makeRow({ status: 'CONFIRMED' }),
        makeRow({ status: 'CANCELLED' }),
      ],
    });
    expect((await confirm({ action: 'CANCEL' })).success).toBe(true);
    setup({ rows: [makeRow(), makeRow({ status: 'DECLINED' })] });
    expect((await confirm({ action: 'DECLINE' })).success).toBe(true);
    expect(mocks.lock).not.toHaveBeenCalled();
  });
});
