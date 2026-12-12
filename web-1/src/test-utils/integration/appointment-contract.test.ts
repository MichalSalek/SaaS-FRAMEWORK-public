/**
 * Appointment handlers bound through `defineEndpoint(APPOINTMENT_CONTRACTS.KEY)`, running the REAL
 * operations over a stubbed database. What is covered: the BOOKING_ENABLED guard (404 on all four; the
 * anonymous / invalid-body / wrong-verb cases: appointment-flag-off.test.ts),
 * the verdict for a caller who is not a side of the appointment (404, same as a missing id), the
 * revision fence (409), the guest rule for a client (400) and the documented success events. The
 * pair lock, the row-level races and the CHECK constraints need a real database:
 * tests/postgres/appointment.pg.test.ts.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest';
import createHandler from '../../pages/api/v1/appointment/create/index';
import listHandler from '../../pages/api/v1/appointment/list/index';
import proposeHandler from '../../pages/api/v1/appointment/propose-time/index';
import setStatusHandler from '../../pages/api/v1/appointment/set-status/index';
import { invalidateFeatureFlagCache } from '@app/feature-flags/feature-flags.cache';
import { FEATURE_FLAG_KEYS } from '@kernel/domain/feature-flags/feature-flags.config';
import { APP_EVENTS } from '@kernel/domain/events/app-events.const';
import { mockApiHandler, mockDb } from '../mockApiHandler';
import { __setCurrentUser, __setPermission } from '../setup';
import { makeClientCurrentUser, makeCurrentUserOutput } from '../fixtures';
import type { AppointmentRow } from '@domain/appointment/appointment.helper';
import type * as visitCommon from '@domain/visit/operations/visit-common.operations';
import {
  CLIENT_USER,
  DAY,
  makeLiveRow,
  STYLIST_ACCOUNT_ID,
  STYLIST_USER,
} from '../appointment.fixture';

const seams = vi.hoisted(() => ({ schedule: vi.fn(), lockPair: vi.fn() }));

// The notification work owns this module; the handlers only need its two entry points.
vi.mock('@domain/appointment/appointment-notify.helper', () => ({
  collectAppointmentNotifications: async () => [],
  scheduleAppointmentEffects: seams.schedule,
}));
// The pair lock is raw SQL (proved on PostgreSQL); here the pair is ACTIVE.
vi.mock(
  '@domain/visit/operations/visit-common.operations',
  async importOriginal => ({
    ...(await importOriginal<typeof visitCommon>()),
    requireActivePairingLocked_IO: seams.lockPair,
  })
);

const EVENTS = APP_EVENTS.INFO.APPOINTMENT;

const inDays = (d: number) => new Date(Date.now() + d * DAY).toISOString();

type Stub = ReturnType<typeof stubDb>;

/** One stateful appointment row behind `tx.appointment`, plus the flag and the pair lookups. */
const stubDb = (flagOn: boolean, initial: AppointmentRow) => {
  const state = { row: initial };
  const appointment = {
    findUnique: vi.fn(async () => state.row),
    findFirst: vi.fn(async () => null), // the create's dedup lookup
    findMany: vi.fn(async () => [state.row]),
    count: vi.fn(async () => 0),
    create: vi.fn(async () => state.row),
    updateMany: vi.fn(
      async ({
        data,
      }: {
        data: Record<string, unknown>;
      }): Promise<{ count: number }> => {
        const { revision, ...rest } = data;
        state.row = {
          ...state.row,
          ...rest,
          revision:
            revision === undefined
              ? state.row.revision
              : state.row.revision + 1,
        } as AppointmentRow;
        return { count: 1 };
      }
    ),
  };
  mockDb({
    featureFlag: {
      findMany: async () => [
        { key: FEATURE_FLAG_KEYS.BOOKING_ENABLED, is_enabled: flagOn },
      ],
    },
    impersonationBackup: { findFirst: async () => null },
    appointment,
    clientStylistPair: { findMany: async () => [] },
    sessionContainer: { findFirst: async () => ({ id: 'session_1' }) },
  });
  return { state, appointment };
};

