import { describe, expect, it, vi } from 'vitest';
import type { Prisma } from '../../prisma/js-client';
import { resolveAccessibleAuthorIds_IO } from './author-access';
import { salonCandidateWhere } from './salon-access.resolver';

const paidSalon = (
  accountId: string,
  memberIds: string[],
  plan: 'STUDIO' | 'FREE' = 'STUDIO'
) => ({
  account_id: accountId,
  pricing_plan: plan,
  subscription_status: 'ACTIVE' as const,
  payment_status: 'PAID' as const,
  account_status: 'ACTIVE' as const,
  account_expiration_date: null,
  staff_members: memberIds.map(id => ({
    user: {
      stylist_account: { account_id: id, account_status: 'ACTIVE' as const },
    },
  })),
});

type Args = { where: { status?: string }; take?: number };
function fixture(
  options: {
    direct?: string[];
    revoked?: string[];
    candidates?: ReturnType<typeof paidSalon>[];
    scalarCandidates?: ReturnType<typeof paidSalon>[];
  } = {}
) {
  const direct = options.direct ?? ['seed'];
  const pairFindMany = vi.fn(async (args: Args) =>
    args.where.status === 'REVOKED'
      ? (options.revoked ?? []).map(stylist_account_id => ({
          stylist_account_id,
        }))
      : direct.map(stylist_account_id => ({ stylist_account_id }))
  );
  const findFirst = vi.fn(async () => null);
  const findUnique = vi.fn(async () => null);
  const salonFind = vi.fn(async (args: Args) =>
    args.take === 10
      ? (options.scalarCandidates ?? [])
      : (options.candidates ?? [])
  );
  const db = {
    clientStylistPair: { findMany: pairFindMany, findFirst, findUnique },
    stylistAccount: { findMany: salonFind },
  } as unknown as Prisma.TransactionClient;
  return { db, pairFindMany, findFirst, findUnique, salonFind };
}

