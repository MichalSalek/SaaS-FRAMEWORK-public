import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { AppointmentNotifyKind } from '@kernel/domain/appointment/appointment.policy';
import { AccountTypeValue } from '@kernel/models/db_models.generated.dto';
import { NotificationTypeValue } from '@kernel/models/notifications/notifications.dto';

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
  makeGuestRow,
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

describe('who gets what', () => {
  // The recipient hears the OTHER person; every kind but DECLINED is mailed too.
  const MAIL: Partial<Record<AppointmentNotifyKind, string>> = {
    REQUESTED: 'appointment-requested',
    CONFIRMED: 'appointment-confirmed',
    RESCHEDULED: 'appointment-rescheduled',
    CANCELLED: 'appointment-cancelled',
  };
  const CASES = [
    ['REQUESTED', 'STYLIST'],
    ['CONFIRMED', 'CLIENT'],
    ['CONFIRMED', 'STYLIST'],
    ['DECLINED', 'CLIENT'],
    ['DECLINED', 'STYLIST'],
    ['RESCHEDULED', 'CLIENT'], // only the stylist moves a time, so only the client hears it
    ['CANCELLED', 'CLIENT'],
    ['CANCELLED', 'STYLIST'],
  ] as const;

  it.each(CASES)(
    '%s to %s: bell, deferred push, mail when due',
    async (kind, recipient) => {
      const toClient = recipient === 'CLIENT';
      const userId = toClient ? CLIENT_ID : STYLIST_USER_ID;
      const template = MAIL[kind];
      const effects = await collectAppointmentNotifications(
        event(kind, recipient),
        makeRow({ revision: 3 }),
        tx
      );
      expect(mocks.create).toHaveBeenCalledTimes(1);
      expect(mocks.create).toHaveBeenCalledWith(
        expect.objectContaining({
          userId,
          recipientRole: toClient
            ? AccountTypeValue.CLIENT
            : AccountTypeValue.STYLIST,
          type: NotificationTypeValue[`APPOINTMENT_${kind}`],
          actorName: toClient ? 'Studio Ewy' : 'Ala Kowalska',
          dedupKey: `APPOINTMENT_${kind}:apt_1:3`,
          targetPath: '/app/appointments',
          rearm: false,
        }),
        mocks.tx
      );
      if (template) {
        expect(mocks.enqueue.mock.calls[0]?.[1]).toMatchObject({
          userId,
          accountId: STYLIST_ACCOUNT_ID,
          ruleId: template,
          templateId: template,
          occurrence: 'apt_1:3',
          // The stored start is an instant, never formatted text.
          vars: {
            startsAt: makeRow().starts_at.toISOString(),
            // The mail adds "Add to calendar" for the client side only.
            recipientSide: toClient ? 'CLIENT' : 'STYLIST',
          },
        });
      } else {
        expect(mocks.enqueue).not.toHaveBeenCalled();
      }
      expect(effects).toHaveLength(template ? 2 : 1); // push (+ outbox kick)
      // Nothing is sent before the commit: effects are deferred.
      expect(mocks.push).not.toHaveBeenCalled();
      expect(mocks.kick).not.toHaveBeenCalled();
      await effects[0]?.();
      expect(mocks.push).toHaveBeenCalledWith(
        expect.objectContaining({ userId })
      );
    }
  );

  it('RESCHEDULED mails the client the NEW start under the new revision and its own subject key', async () => {
    const moved = new Date(NOW.getTime() + 5 * 24 * 3_600_000);
    await collectAppointmentNotifications(
      event('RESCHEDULED', 'CLIENT'),
      makeRow({ status: 'CONFIRMED', revision: 2, starts_at: moved }),
      tx
    );
    expect(mocks.enqueue.mock.calls[0]?.[1]).toMatchObject({
      userId: CLIENT_ID,
      ruleId: 'appointment-rescheduled',
      templateId: 'appointment-rescheduled',
      subjectKey: 'email.appointment.rescheduled.subject',
      occurrence: 'apt_1:2',
      vars: {
        revision: '2',
        startsAt: moved.toISOString(),
        otherName: 'Studio Ewy',
      },
    });
  });

  it('puts the optional length and note into the mail vars only when set', async () => {
    await collectAppointmentNotifications(
      event('REQUESTED', 'STYLIST'),
      makeRow({ duration_minutes: null, note: null }),
      tx
    );
    expect(mocks.enqueue.mock.calls[0]?.[1].vars).not.toHaveProperty(
      'durationMinutes'
    );
    expect(mocks.enqueue.mock.calls[0]?.[1].vars).not.toHaveProperty('note');
    mocks.enqueue.mockClear();
    await collectAppointmentNotifications(
      event('REQUESTED', 'STYLIST'),
      makeRow({ duration_minutes: 90, note: 'Hybryda' }),
      tx
    );
    expect(mocks.enqueue.mock.calls[0]?.[1].vars).toMatchObject({
      durationMinutes: '90',
      note: 'Hybryda',
    });
  });

  it('a nameless stylist (no display name, business or user name) gives a null actor name', async () => {
    mocks.tx.appointment.findUnique.mockResolvedValue({
      client_user: { name: '', is_active: true },
      stylist_account: {
        display_name: ' ',
        business_name: null,
        created_by_user_id: STYLIST_USER_ID,
        created_by_user: { name: null, is_active: true },
      },
    });
    await collectAppointmentNotifications(
      event('CONFIRMED', 'CLIENT'),
      makeRow(),
      tx
    );
    expect(mocks.create).toHaveBeenCalledWith(
      expect.objectContaining({ actorName: null }),
      mocks.tx
    );
  });
});

