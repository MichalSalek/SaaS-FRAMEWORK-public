import { beforeEach, describe, expect, it, vi } from 'vitest';
import { TIME } from '@kernel/application/constants.config';

const mocks = vi.hoisted(() => {
  const tx = {
    appointment: { updateMany: vi.fn(), findUnique: vi.fn() },
  };
  return {
    tx,
    findMany: vi.fn(),
    transaction: vi.fn(
      async (callback: (client: typeof tx) => Promise<unknown>) => callback(tx)
    ),
    signal: vi.fn(),
    report: vi.fn(),
  };
});
vi.mock('@app/db/db.client', () => ({
  DB_CLIENT: { use: { appointment: { findMany: mocks.findMany } } },
}));
vi.mock('@app/db/with-write-tx', () => ({ withWriteTx: mocks.transaction }));
vi.mock('@app/debugger/error-handler', () => ({
  reportIssueBackend: mocks.report,
}));
vi.mock('./appointment-notify.helper', () => ({
  writeAppointmentSignal: mocks.signal,
}));
import { sendAppointmentReminders } from './appointment-reminder.sweep';
import { makeRow, NOW } from '../../test-utils/appointment.fixture';

const WINDOW_END = new Date(NOW.getTime() + 24 * TIME.MS_PER_HOUR);
const row = makeRow({
  status: 'CONFIRMED',
  revision: 4,
  starts_at: new Date(NOW.getTime() + 20 * TIME.MS_PER_HOUR),
});

beforeEach(() => {
  vi.clearAllMocks();
  mocks.findMany.mockResolvedValue([{ id: 'apt_1', revision: 4 }]);
  mocks.tx.appointment.updateMany.mockResolvedValue({ count: 1 });
  mocks.tx.appointment.findUnique.mockResolvedValue(row);
  mocks.signal.mockResolvedValue([]);
});

describe('appointment reminder sweep', () => {
  it('shortlists only confirmed, unreminded, non-guest visits inside the 24 h window', async () => {
    await sendAppointmentReminders({ now: NOW });
    expect(mocks.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: {
          status: 'CONFIRMED',
          client_user_id: { not: null },
          reminder_sent_at: null,
          starts_at: { gt: NOW, lte: WINDOW_END },
        },
      })
    );
  });

  it('claims with a conditional update on status, revision, null reminder and the window', async () => {
    expect(await sendAppointmentReminders({ now: NOW })).toBe(1);
    expect(mocks.tx.appointment.updateMany).toHaveBeenCalledWith({
      where: {
        id: 'apt_1',
        status: 'CONFIRMED',
        revision: 4,
        reminder_sent_at: null,
        client_user_id: { not: null },
        starts_at: { gt: NOW, lte: WINDOW_END },
      },
      data: { reminder_sent_at: NOW },
    });
  });

  it('writes the reminder for both sides in the claim transaction', async () => {
    await sendAppointmentReminders({ now: NOW });
    expect(mocks.signal).toHaveBeenCalledTimes(2);
    expect(mocks.signal).toHaveBeenCalledWith(mocks.tx, row, {
      kind: 'REMINDER',
      recipient: 'CLIENT',
      now: NOW,
    });
    expect(mocks.signal).toHaveBeenCalledWith(mocks.tx, row, {
      kind: 'REMINDER',
      recipient: 'STYLIST',
      now: NOW,
    });
  });

  it('a lost claim (cancelled, moved, reminded by another sweep) writes and counts nothing', async () => {
    mocks.tx.appointment.updateMany.mockResolvedValue({ count: 0 });
    expect(await sendAppointmentReminders({ now: NOW })).toBe(0);
    expect(mocks.signal).not.toHaveBeenCalled();
    expect(mocks.report).not.toHaveBeenCalled();
  });

  it('runs the push and mail effects only after the transaction returned', async () => {
    const order: string[] = [];
    mocks.transaction.mockImplementationOnce(async callback => {
      const result = await callback(mocks.tx);
      order.push('commit');
      return result;
    });
    mocks.signal.mockResolvedValueOnce([
      async () => {
        order.push('push');
      },
    ]);
    await sendAppointmentReminders({ now: NOW });
    expect(order).toEqual(['commit', 'push']);
  });

  it('a failed write rolls the claim back (nothing counted, no effect) and the next sweep retries', async () => {
    const effect = vi.fn();
    mocks.signal.mockResolvedValueOnce([effect]);
    mocks.signal.mockRejectedValueOnce(new Error('write failed'));
    expect(await sendAppointmentReminders({ now: NOW })).toBe(0);
    expect(effect).not.toHaveBeenCalled();
    expect(mocks.report).toHaveBeenCalledWith(
      expect.objectContaining({
        mode: 'error',
        namespace: 'APPOINTMENT_REMINDER',
      })
    );
  });

  it('a failing push is reported but the reminder still counts', async () => {
    mocks.signal.mockResolvedValueOnce([
      async () => {
        throw new Error('push down');
      },
    ]);
    expect(await sendAppointmentReminders({ now: NOW })).toBe(1);
    expect(mocks.report).toHaveBeenCalledWith(
      expect.objectContaining({ namespace: 'APPOINTMENT_REMINDER_EFFECT' })
    );
  });

  it('one bad row does not stop the rest of the batch', async () => {
    mocks.findMany.mockResolvedValue([
      { id: 'apt_1', revision: 4 },
      { id: 'apt_2', revision: 1 },
    ]);
    mocks.tx.appointment.updateMany.mockRejectedValueOnce(new Error('boom'));
    expect(await sendAppointmentReminders({ now: NOW })).toBe(1);
  });
});