describe('batched salon gallery author access', () => {
  it('uses the shared visible and contributing candidate predicate', () => {
    expect(salonCandidateWhere({ in: ['a', 'b'] })).toMatchObject({
      account_status: 'ACTIVE',
      created_by_user: { is_active: true, disabled_at: null },
      OR: [
        { account_id: { in: ['a', 'b'] } },
        {
          staff_members: {
            some: {
              is_active: true,
              accepted_at: { not: null },
              public_profile_visible: true,
              user: {
                is_active: true,
                disabled_at: null,
                stylist_account: {
                  account_id: { in: ['a', 'b'] },
                  account_status: 'ACTIVE',
                },
              },
            },
          },
        },
      ],
    });
  });

  it('combines direct and paid salon access, preserves per-author stylist disconnect, and ignores nonpaid salons', async () => {
    const paid = paidSalon('salon', ['seed', 'member', 'revoked']);
    const unpaid = paidSalon('free', ['seed', 'unpaid'], 'FREE');
    const other = paidSalon('different', ['isolated']);
    const t = fixture({
      direct: ['seed'],
      revoked: ['revoked'],
      candidates: [paid, unpaid, other],
    });
    expect(
      await resolveAccessibleAuthorIds_IO(
        'client',
        ['seed', 'member', 'revoked', 'unpaid', 'isolated'],
        t.db
      )
    ).toEqual(['seed', 'member']);
    expect(t.pairFindMany).toHaveBeenCalledTimes(2);
    expect(t.pairFindMany.mock.calls[0]?.[0]).toMatchObject({
      where: {
        client_user_id: 'client',
        status: 'ACTIVE',
        salon_origin_account_id: null,
        client_user: { is_active: true },
        stylist_account: { account_status: 'ACTIVE' },
      },
    });
    expect(t.pairFindMany.mock.calls[1]?.[0]).toMatchObject({
      where: {
        client_user_id: 'client',
        status: 'REVOKED',
        revoked_by: 'STYLIST',
      },
    });
    expect(t.salonFind).toHaveBeenCalledTimes(1);
    expect(t.findFirst).not.toHaveBeenCalled();
  });

  it('returns no salon access without a current direct seed', async () => {
    const t = fixture({
      direct: [],
      candidates: [paidSalon('salon', ['member'])],
    });
    expect(
      await resolveAccessibleAuthorIds_IO('client', ['member'], t.db)
    ).toEqual([]);
    expect(t.pairFindMany).toHaveBeenCalledTimes(1);
    expect(t.salonFind).not.toHaveBeenCalled();
  });

  it('keeps 3 and 20 members on one candidate query and chunks 120 without scalar calls', async () => {
    for (const count of [3, 20, 120]) {
      const authors = Array.from({ length: count }, (_, i) => `member-${i}`);
      const t = fixture({
        candidates: [paidSalon('salon', ['seed', ...authors])],
      });
      expect(
        await resolveAccessibleAuthorIds_IO('client', authors, t.db)
      ).toEqual(authors);
      expect(t.salonFind).toHaveBeenCalledTimes(Math.ceil(count / 20));
      expect(t.salonFind.mock.calls.every(([args]) => args.take === 101)).toBe(
        true
      );
      expect(t.findFirst).not.toHaveBeenCalled();
    }
  });

  it('chunks a large salon alongside each members free individual account', async () => {
    const ids = Array.from({ length: 120 }, (_, n) => `member-${n}`);
    const team = paidSalon('salon', ['seed', ...ids]);
    const free = ids.map(id => paidSalon(id, [], 'FREE'));
    const salonFind = vi.fn(
      async (args: {
        where: { OR: [{ account_id: { in: string[] } }] };
        take: number;
      }) => {
        const requested = args.where.OR[0].account_id.in;
        return [
          team,
          ...free.filter(account => requested.includes(account.account_id)),
        ];
      }
    );
    const findFirst = vi.fn(async () => null);
    const pairFindMany = vi.fn(async (args: Args) =>
      args.where.status === 'ACTIVE' ? [{ stylist_account_id: 'seed' }] : []
    );
    const db = {
      stylistAccount: { findMany: salonFind },
      clientStylistPair: { findMany: pairFindMany, findFirst },
    } as unknown as Prisma.TransactionClient;
    expect(await resolveAccessibleAuthorIds_IO('client', ids, db)).toEqual(ids);
    expect(salonFind).toHaveBeenCalledTimes(6);
    expect(salonFind.mock.calls.every(([args]) => args.take === 101)).toBe(
      true
    );
    expect(findFirst).not.toHaveBeenCalled();
  });

  it('falls back to scalar selection for an author with over ten candidate salons before plan filtering', async () => {
    const salons = Array.from({ length: 11 }, (_, i) =>
      paidSalon(`salon-${i}`, ['seed', 'member'])
    );
    const t = fixture({
      candidates: salons,
      scalarCandidates: salons.slice(0, 10),
    });
    expect(
      await resolveAccessibleAuthorIds_IO('client', ['member'], t.db)
    ).toEqual(['member']);
    expect(t.findFirst).not.toHaveBeenCalled();
    expect(t.salonFind.mock.calls.map(([args]) => args.take)).toEqual([
      101, 10,
    ]);
  });

  it('does not grant access through the eleventh salon when scalar selection finds only ten unpaid candidates', async () => {
    const unpaid = Array.from({ length: 10 }, (_, i) =>
      paidSalon(`free-${i}`, ['seed', 'member'], 'FREE')
    );
    const t = fixture({
      candidates: [...unpaid, paidSalon('paid-eleventh', ['seed', 'member'])],
      scalarCandidates: unpaid,
    });
    expect(
      await resolveAccessibleAuthorIds_IO('client', ['member'], t.db)
    ).toEqual([]);
    expect(t.salonFind.mock.calls.map(([args]) => args.take)).toEqual([
      101, 10,
    ]);
  });

  it('finds a matching seed among more than one hundred direct pairs', async () => {
    const seeds = Array.from({ length: 101 }, (_, i) => `seed-${i}`);
    const t = fixture({
      direct: seeds,
      candidates: [paidSalon('salon', ['seed-100', 'member'])],
    });
    expect(
      await resolveAccessibleAuthorIds_IO('client', ['member'], t.db)
    ).toEqual(['member']);
    expect(t.salonFind).toHaveBeenCalledTimes(1);
  });

  it('falls back only the overflowing chunk when candidate lookup exceeds 100', async () => {
    const salons = Array.from({ length: 101 }, (_, i) =>
      paidSalon(`salon-${i}`, ['member'])
    );
    const t = fixture({ candidates: salons });
    expect(
      await resolveAccessibleAuthorIds_IO('client', ['member'], t.db)
    ).toEqual([]);
    expect(t.findFirst).not.toHaveBeenCalled();
    expect(t.salonFind.mock.calls.map(([args]) => args.take)).toEqual([
      101, 10,
    ]);
  });
});
