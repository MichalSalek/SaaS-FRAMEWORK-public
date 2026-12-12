/**
 * listAppointments_IO: the range rules (both ends, 62 days at most), the per-client history, the
 * "awaiting me" list, the own-side scope (a foreign appointment cannot be selected) and the mapping
 * (no e-mail, masked counterpart).
 */
import { describe, expect, it, vi } from 'vitest';
import { mockDb } from '../../../test-utils/mockApiHandler';
import {
  CLIENT_ID,
  CLIENT_USER,
  DAY,
  makeGuestRow,
  makeRow,
  NOW,
  STYLIST_ACCOUNT_ID,
  STYLIST_USER,
} from '../../../test-utils/appointment.fixture';
import { APPOINTMENT_CONFIG } from '@kernel/domain/appointment/appointment.config';
import type { AppointmentRow } from '../appointment.helper';
import { listAppointments_IO } from './appointment-list.operations';

type FindManyArgs = {
  where: Record<string, unknown>;
  select: Record<string, unknown>;
  orderBy: unknown;
  take: number;
};

const setup = ({
  listed = [] as AppointmentRow[],
  awaiting = [] as AppointmentRow[],
  pairs = [
    {
      stylist_account_id: STYLIST_ACCOUNT_ID,
      client_user_id: CLIENT_ID,
      salon_origin_account_id: null,
    },
  ] as object[],
} = {}) => {
  // The range query and the awaiting query run in parallel: tell them apart by their filter.
  const findMany = vi.fn(async (args: FindManyArgs) =>
    'status' in args.where ? awaiting : listed
  );
  const pairFindMany = vi.fn(async (_args: unknown) => pairs);
  mockDb({
    appointment: { findMany },
    clientStylistPair: { findMany: pairFindMany },
  });
  return { findMany, pairFindMany };
};

const from = NOW.toISOString();
const to = new Date(NOW.getTime() + 7 * DAY).toISOString();

const errorField = (result: Awaited<ReturnType<typeof listAppointments_IO>>) =>
  !result.success && result.error.type === 'VALIDATION_ERROR'
    ? result.error.field
    : null;

describe('listAppointments_IO: range rules', () => {
  it('needs both ends unless a client is named', async () => {
    const { findMany } = setup();
    for (const args of [{}, { from }, { to }]) {
      const result = await listAppointments_IO({
        currentUser: STYLIST_USER,
        now: NOW,
        ...args,
      });
      expect(result.success).toBe(false);
    }
    expect(findMany).not.toHaveBeenCalled();
  });

  it('rejects an unreadable date, an empty range and one over the maximum', async () => {
    setup();
    const bad = await listAppointments_IO({
      currentUser: STYLIST_USER,
      from: 'nope',
      to,
      now: NOW,
    });
    expect(errorField(bad)).toBe('from');
    const reversed = await listAppointments_IO({
      currentUser: STYLIST_USER,
      from: to,
      to: from,
      now: NOW,
    });
    expect(errorField(reversed)).toBe('to');
    const wide = await listAppointments_IO({
      currentUser: STYLIST_USER,
      from,
      to: new Date(
        NOW.getTime() + (APPOINTMENT_CONFIG.LIST_RANGE_MAX_DAYS + 1) * DAY
      ).toISOString(),
      now: NOW,
    });
    expect(errorField(wide)).toBe('to');
  });

  it('accepts exactly the maximum range', async () => {
    setup();
    const result = await listAppointments_IO({
      currentUser: STYLIST_USER,
      from,
      to: new Date(
        NOW.getTime() + APPOINTMENT_CONFIG.LIST_RANGE_MAX_DAYS * DAY
      ).toISOString(),
      now: NOW,
    });
    expect(result.success).toBe(true);
  });

  it('refuses a user without an appointments role', async () => {
    setup();
    const result = await listAppointments_IO({
      currentUser: { ...CLIENT_USER, client_account: null },
      from,
      to,
      now: NOW,
    });
    expect(!result.success && result.error.type).toBe('UNAUTHORIZED');
  });
});

