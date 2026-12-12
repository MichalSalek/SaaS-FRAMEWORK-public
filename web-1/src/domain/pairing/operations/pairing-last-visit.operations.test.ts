vi.mock('@domain/pairing/pair-access-current', () => ({
  // Salon-derived pair "salon_lost" has no current salon access; everything else is current.
  clientPairAccessIsCurrent: async (pair: {
    salon_origin_account_id: string | null;
  }) => pair.salon_origin_account_id !== 'salon_lost',
}));

import { describe, it, expect, vi } from 'vitest';
import { mockDb } from '../../../test-utils/mockApiHandler';
import { getLastVisitsForClients_IO } from './pairing-last-visit.operations';

const STYLIST_ACCOUNT_ID = 'acc_test_0000000000000001';

describe('getLastVisitsForClients_IO', () => {
  it('hides the last visit of a salon-derived client the card would refuse (owner)', async () => {
    const lastVisit = new Date('2026-11-20T10:00:00.000Z');
    const groupBy = vi.fn(async () => [
      { client_user_id: 'usr_direct', _max: { visit_date: lastVisit } },
    ]);
    mockDb({ visitRecord: { groupBy } });

    const result = await getLastVisitsForClients_IO({
      stylistAccountId: STYLIST_ACCOUNT_ID,
      pairs: [
        { client_user_id: 'usr_direct', salon_origin_account_id: null },
        { client_user_id: 'usr_salon', salon_origin_account_id: 'salon_lost' },
      ],
      plan: 'STUDIO',
    });

    const args = (
      groupBy.mock.calls[0] as unknown as [
        { where: { client_user_id: { in: string[] } } },
      ]
    )[0];
    expect(args.where.client_user_id.in).toEqual(['usr_direct']);
    expect(result.lastVisitByClient.get('usr_salon')).toBeUndefined();
    expect(result.visitHistory).toEqual({
      locked: false,
      retention_days: null,
    });
  });

  it('reads nothing on Free and reports the history as locked (owner)', async () => {
    const groupBy = vi.fn(async () => []);
    mockDb({ visitRecord: { groupBy } });

    const result = await getLastVisitsForClients_IO({
      stylistAccountId: STYLIST_ACCOUNT_ID,
      pairs: [{ client_user_id: 'usr_direct', salon_origin_account_id: null }],
      plan: 'FREE',
    });

    expect(groupBy).not.toHaveBeenCalled();
    expect(result.visitHistory).toEqual({ locked: true, retention_days: null });
  });
});
