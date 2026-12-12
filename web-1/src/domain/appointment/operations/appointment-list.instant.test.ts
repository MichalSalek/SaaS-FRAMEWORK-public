/**
 * listAppointments_IO window format. Found by the API audit: an offset-less date ("2027-01-10",
 * "Jan 10 2027") was read in the server's timezone, so the same request meant different instants on
 * different hosts. `from` and `to` take the same ISO instants with an explicit offset as `starts_at`.
 */
import { describe, expect, it, vi } from 'vitest';
import { mockDb } from '../../../test-utils/mockApiHandler';
import { NOW, STYLIST_USER } from '../../../test-utils/appointment.fixture';
import { listAppointments_IO } from './appointment-list.operations';

const setup = () => {
  const findMany = vi.fn(async () => []);
  mockDb({
    appointment: { findMany },
    clientStylistPair: { findMany: vi.fn(async () => []) },
  });
  return { findMany };
};

const errorField = (result: Awaited<ReturnType<typeof listAppointments_IO>>) =>
  !result.success && result.error.type === 'VALIDATION_ERROR'
    ? result.error.field
    : null;

describe('listAppointments_IO: window instants', () => {
  it.each(['2027-01-10', '2027-01-10T00:00:00', 'Jan 10 2027', '1/10/2027'])(
    'rejects "%s": an instant needs an explicit offset',
    async lenient => {
      const { findMany } = setup();
      const cases = [
        { args: { from: lenient, to: '2027-01-17T00:00:00Z' }, field: 'from' },
        { args: { from: '2027-01-03T00:00:00Z', to: lenient }, field: 'to' },
      ];
      for (const { args, field } of cases) {
        const result = await listAppointments_IO({
          currentUser: STYLIST_USER,
          now: NOW,
          ...args,
        });
        expect(errorField(result)).toBe(field);
      }
      expect(findMany).not.toHaveBeenCalled();
    }
  );

  it('accepts an instant with Z or a numeric offset', async () => {
    setup();
    const result = await listAppointments_IO({
      currentUser: STYLIST_USER,
      from: '2027-01-10T10:00:00+02:00',
      to: '2027-01-17T08:00:00.000Z',
      now: NOW,
    });
    expect(result.success).toBe(true);
  });
});