describe('listAppointments_IO: scope and ordering', () => {
  it('a stylist reads only her own account, a client only her own user id', async () => {
    const { findMany } = setup();
    await listAppointments_IO({
      currentUser: STYLIST_USER,
      from,
      to,
      now: NOW,
    });
    const stylistWhere = findMany.mock.calls.map(call => call[0].where);
    expect(
      stylistWhere.every(
        where => where.stylist_account_id === STYLIST_ACCOUNT_ID
      )
    ).toBe(true);

    findMany.mockClear();
    await listAppointments_IO({ currentUser: CLIENT_USER, from, to, now: NOW });
    const clientWhere = findMany.mock.calls.map(call => call[0].where);
    expect(clientWhere.every(where => where.client_user_id === CLIENT_ID)).toBe(
      true
    );
    expect(clientWhere.some(where => 'stylist_account_id' in where)).toBe(
      false
    );
  });

  it('the range is half-open and ordered by start', async () => {
    const { findMany } = setup();
    await listAppointments_IO({
      currentUser: STYLIST_USER,
      from,
      to,
      now: NOW,
    });
    const range = findMany.mock.calls
      .map(call => call[0])
      .find(args => !('status' in args.where));
    expect(range?.where.starts_at).toEqual({
      gte: new Date(from),
      lt: new Date(to),
    });
    expect(range?.orderBy).toEqual([{ starts_at: 'asc' }, { id: 'asc' }]);
  });

  it('selects only the columns the DTO needs, never an e-mail', async () => {
    const { findMany } = setup();
    await listAppointments_IO({
      currentUser: STYLIST_USER,
      from,
      to,
      now: NOW,
    });
    const serialized = JSON.stringify(
      findMany.mock.calls.map(call => call[0].select)
    );
    expect(serialized).not.toContain('email');
    expect(serialized).not.toContain('reminder_sent_at');
  });
});

describe('listAppointments_IO: client history', () => {
  it('a stylist naming a client without a range gets the latest 50, newest first', async () => {
    const { findMany } = setup();
    const result = await listAppointments_IO({
      currentUser: STYLIST_USER,
      client_user_id: CLIENT_ID,
      now: NOW,
    });
    expect(result.success).toBe(true);
    const history = findMany.mock.calls
      .map(call => call[0])
      .find(args => !('status' in args.where));
    expect(history?.where).toEqual({
      stylist_account_id: STYLIST_ACCOUNT_ID,
      client_user_id: CLIENT_ID,
    });
    expect(history?.orderBy).toEqual([{ starts_at: 'desc' }, { id: 'desc' }]);
    expect(history?.take).toBe(APPOINTMENT_CONFIG.CLIENT_HISTORY_LIMIT);
    expect(APPOINTMENT_CONFIG.CLIENT_HISTORY_LIMIT).toBe(50);
  });

  it('with a range the filter narrows the calendar window instead', async () => {
    const { findMany } = setup();
    await listAppointments_IO({
      currentUser: STYLIST_USER,
      client_user_id: CLIENT_ID,
      from,
      to,
      now: NOW,
    });
    const args = findMany.mock.calls
      .map(call => call[0])
      .find(a => !('status' in a.where));
    expect(args?.where).toMatchObject({
      client_user_id: CLIENT_ID,
      starts_at: { gte: new Date(from), lt: new Date(to) },
    });
    expect(args?.orderBy).toEqual([{ starts_at: 'asc' }, { id: 'asc' }]);
  });

  it('a client cannot use the client filter', async () => {
    const { findMany } = setup();
    const result = await listAppointments_IO({
      currentUser: CLIENT_USER,
      client_user_id: CLIENT_ID,
      now: NOW,
    });
    expect(errorField(result)).toBe('client_user_id');
    expect(findMany).not.toHaveBeenCalled();
  });
});

