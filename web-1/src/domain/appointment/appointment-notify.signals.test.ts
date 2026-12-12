/**
 * writeAppointmentSignal gates: a CANCELLED notice outlives the pair (both people active is enough),
 * every other kind needs the ACTIVE pair, and a side that hid the pair (hidden_at) is muted for
 * REQUESTED, CONFIRMED and DECLINED, and a muting stylist is also not told when the client withdraws
 * her request (CANCELLED toward the stylist). RESCHEDULED, REMINDER and a CANCELLED visit toward the
 * client always arrive. Routing and dedup: appointment-notify.helper.test.ts.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { AppointmentNotifyKind } from '@kernel/domain/appointment/appointment.policy';

const mocks = vi.hoisted(() => {
  const tx = {
    appointment: { findUnique: vi.fn() },
    clientStylistPair: { findMany: vi.fn(), findUnique: vi.fn() },
  };
  return {
    tx,
    create: vi.fn(),
    push: vi.fn(),
    enqueue: vi.fn(),
    kick: vi.fn(),
  };
});
vi.mock(
  '@domain/notifications/operations/notification-write.operations',
  () => ({ createOrRearmNotification_IO: mocks.create })
);
vi.mock('@domain/notifications/push/push-dispatch.service', () => ({
  dispatchPushForNotification_IO: mocks.push,
}));
vi.mock('@app/email-handler/outbox/email-outbox', () => ({
  enqueueEmailOutboxTx: mocks.enqueue,
  kickEmailOutbox: (ids: string[]) => () => mocks.kick(ids),
}));
vi.mock('@app/runtime/run-after-response', () => ({
  runAfterResponse: (task: () => Promise<void>) => void task(),
}));
vi.mock('@app/debugger/error-handler', () => ({ reportIssueBackend: vi.fn() }));
import {
  collectAppointmentNotifications,
  writeAppointmentSignal,
} from './appointment-notify.helper';
import {
  CLIENT_ID,
  makeRow,
  NOW,
  STYLIST_ACCOUNT_ID,
} from '../../test-utils/appointment.fixture';

const tx = mocks.tx as never;
const STYLIST_USER_ID = 'stylist-user-1';

const event = (
  kind: AppointmentNotifyKind,
  recipient: 'STYLIST' | 'CLIENT'
) => ({
  kind,
  recipient,
  actorUserId: recipient === 'STYLIST' ? CLIENT_ID : STYLIST_USER_ID,
  actorSide:
    recipient === 'STYLIST' ? ('CLIENT' as const) : ('STYLIST' as const),
});

const parties = (
  over: { clientActive?: boolean; stylistActive?: boolean } = {}
) => ({
  client_user: { name: 'Ala Kowalska', is_active: over.clientActive ?? true },
  stylist_account: {
    display_name: 'Studio Ewy',
    business_name: null,
    created_by_user_id: STYLIST_USER_ID,
    created_by_user: { name: 'Ewa', is_active: over.stylistActive ?? true },
  },
});

beforeEach(() => {
  vi.clearAllMocks();
  mocks.tx.clientStylistPair.findMany.mockResolvedValue([
    {
      stylist_account_id: STYLIST_ACCOUNT_ID,
      client_user_id: CLIENT_ID,
      salon_origin_account_id: null,
    },
  ]);
  mocks.tx.clientStylistPair.findUnique.mockResolvedValue({
    client_hidden_at: null,
    stylist_hidden_at: null,
  });
  mocks.tx.appointment.findUnique.mockResolvedValue(parties());
  mocks.create.mockImplementation(async (input: { userId: string }) => ({
    success: true,
    data: { created: true, notification: { user_id: input.userId } },
  }));
  mocks.enqueue.mockResolvedValue('mail-1');
  mocks.push.mockResolvedValue({});
});

describe('after the pair ended', () => {
  it('an ended pair does not silence a CANCELLED notice while both people are active', async () => {
    mocks.tx.clientStylistPair.findMany.mockResolvedValue([]); // no ACTIVE pair
    for (const recipient of ['CLIENT', 'STYLIST'] as const) {
      mocks.create.mockClear();
      mocks.enqueue.mockClear();
      const effects = await collectAppointmentNotifications(
        event('CANCELLED', recipient),
        makeRow({ status: 'CANCELLED' }),
        tx
      );
      expect(mocks.create).toHaveBeenCalledTimes(1);
      expect(mocks.enqueue.mock.calls[0]?.[1]).toMatchObject({
        templateId: 'appointment-cancelled',
      });
      expect(effects).toHaveLength(2);
    }
    expect(mocks.tx.clientStylistPair.findMany).not.toHaveBeenCalled();
  });

  it('a CANCELLED notice is silent when either person is deactivated, pair or not', async () => {
    mocks.tx.clientStylistPair.findMany.mockResolvedValue([]);
    mocks.tx.appointment.findUnique.mockResolvedValue(
      parties({ clientActive: false })
    );
    expect(
      await collectAppointmentNotifications(
        event('CANCELLED', 'STYLIST'),
        makeRow(),
        tx
      )
    ).toEqual([]);
    mocks.tx.appointment.findUnique.mockResolvedValue(
      parties({ stylistActive: false })
    );
    expect(
      await collectAppointmentNotifications(
        event('CANCELLED', 'CLIENT'),
        makeRow(),
        tx
      )
    ).toEqual([]);
    expect(mocks.create).not.toHaveBeenCalled();
    expect(mocks.enqueue).not.toHaveBeenCalled();
  });

  it('every other kind still needs the ACTIVE pair', async () => {
    mocks.tx.clientStylistPair.findMany.mockResolvedValue([]);
    for (const kind of [
      'REQUESTED',
      'CONFIRMED',
      'DECLINED',
      'RESCHEDULED',
    ] as const) {
      expect(
        await collectAppointmentNotifications(
          event(kind, 'CLIENT'),
          makeRow(),
          tx
        )
      ).toEqual([]);
    }
    expect(mocks.create).not.toHaveBeenCalled();
  });
});

describe('a muted pair (hidden_at)', () => {
  const MUTED = ['REQUESTED', 'CONFIRMED', 'DECLINED'] as const;
  const hide = (side: 'CLIENT' | 'STYLIST') =>
    mocks.tx.clientStylistPair.findUnique.mockResolvedValue({
      client_hidden_at: side === 'CLIENT' ? NOW : null,
      stylist_hidden_at: side === 'STYLIST' ? NOW : null,
    });

  it.each(MUTED)(
    '%s writes nothing for a recipient who hid the pair',
    async kind => {
      for (const recipient of ['CLIENT', 'STYLIST'] as const) {
        hide(recipient);
        expect(
          await collectAppointmentNotifications(
            event(kind, recipient),
            makeRow(),
            tx
          )
        ).toEqual([]);
      }
      expect(mocks.create).not.toHaveBeenCalled();
      expect(mocks.enqueue).not.toHaveBeenCalled();
    }
  );

  it.each(MUTED)(
    '%s still reaches the side that did NOT hide the pair',
    async kind => {
      hide('STYLIST');
      await collectAppointmentNotifications(
        event(kind, 'CLIENT'),
        makeRow(),
        tx
      );
      hide('CLIENT');
      await collectAppointmentNotifications(
        event(kind, 'STYLIST'),
        makeRow(),
        tx
      );
      expect(mocks.create).toHaveBeenCalledTimes(2);
    }
  );

  it('RESCHEDULED, REMINDER and a CANCELLED visit toward the client still reach a recipient who hid the pair', async () => {
    hide('CLIENT');
    await collectAppointmentNotifications(
      event('RESCHEDULED', 'CLIENT'),
      makeRow({ status: 'CONFIRMED' }),
      tx
    );
    // The stylist cancelled a CONFIRMED visit: the client hears it even though she hid the pair.
    await collectAppointmentNotifications(
      event('CANCELLED', 'CLIENT'),
      makeRow({ status: 'CANCELLED', cancelled_by: 'STYLIST' }),
      tx
    );
    hide('STYLIST');
    await writeAppointmentSignal(tx, makeRow({ status: 'CONFIRMED' }), {
      kind: 'REMINDER',
      recipient: 'STYLIST',
      now: NOW,
    });
    hide('CLIENT');
    await writeAppointmentSignal(tx, makeRow({ status: 'CONFIRMED' }), {
      kind: 'REMINDER',
      recipient: 'CLIENT',
      now: NOW,
    });
    expect(mocks.create).toHaveBeenCalledTimes(4);
    expect(mocks.tx.clientStylistPair.findUnique).toHaveBeenCalledTimes(0);
  });

  it('a client withdrawing a pending request tells a stylist who hid the pair nothing', async () => {
    hide('STYLIST');
    const effects = await collectAppointmentNotifications(
      event('CANCELLED', 'STYLIST'),
      makeRow({ status: 'CANCELLED', cancelled_by: 'CLIENT' }),
      tx
    );
    expect(effects).toEqual([]);
    expect(mocks.create).not.toHaveBeenCalled();
    expect(mocks.enqueue).not.toHaveBeenCalled();
    expect(mocks.push).not.toHaveBeenCalled();
  });

  it('the same withdrawal reaches a stylist who did not hide the pair (bell, push, mail)', async () => {
    hide('CLIENT'); // the client's own hiding does not mute the stylist
    const effects = await collectAppointmentNotifications(
      event('CANCELLED', 'STYLIST'),
      makeRow({ status: 'CANCELLED', cancelled_by: 'CLIENT' }),
      tx
    );
    expect(mocks.create).toHaveBeenCalledTimes(1);
    expect(mocks.enqueue.mock.calls[0]?.[1]).toMatchObject({
      templateId: 'appointment-cancelled',
    });
    expect(effects).toHaveLength(2);
  });
});
