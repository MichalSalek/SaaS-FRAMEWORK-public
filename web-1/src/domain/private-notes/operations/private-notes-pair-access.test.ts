import { describe, expect, it, vi } from 'vitest';
import type { Prisma } from '../../../prisma/js-client';
import { createCurrentPairFilter } from './private-notes-pair-access';
import { salonCandidateWhere } from '@domain/pairing/salon-access.resolver';

const row = (client: string, origin: string | null) => ({
  client,
  salon_origin_account_id: origin,
});
const id = (pair: ReturnType<typeof row>) => pair.client;
const salon = (account_id: string, pricing_plan: 'FREE' | 'STUDIO') => ({
  account_id,
  pricing_plan,
  payment_status: 'PAID',
  subscription_status: 'ACTIVE',
  account_expiration_date: null,
  account_status: 'ACTIVE',
  staff_members: [
    {
      user: {
        stylist_account: { account_id: 'member', account_status: 'ACTIVE' },
      },
    },
  ],
});

function fixture(eligible: ReturnType<typeof salon>[], visible: string[]) {
  const candidates = vi.fn().mockResolvedValue(eligible);
  const clients = vi.fn().mockResolvedValue(visible.map(id => ({ id })));
  const db = {
    stylistAccount: { findMany: candidates },
    user: { findMany: clients },
  } as unknown as Prisma.TransactionClient;
  return { filter: createCurrentPairFilter('target', db), candidates, clients };
}

describe('current client pairs in the private notes lists', () => {
  it('keeps direct rows in their original order and skips all lookups for empty or direct-only lists', async () => {
    const { filter, candidates, clients } = fixture([], []);
    const items = [row('b', null), row('a', null)];
    expect(await filter([], id)).toEqual([]);
    expect(await filter(items, id)).toEqual(items);
    expect(candidates).not.toHaveBeenCalled();
    expect(clients).not.toHaveBeenCalled();
  });

  it('uses one target candidate set and one bounded client projection, reusing decisions across lists', async () => {
    const { filter, candidates, clients } = fixture(
      [salon('closed', 'FREE'), salon('owner', 'STUDIO')],
      ['yes']
    );
    const direct = row('direct', null),
      yes = row('yes', 'older-salon'),
      no = row('no', 'older-salon');
    expect(await filter([no, direct, yes], id)).toEqual([direct, yes]);
    expect(await filter([yes, no, direct], id)).toEqual([yes, direct]);
    expect(candidates).toHaveBeenCalledOnce();
    expect(clients).toHaveBeenCalledOnce();
    expect(candidates).toHaveBeenCalledWith(
      expect.objectContaining({
        where: salonCandidateWhere('target'),
        take: 10,
      })
    );
    expect(clients).toHaveBeenCalledWith({
      where: {
        id: { in: ['no', 'yes'] },
        is_active: true,
        OR: [
          {
            client_pairings: {
              some: {
                status: 'ACTIVE',
                salon_origin_account_id: null,
                stylist_account: {
                  account_status: 'ACTIVE',
                  created_by_user: { is_active: true },
                },
                stylist_account_id: 'target',
              },
            },
          },
          {
            client_pairings: {
              some: {
                status: 'ACTIVE',
                salon_origin_account_id: null,
                stylist_account: {
                  account_status: 'ACTIVE',
                  created_by_user: { is_active: true },
                },
                stylist_account_id: { in: ['owner', 'member'] },
              },
              none: {
                stylist_account_id: 'target',
                status: 'REVOKED',
                revoked_by: 'STYLIST',
              },
            },
          },
        ],
      },
      select: { id: true },
    });
  });

  it('can recognize a newly direct pair when none of the target salons is eligible', async () => {
    const { filter, clients } = fixture(
      [salon('former', 'FREE')],
      ['converted']
    );
    const permitted = row('converted', 'former'),
      stale = row('stale', 'former');
    expect(await filter([permitted, stale], id)).toEqual([permitted]);
    const query = clients.mock.calls[0]?.[0] as { where: { OR: unknown[] } };
    expect(query.where.OR).toHaveLength(1);
    expect(query.where.OR[0]).toMatchObject({
      client_pairings: {
        some: { salon_origin_account_id: null, stylist_account_id: 'target' },
      },
    });
  });
});