const asClient = (id = CLIENT_USER.id) =>
  __setCurrentUser(
    makeCurrentUserOutput(
      id === CLIENT_USER.id
        ? CLIENT_USER
        : makeClientCurrentUser({ user: { id } })
    )
  );
const asStylist = () => __setCurrentUser(makeCurrentUserOutput(STYLIST_USER));

const REQUESTS = [
  ['create', createHandler, { method: 'POST', body: { starts_at: inDays(3) } }],
  [
    'set-status',
    setStatusHandler,
    {
      method: 'POST',
      body: { appointment_id: 'apt_1', revision: 1, action: 'CANCEL' },
    },
  ],
  [
    'propose-time',
    proposeHandler,
    {
      method: 'POST',
      body: { appointment_id: 'apt_1', revision: 1, starts_at: inDays(5) },
    },
  ],
  ['list', listHandler, { method: 'GET', query: {} }],
] as const;

describe('appointments through the API contract', () => {
  let db: Stub;

  beforeEach(() => {
    invalidateFeatureFlagCache();
    seams.schedule.mockReset();
    seams.lockPair.mockReset();
    seams.lockPair.mockResolvedValue({ success: true, data: true });
    __setPermission(true);
    asClient();
    db = stubDb(true, makeLiveRow());
  });

  describe('flag OFF', () => {
    it.each(REQUESTS)(
      '%s: 404 NOT_FOUND and the operation never runs',
      async (_name, handler, request) => {
        db = stubDb(false, makeLiveRow());
        asStylist();
        const { status, event } = await mockApiHandler(handler, {
          ...request,
        });
        expect(status).toBe(404);
        expect(event).toBe(APP_EVENTS.INFO.APPLICATION.NOT_FOUND);
        for (const fn of Object.values(db.appointment)) {
          expect(fn).not.toHaveBeenCalled();
        }
        expect(seams.schedule).not.toHaveBeenCalled();
      }
    );
  });

  describe('a caller who is not a side of the appointment', () => {
    it('another client: set-status and propose-time are the same 404 as a missing id', async () => {
      asClient('usr_other_client');
      const cancel = await mockApiHandler(setStatusHandler, {
        method: 'POST',
        body: { appointment_id: 'apt_1', revision: 1, action: 'CANCEL' },
      });
      const propose = await mockApiHandler(proposeHandler, {
        method: 'POST',
        body: { appointment_id: 'apt_1', revision: 1, starts_at: inDays(5) },
      });
      expect(cancel.status).toBe(404);
      expect(cancel.event).toBe(EVENTS.APPOINTMENT_NOT_FOUND);
      expect(propose.status).toBe(404);
      expect(propose.event).toBe(EVENTS.APPOINTMENT_NOT_FOUND);
      expect(db.state.row.status).toBe('PENDING');
    });

    it('another stylist: 404, nothing written', async () => {
      db = stubDb(
        true,
        makeLiveRow({ stylist_account_id: 'acc_someone_else' })
      );
      asStylist();
      const { status, event } = await mockApiHandler(setStatusHandler, {
        method: 'POST',
        body: { appointment_id: 'apt_1', revision: 1, action: 'DECLINE' },
      });
      expect(status).toBe(404);
      expect(event).toBe(EVENTS.APPOINTMENT_NOT_FOUND);
      expect(db.appointment.updateMany).not.toHaveBeenCalled();
    });

    it('a missing appointment looks the same', async () => {
      db.appointment.findUnique.mockResolvedValue(null as never);
      const { status, event } = await mockApiHandler(setStatusHandler, {
        method: 'POST',
        body: { appointment_id: 'nope', revision: 1, action: 'CANCEL' },
      });
      expect(status).toBe(404);
      expect(event).toBe(EVENTS.APPOINTMENT_NOT_FOUND);
    });

    it('list reads only the caller own side', async () => {
      await mockApiHandler(listHandler, {
        method: 'GET',
        query: { from: inDays(0), to: inDays(7) },
      });
      for (const [args] of db.appointment.findMany.mock.calls as unknown as [
        { where: Record<string, unknown> },
      ][]) {
        expect(args.where).toMatchObject({ client_user_id: CLIENT_USER.id });
      }
      expect(db.appointment.findMany).toHaveBeenCalledTimes(2);
    });
  });

  describe('the revision fence', () => {
    it('a stale revision is 409 APPOINTMENT_STALE and writes nothing', async () => {
      db = stubDb(true, makeLiveRow({ revision: 3 }));
      const { status, event } = await mockApiHandler(setStatusHandler, {
        method: 'POST',
        body: { appointment_id: 'apt_1', revision: 1, action: 'CANCEL' },
      });
      expect(status).toBe(409);
      expect(event).toBe(EVENTS.APPOINTMENT_STALE);
      expect(db.appointment.updateMany).not.toHaveBeenCalled();
      expect(seams.schedule).not.toHaveBeenCalled();
    });

    it('the conditional UPDATE matching no row is also STALE', async () => {
      db.appointment.updateMany.mockResolvedValue({ count: 0 });
      db.appointment.count.mockResolvedValue(1); // the row is still there: moved on, not gone
      const { status, event } = await mockApiHandler(setStatusHandler, {
        method: 'POST',
        body: { appointment_id: 'apt_1', revision: 1, action: 'CANCEL' },
      });
      expect(status).toBe(409);
      expect(event).toBe(EVENTS.APPOINTMENT_STALE);
    });

    it('propose-time on a stale revision is 409 too', async () => {
      db = stubDb(true, makeLiveRow({ revision: 2 }));
      const { status, event } = await mockApiHandler(proposeHandler, {
        method: 'POST',
        body: { appointment_id: 'apt_1', revision: 1, starts_at: inDays(5) },
      });
      expect(status).toBe(409);
      expect(event).toBe(EVENTS.APPOINTMENT_STALE);
    });
  });

  describe('create', () => {
    it('a client cannot create a guest appointment: 400, nothing stored', async () => {
      const { status, event } = await mockApiHandler(createHandler, {
        method: 'POST',
        body: { starts_at: inDays(3) },
      });
      expect(status).toBe(400);
      expect(event).toBe('VALIDATION_FAILED');
      expect(db.appointment.create).not.toHaveBeenCalled();
    });

    it('a client cannot smuggle a guest name into a request for her stylist', async () => {
      const { status } = await mockApiHandler(createHandler, {
        method: 'POST',
        body: {
          starts_at: inDays(3),
          counterpart_id: STYLIST_ACCOUNT_ID,
          guest_name: 'Ktoś inny',
        },
      });
      expect(status).toBe(201);
      const stored = (
        db.appointment.create.mock.calls as unknown as [
          { data: Record<string, unknown> },
        ][]
      )[0]?.[0].data;
      expect(stored).toMatchObject({ client_user_id: CLIENT_USER.id });
      expect(stored).not.toHaveProperty('guest_name');
    });

    it('a start in the past is 422 APPOINTMENT_IN_PAST', async () => {
      const { status, event } = await mockApiHandler(createHandler, {
        method: 'POST',
        body: { starts_at: inDays(-1), counterpart_id: STYLIST_ACCOUNT_ID },
      });
      expect(status).toBe(422);
      expect(event).toBe(EVENTS.APPOINTMENT_IN_PAST);
    });

    it('the open-request cap is 409 APPOINTMENT_OPEN_LIMIT', async () => {
      db.appointment.count.mockResolvedValue(3);
      const { status, event } = await mockApiHandler(createHandler, {
        method: 'POST',
        body: { starts_at: inDays(3), counterpart_id: STYLIST_ACCOUNT_ID },
      });
      expect(status).toBe(409);
      expect(event).toBe(EVENTS.APPOINTMENT_OPEN_LIMIT);
    });

    it('a stylist may write a guest visit: 201, CONFIRMED, nobody to notify', async () => {
      asStylist();
      db = stubDb(
        true,
        makeLiveRow({
          client_user_id: null,
          client_user: null,
          guest_name: 'Pani z Instagrama',
          status: 'CONFIRMED',
          proposed_by: 'STYLIST',
        })
      );
      const { status, event } = await mockApiHandler(createHandler, {
        method: 'POST',
        body: { starts_at: inDays(3), guest_name: 'Pani z Instagrama' },
      });
      expect(status).toBe(201);
      expect(event).toBe(EVENTS.APPOINTMENT_CREATED);
      expect(seams.lockPair).not.toHaveBeenCalled();
    });
  });

  describe('success events', () => {
    it('create: 201 APPOINTMENT_CREATED, the effects go to the scheduler once', async () => {
      const { status, event, data } = await mockApiHandler<{
        appointment: { id: string; status: string };
      }>(createHandler, {
        method: 'POST',
        body: { starts_at: inDays(3), counterpart_id: STYLIST_ACCOUNT_ID },
      });
      expect(status).toBe(201);
      expect(event).toBe(EVENTS.APPOINTMENT_CREATED);
      expect(data.appointment).toMatchObject({
        id: 'apt_1',
        status: 'PENDING',
      });
      expect(seams.schedule).toHaveBeenCalledTimes(1);
      expect(seams.schedule).toHaveBeenCalledWith([]);
    });

    it('set-status: 200 APPOINTMENT_STATUS_CHANGED, the client withdrawing her own request', async () => {
      const { status, event, data } = await mockApiHandler<{
        appointment: { status: string; revision: number };
      }>(setStatusHandler, {
        method: 'POST',
        body: { appointment_id: 'apt_1', revision: 1, action: 'CANCEL' },
      });
      expect(status).toBe(200);
      expect(event).toBe(EVENTS.APPOINTMENT_STATUS_CHANGED);
      expect(data.appointment).toMatchObject({
        status: 'CANCELLED',
        revision: 1,
      });
      expect(seams.schedule).toHaveBeenCalledTimes(1);
    });

    it.each([
      ['stylist', asStylist, 200, EVENTS.APPOINTMENT_TIME_PROPOSED, 1],
      ['client', asClient, 409, EVENTS.APPOINTMENT_TRANSITION_NOT_ALLOWED, 0],
    ] as const)(
      'propose-time by the %s: %i %s, the stylist books it CONFIRMED and the client is refused',
      async (_who, actAs, expectedStatus, expectedEvent, writes) => {
        db = stubDb(
          true,
          makeLiveRow({ status: 'CONFIRMED', proposed_by: 'STYLIST' })
        );
        actAs();
        const { status, event } = await mockApiHandler(proposeHandler, {
          method: 'POST',
          body: { appointment_id: 'apt_1', revision: 1, starts_at: inDays(8) },
        });
        expect([status, event]).toEqual([expectedStatus, expectedEvent]);
        expect(db.appointment.updateMany).toHaveBeenCalledTimes(writes);
        expect(seams.schedule).toHaveBeenCalledTimes(writes);
      }
    );

    it('list: 200 APPOINTMENTS_FETCHED', async () => {
      const { status, event, data } = await mockApiHandler<{
        appointments: unknown[];
        awaiting_me: unknown[];
      }>(listHandler, {
        method: 'GET',
        query: { from: inDays(0), to: inDays(7) },
      });
      expect(status).toBe(200);
      expect(event).toBe(EVENTS.APPOINTMENTS_FETCHED);
      expect(data.appointments).toHaveLength(1);
    });
  });
});
