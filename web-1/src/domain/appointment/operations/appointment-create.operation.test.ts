/**
 * createAppointment_IO: validation (past, horizon, open-request cap, foreign session, inactive pair),
 * who may create what (client request, stylist-written visit, guest appointment), the pair lock and the
 * notification seam. The real lock and the cap under parallel creates: tests/postgres/appointment.pg.test.ts.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { mockDb } from '../../../test-utils/mockApiHandler';
import {
  CLIENT_ID,
  CLIENT_USER,
  DAY,
  HOUR,
  makeGuestRow,
  makeRow,
  NOW,
  STYLIST_ACCOUNT_ID,
  STYLIST_USER,
} from '../../../test-utils/appointment.fixture';
import { makeStylistCurrentUser } from '../../../test-utils/fixtures';
import { APPOINTMENT_CONFIG } from '@kernel/domain/appointment/appointment.config';
import { createAppointment_IO } from './appointment-create.operation';

const mocks = vi.hoisted(() => ({
  lock: vi.fn(),
  notify: vi.fn(),
}));

vi.mock('@domain/visit/operations/visit-common.operations', () => ({
  requireActivePairingLocked_IO: mocks.lock,
}));
vi.mock('../appointment-notify.helper', () => ({
  collectAppointmentNotifications: mocks.notify,
  scheduleAppointmentEffects: vi.fn(),
}));

const START = new Date(NOW.getTime() + 3 * DAY).toISOString();

type Created = { data: Record<string, unknown> };

const setup = ({
  count = 0,
  session = { id: 'ses_1' } as { id: string } | null,
  created = makeRow(),
} = {}) => {
  const create = vi.fn(async (_args: Created) => created);
  const countFn = vi.fn(
    async (_args: { where: Record<string, unknown> }) => count
  );
  const findSession = vi.fn(
    async (_args: { where: Record<string, unknown> }) => session
  );
  mockDb({
    appointment: { create, count: countFn, findFirst: async () => null },
    sessionContainer: { findFirst: findSession },
    clientStylistPair: { findMany: vi.fn(async () => []) },
  });
  return { create, count: countFn, findSession };
};

const run = (over: Partial<Parameters<typeof createAppointment_IO>[0]> = {}) =>
  createAppointment_IO({
    currentUser: CLIENT_USER,
    counterpart_id: STYLIST_ACCOUNT_ID,
    starts_at: START,
    now: NOW,
    ...over,
  });

const errorType = (result: Awaited<ReturnType<typeof run>>) =>
  result.success ? null : result.error.type;

beforeEach(() => {
  mocks.lock.mockReset().mockResolvedValue({ success: true, data: true });
  mocks.notify.mockReset().mockResolvedValue([]);
});

describe('createAppointment_IO: a client asks her stylist', () => {
  it('stores a PENDING request proposed by the client, under the pair lock, and tells the stylist', async () => {
    const { create } = setup();
    const result = await run({ duration_minutes: 90, note: '  Hybryda  ' });

    expect(result.success).toBe(true);
    expect(mocks.lock).toHaveBeenCalledWith(
      expect.anything(),
      CLIENT_ID,
      STYLIST_ACCOUNT_ID,
      { requireActiveStylist: true }
    );
    expect(create.mock.calls[0]?.[0].data).toMatchObject({
      stylist_account_id: STYLIST_ACCOUNT_ID,
      client_user_id: CLIENT_ID,
      status: 'PENDING',
      proposed_by: 'CLIENT',
      duration_minutes: 90,
      note: 'Hybryda',
      session_id: null,
      reminder_sent_at: null,
    });
    expect(mocks.notify).toHaveBeenCalledTimes(1);
    expect(mocks.notify.mock.calls[0]?.[0]).toMatchObject({
      kind: 'REQUESTED',
      recipient: 'STYLIST',
      actorUserId: CLIENT_ID,
      actorSide: 'CLIENT',
    });
  });

  it('needs a counterpart: a client cannot create a guest appointment', async () => {
    const { create } = setup();
    const result = await run({ counterpart_id: undefined });
    expect(errorType(result)).toBe('VALIDATION_ERROR');
    expect(create).not.toHaveBeenCalled();
    expect(mocks.lock).not.toHaveBeenCalled();
  });

  it('refuses a fourth open request on the same pair', async () => {
    const { create, count } = setup({
      count: APPOINTMENT_CONFIG.MAX_OPEN_REQUESTS_PER_PAIR,
    });
    const result = await run();
    expect(errorType(result)).toBe('APPOINTMENT_OPEN_LIMIT');
    expect(count.mock.calls[0]?.[0].where).toMatchObject({
      stylist_account_id: STYLIST_ACCOUNT_ID,
      client_user_id: CLIENT_ID,
      status: 'PENDING',
    });
    expect(create).not.toHaveBeenCalled();
  });

  it('accepts the last free slot (cap minus one open request)', async () => {
    setup({ count: APPOINTMENT_CONFIG.MAX_OPEN_REQUESTS_PER_PAIR - 1 });
    expect((await run()).success).toBe(true);
  });

  it('asks the pair lock for an active stylist: a deactivated or lapsed (EXPIRED) stylist fails like an inactive pair (the lock SQL: lock-rows.test.ts)', async () => {
    const { create } = setup();
    mocks.lock.mockResolvedValue({
      success: false,
      error: {
        type: 'CLIENT_UNAUTHORIZED_ACCESS',
        clientId: CLIENT_ID,
        stylistAccountId: STYLIST_ACCOUNT_ID,
      },
    });
    expect(errorType(await run())).toBe('CLIENT_UNAUTHORIZED_ACCESS');
    expect(mocks.lock.mock.calls[0]?.[3]).toEqual({
      requireActiveStylist: true,
    });
    expect(create).not.toHaveBeenCalled();
  });

  it('refuses a pair that is not active and writes nothing', async () => {
    const { create } = setup();
    mocks.lock.mockResolvedValue({
      success: false,
      error: {
        type: 'CLIENT_UNAUTHORIZED_ACCESS',
        clientId: CLIENT_ID,
        stylistAccountId: STYLIST_ACCOUNT_ID,
      },
    });
    const result = await run();
    expect(errorType(result)).toBe('CLIENT_UNAUTHORIZED_ACCESS');
    expect(create).not.toHaveBeenCalled();
  });

  it('accepts only a session of this client shared with this stylist', async () => {
    const { findSession, create } = setup({ session: null });
    const result = await run({ session_id: 'ses_foreign' });
    expect(errorType(result)).toBe('SESSION_CONTAINER_NOT_FOUND');
    expect(findSession.mock.calls[0]?.[0].where).toEqual({
      id: 'ses_foreign',
      stylist_account_id: STYLIST_ACCOUNT_ID,
      client_account: { created_by_user_id: CLIENT_ID },
    });
    expect(create).not.toHaveBeenCalled();
  });

  it('stores the session of the pair', async () => {
    const { create } = setup();
    expect((await run({ session_id: 'ses_1' })).success).toBe(true);
    expect(create.mock.calls[0]?.[0].data).toMatchObject({
      session_id: 'ses_1',
    });
  });
});

describe('createAppointment_IO: time rules', () => {
  it('refuses a start in the past or now', async () => {
    const { create } = setup();
    for (const startsAt of [new Date(NOW.getTime() - HOUR), NOW]) {
      const result = await run({ starts_at: startsAt.toISOString() });
      expect(errorType(result)).toBe('APPOINTMENT_IN_PAST');
    }
    expect(create).not.toHaveBeenCalled();
  });

  it('refuses a start beyond the horizon and accepts the edge', async () => {
    const { create } = setup();
    const edge = new Date(
      NOW.getTime() + APPOINTMENT_CONFIG.HORIZON_DAYS * DAY
    );
    const far = await run({
      starts_at: new Date(edge.getTime() + 1000).toISOString(),
    });
    expect(errorType(far)).toBe('APPOINTMENT_TOO_FAR');
    expect(create).not.toHaveBeenCalled();
    expect((await run({ starts_at: edge.toISOString() })).success).toBe(true);
  });

  it('checks the time before it takes the lock', async () => {
    setup();
    await run({ starts_at: NOW.toISOString() });
    expect(mocks.lock).not.toHaveBeenCalled();
  });
});

describe('createAppointment_IO: a stylist writes a visit', () => {
  it('a visit for a connected client is CONFIRMED at once, the client is told', async () => {
    const { create, count } = setup({
      created: makeRow({ status: 'CONFIRMED', proposed_by: 'STYLIST' }),
    });
    const result = await run({
      currentUser: STYLIST_USER,
      counterpart_id: CLIENT_ID,
    });
    expect(result.success).toBe(true);
    expect(mocks.lock).toHaveBeenCalledWith(
      expect.anything(),
      CLIENT_ID,
      STYLIST_ACCOUNT_ID,
      { requireActiveStylist: true }
    );
    expect(create.mock.calls[0]?.[0].data).toMatchObject({
      client_user_id: CLIENT_ID,
      stylist_account_id: STYLIST_ACCOUNT_ID,
      status: 'CONFIRMED',
      proposed_by: 'STYLIST',
    });
    // Not an open request: the cap is not counted.
    expect(count).not.toHaveBeenCalled();
    expect(mocks.notify.mock.calls[0]?.[0]).toMatchObject({
      kind: 'CONFIRMED',
      recipient: 'CLIENT',
      actorSide: 'STYLIST',
    });
    if (result.success) {
      expect(result.data.appointment.my_side).toBe('STYLIST');
    }
  });

  it('a visit less than a day ahead has its reminder already spent', async () => {
    const { create } = setup();
    await run({
      currentUser: STYLIST_USER,
      counterpart_id: CLIENT_ID,
      starts_at: new Date(NOW.getTime() + 5 * HOUR).toISOString(),
    });
    expect(create.mock.calls[0]?.[0].data.reminder_sent_at).toEqual(NOW);
  });
});

describe('createAppointment_IO: guest appointment (stylist, no counterpart)', () => {
  it('is CONFIRMED with no pair lock, no cap, no notification', async () => {
    const { create, count } = setup({ created: makeGuestRow() });
    const result = await run({
      currentUser: STYLIST_USER,
      counterpart_id: undefined,
      guest_name: '  Pani z Instagrama ',
      note: 'Żel na tipsach',
    });

    expect(result.success).toBe(true);
    expect(create.mock.calls[0]?.[0].data).toMatchObject({
      stylist_account_id: STYLIST_ACCOUNT_ID,
      client_user_id: null,
      guest_name: 'Pani z Instagrama',
      status: 'CONFIRMED',
      proposed_by: 'STYLIST',
      note: 'Żel na tipsach',
    });
    expect(mocks.lock).not.toHaveBeenCalled();
    expect(count).not.toHaveBeenCalled();
    expect(mocks.notify).not.toHaveBeenCalled();
    if (result.success) {
      expect(result.data.effects).toEqual([]);
      expect(result.data.appointment).toMatchObject({
        is_guest: true,
        counterpart: null,
        pair_active: false,
        status: 'CONFIRMED',
      });
    }
  });

  it('a blank guest name is stored as null', async () => {
    const { create } = setup({ created: makeGuestRow({ guest_name: null }) });
    await run({
      currentUser: STYLIST_USER,
      counterpart_id: undefined,
      guest_name: '   ',
    });
    expect(create.mock.calls[0]?.[0].data.guest_name).toBeNull();
  });

  it('has no session: it belongs to a pair', async () => {
    const { create } = setup();
    const result = await run({
      currentUser: STYLIST_USER,
      counterpart_id: undefined,
      session_id: 'ses_1',
    });
    expect(errorType(result)).toBe('VALIDATION_ERROR');
    expect(create).not.toHaveBeenCalled();
  });

  it('still obeys the time rules', async () => {
    setup();
    const result = await run({
      currentUser: STYLIST_USER,
      counterpart_id: undefined,
      starts_at: new Date(NOW.getTime() - HOUR).toISOString(),
    });
    expect(errorType(result)).toBe('APPOINTMENT_IN_PAST');
  });
});

describe('createAppointment_IO: who may call', () => {
  it('refuses a stylist whose account is not active', async () => {
    setup();
    const expired = makeStylistCurrentUser({
      account: { account_status: 'EXPIRED' },
    });
    const result = await run({
      currentUser: expired,
      counterpart_id: CLIENT_ID,
    });
    expect(errorType(result)).toBe('UNAUTHORIZED');
    expect(result.success ? null : result.error).toMatchObject({
      reason: 'ACCOUNT_INACTIVE',
      currentStatus: 'EXPIRED',
    });
    expect(mocks.lock).not.toHaveBeenCalled();
  });

  it('refuses an EXPIRED stylist a guest appointment too, and lets an EXPIRING one write', async () => {
    const { create } = setup({ created: makeGuestRow() });
    const expired = makeStylistCurrentUser({
      account: { account_status: 'EXPIRED' },
    });
    expect(
      errorType(await run({ currentUser: expired, counterpart_id: undefined }))
    ).toBe('UNAUTHORIZED');
    expect(create).not.toHaveBeenCalled();

    const expiring = makeStylistCurrentUser({
      account: { account_status: 'EXPIRING' },
    });
    expect(
      (await run({ currentUser: expiring, counterpart_id: undefined })).success
    ).toBe(true);
  });

  it('refuses a user without an appointments role', async () => {
    setup();
    const result = await run({
      currentUser: { ...CLIENT_USER, client_account: null },
    });
    expect(errorType(result)).toBe('UNAUTHORIZED');
  });
});