describe('listAppointments_IO: awaiting me', () => {
  it('asks for future PENDING requests proposed by the other side, soonest first, capped', async () => {
    const { findMany } = setup();
    await listAppointments_IO({
      currentUser: STYLIST_USER,
      from,
      to,
      now: NOW,
    });
    const awaiting = findMany.mock.calls
      .map(call => call[0])
      .find(args => 'status' in args.where);
    expect(awaiting?.where).toEqual({
      stylist_account_id: STYLIST_ACCOUNT_ID,
      status: 'PENDING',
      proposed_by: 'CLIENT',
      starts_at: { gt: NOW },
    });
    expect(awaiting?.take).toBe(APPOINTMENT_CONFIG.AWAITING_LIMIT);
    expect(APPOINTMENT_CONFIG.AWAITING_LIMIT).toBe(50);

    findMany.mockClear();
    await listAppointments_IO({ currentUser: CLIENT_USER, from, to, now: NOW });
    const mine = findMany.mock.calls
      .map(call => call[0])
      .find(args => 'status' in args.where);
    expect(mine?.where).toMatchObject({
      client_user_id: CLIENT_ID,
      proposed_by: 'STYLIST',
    });
  });

  it('ignores the range and the client filter', async () => {
    const { findMany } = setup();
    await listAppointments_IO({
      currentUser: STYLIST_USER,
      client_user_id: CLIENT_ID,
      from,
      to,
      now: NOW,
    });
    const awaiting = findMany.mock.calls
      .map(call => call[0])
      .find(args => 'status' in args.where);
    expect(awaiting?.where).not.toHaveProperty('client_user_id');
    expect(awaiting?.where.starts_at).toEqual({ gt: NOW });
  });
});

describe('listAppointments_IO: mapping', () => {
  it('maps rows from the caller side with names only and flags awaiting_me', async () => {
    const pending = makeRow();
    setup({
      listed: [pending, makeGuestRow({ id: 'apt_guest' })],
      awaiting: [pending],
    });
    const result = await listAppointments_IO({
      currentUser: STYLIST_USER,
      from,
      to,
      now: NOW,
    });
    expect(result.success).toBe(true);
    if (!result.success) {
      return;
    }
    expect(result.data.appointments.map(a => a.id)).toEqual([
      'apt_1',
      'apt_guest',
    ]);
    expect(result.data.awaiting_me.map(a => a.id)).toEqual(['apt_1']);
    expect(result.data.awaiting_me[0]).toMatchObject({
      awaiting_me: true,
      pair_active: true,
      my_side: 'STYLIST',
    });
    expect(result.data.appointments[1]).toMatchObject({
      is_guest: true,
      counterpart: null,
      pair_active: false,
    });
    expect(JSON.stringify(result.data)).not.toContain('email');
  });

  it('pair_active is false when the pair is no longer active', async () => {
    setup({ listed: [makeRow()], pairs: [] });
    const result = await listAppointments_IO({
      currentUser: STYLIST_USER,
      from,
      to,
      now: NOW,
    });
    expect(result.success && result.data.appointments[0]?.pair_active).toBe(
      false
    );
  });

  it('asks for the pairs of all rows in ONE query, none for guests only', async () => {
    const { pairFindMany } = setup({
      listed: [makeRow(), makeRow({ id: 'apt_2' })],
      awaiting: [makeRow()],
    });
    await listAppointments_IO({
      currentUser: STYLIST_USER,
      from,
      to,
      now: NOW,
    });
    expect(pairFindMany).toHaveBeenCalledTimes(1);

    const guestOnly = setup({ listed: [makeGuestRow()] });
    await listAppointments_IO({
      currentUser: STYLIST_USER,
      from,
      to,
      now: NOW,
    });
    expect(guestOnly.pairFindMany).not.toHaveBeenCalled();
  });
});