describe('who stays silent', () => {
  it('a guest appointment emits nothing, whatever the caller passes', async () => {
    for (const kind of [
      'REQUESTED',
      'CONFIRMED',
      'DECLINED',
      'RESCHEDULED',
      'CANCELLED',
    ] as const) {
      expect(
        await collectAppointmentNotifications(
          event(kind, 'STYLIST'),
          makeGuestRow(),
          tx
        )
      ).toEqual([]);
      expect(
        await collectAppointmentNotifications(
          event(kind, 'CLIENT'),
          makeGuestRow(),
          tx
        )
      ).toEqual([]);
    }
    expect(mocks.create).not.toHaveBeenCalled();
    expect(mocks.enqueue).not.toHaveBeenCalled();
    expect(mocks.tx.clientStylistPair.findMany).not.toHaveBeenCalled();
  });

  it('an ended pair, or a deactivated person, gets no bell, push or mail', async () => {
    mocks.tx.clientStylistPair.findMany.mockResolvedValue([]); // loadActivePairKeys filters ACTIVE + active users
    expect(
      await collectAppointmentNotifications(
        event('CONFIRMED', 'CLIENT'),
        makeRow(),
        tx
      )
    ).toEqual([]);
    expect(mocks.create).not.toHaveBeenCalled();
    expect(mocks.enqueue).not.toHaveBeenCalled();
  });

  it('a repeated write (dedup hit) pushes nothing and queues no second mail', async () => {
    mocks.create.mockResolvedValue({
      success: true,
      data: { created: false, notification: { user_id: CLIENT_ID } },
    });
    mocks.enqueue.mockResolvedValue(null);
    expect(
      await collectAppointmentNotifications(
        event('CONFIRMED', 'CLIENT'),
        makeRow(),
        tx
      )
    ).toEqual([]);
  });

  it('a failed bell write throws so the whole transaction rolls back', async () => {
    mocks.create.mockResolvedValue({
      success: false,
      error: { type: 'DATABASE_ERROR' },
    });
    await expect(
      collectAppointmentNotifications(
        event('CONFIRMED', 'CLIENT'),
        makeRow(),
        tx
      )
    ).rejects.toThrow();
  });
});

describe('the reminder signal', () => {
  it('mails the client only; the stylist gets the bell without a mail', async () => {
    const toClient = await writeAppointmentSignal(
      tx,
      makeRow({ status: 'CONFIRMED' }),
      {
        kind: 'REMINDER',
        recipient: 'CLIENT',
        now: NOW,
      }
    );
    expect(mocks.enqueue).toHaveBeenCalledTimes(1);
    expect(mocks.enqueue.mock.calls[0]?.[1]).toMatchObject({
      userId: CLIENT_ID,
      templateId: 'appointment-reminder',
    });
    expect(toClient).toHaveLength(2);
    mocks.enqueue.mockClear();
    const toStylist = await writeAppointmentSignal(
      tx,
      makeRow({ status: 'CONFIRMED' }),
      {
        kind: 'REMINDER',
        recipient: 'STYLIST',
        now: NOW,
      }
    );
    expect(mocks.enqueue).not.toHaveBeenCalled();
    expect(toStylist).toHaveLength(1);
    expect(mocks.create).toHaveBeenLastCalledWith(
      expect.objectContaining({
        userId: STYLIST_USER_ID,
        type: NotificationTypeValue.APPOINTMENT_REMINDER,
        actorName: 'Ala Kowalska',
      }),
      mocks.tx
    );
  });
});
