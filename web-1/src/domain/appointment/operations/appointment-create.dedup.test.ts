/**
 * createAppointment_IO: a repeat of the same request inside the dedup window (double tap, client
 * retry, second device) returns the first appointment. The parallel case on real Postgres:
 * tests/postgres/appointment-lock.pg.test.ts.
 */
import { describe, expect, it, vi } from 'vitest';
import { mockDb } from '../../../test-utils/mockApiHandler';
import {
  CLIENT_ID,
  CLIENT_USER,
  DAY,
  makeRow,
  NOW,
  STYLIST_ACCOUNT_ID,
} from '../../../test-utils/appointment.fixture';
import {
  APPOINTMENT_CREATE_DEDUP_WINDOW_MS,
  createAppointment_IO,
} from './appointment-create.operation';

const mocks = vi.hoisted(() => ({
  lock: vi.fn(async () => ({ success: true, data: true })),
  notify: vi.fn(async () => []),
}));

vi.mock('@domain/visit/operations/visit-common.operations', () => ({
  requireActivePairingLocked_IO: mocks.lock,
}));
vi.mock('../appointment-notify.helper', () => ({
  collectAppointmentNotifications: mocks.notify,
  scheduleAppointmentEffects: vi.fn(),
}));

const START = new Date(NOW.getTime() + 3 * DAY).toISOString();

describe('createAppointment_IO: dedup window', () => {
  it('returns the first appointment: no second row, no second notification', async () => {
    const first = makeRow();
    const create = vi.fn();
    const findFirst = vi.fn(
      async (_args: { where: Record<string, unknown> }) => first
    );
    mockDb({
      appointment: { create, findFirst, count: async () => 0 },
      clientStylistPair: { findMany: async () => [] },
    });

    const result = await createAppointment_IO({
      currentUser: CLIENT_USER,
      counterpart_id: STYLIST_ACCOUNT_ID,
      starts_at: START,
      now: NOW,
    });

    expect(result.success).toBe(true);
    if (result.success) {
      expect(result.data.appointment.id).toBe(first.id);
      expect(result.data.effects).toEqual([]);
    }
    expect(findFirst.mock.calls[0]?.[0].where).toMatchObject({
      stylist_account_id: STYLIST_ACCOUNT_ID,
      client_user_id: CLIENT_ID,
      starts_at: new Date(START),
      proposed_by: 'CLIENT',
      status: 'PENDING',
      created_at: {
        gte: new Date(NOW.getTime() - APPOINTMENT_CREATE_DEDUP_WINDOW_MS),
      },
    });
    expect(create).not.toHaveBeenCalled();
    expect(mocks.notify).not.toHaveBeenCalled();
  });
});
