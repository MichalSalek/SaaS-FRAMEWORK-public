/**
 * Shared helpers of the appointment transition suites (appointment-transition.operations.test.ts and
 * appointment-propose.operations.test.ts): a stubbed `tx.appointment` and thin callers of the two
 * operations. The vi.mock calls stay in each test file.
 */
import { vi } from 'vitest';
import { mockDb } from '../../../test-utils/mockApiHandler';
import {
  DAY,
  NOW,
  STYLIST_USER,
} from '../../../test-utils/appointment.fixture';
import type { AppointmentRow } from '../appointment.helper';
import {
  proposeAppointmentTime_IO,
  setAppointmentStatus_IO,
} from './appointment-transition.operations';

type UpdateArgs = {
  where: Record<string, unknown>;
  data: Record<string, unknown>;
};

/** `rows` are what successive reads return (the last one repeats); `updated` is the UPDATE's count. */
export const setup = ({
  rows,
  updated = 1,
  remaining = 1,
}: {
  rows: (AppointmentRow | null)[];
  updated?: number;
  remaining?: number;
}) => {
  let reads = 0;
  const findUnique = vi.fn(async () => {
    const row = rows[Math.min(reads, rows.length - 1)] ?? null;
    reads += 1;
    return row;
  });
  const updateMany = vi.fn(async (_args: UpdateArgs) => ({ count: updated }));
  const count = vi.fn(
    async (_args?: { where: Record<string, unknown> }) => remaining
  );
  mockDb({
    appointment: { findUnique, updateMany, count },
    clientStylistPair: { findMany: vi.fn(async () => []) },
  });
  return { findUnique, updateMany, count };
};

export const errorType = (result: {
  success: boolean;
  error?: { type: string };
}) => (result.success ? null : (result.error?.type ?? null));

export const confirm = (
  over: Partial<Parameters<typeof setAppointmentStatus_IO>[0]> = {}
) =>
  setAppointmentStatus_IO({
    currentUser: STYLIST_USER,
    appointment_id: 'apt_1',
    revision: 1,
    action: 'CONFIRM',
    now: NOW,
    ...over,
  });

export const propose = (
  over: Partial<Parameters<typeof proposeAppointmentTime_IO>[0]> = {}
) =>
  proposeAppointmentTime_IO({
    currentUser: STYLIST_USER,
    appointment_id: 'apt_1',
    revision: 1,
    starts_at: new Date(NOW.getTime() + 5 * DAY).toISOString(),
    now: NOW,
    ...over,
  });
