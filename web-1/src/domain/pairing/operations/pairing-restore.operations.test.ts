/**
 * restoreRemovedClient_IO / getRemovedClients_IO: the stylist brings back a client she removed or declined.
 *
 * Pins: only an own REVOKED pair with revoked_by=STYLIST and a live client is restored; a foreign, ACTIVE or
 * client-ended pair is the same NOT_FOUND with no write; both caps apply as in ACCEPT; the write is a guarded
 * updateMany that keeps crm_note and salon origin; the list returns only own, STYLIST-revoked rows.
 */

import { describe, it, expect, vi } from 'vitest';
import { mockDb } from '../../../test-utils/mockApiHandler';
import {
  getRemovedClients_IO,
  restoreRemovedClient_IO,
} from './pairing-restore.operations';
import {
  PricingPlanValue,
  type PricingPlan,
} from '@kernel/domain/pricing/pricing.config';

vi.mock('@app/pricing/plan-config.cache', () => ({
  getPlanConfig: vi.fn(async () => ({ max_paired_clients: 2 })),
}));

import {
  CLIENT_USER_ID,
  STYLIST_ACCOUNT_ID,
  PAIR_ID,
} from './pair-request.test-fixtures';

type PairRow = {
  id: string;
  client_user_id: string;
  stylist_account_id: string;
  status: 'ACTIVE' | 'REVOKED' | 'PENDING';
  revoked_by: 'STYLIST' | 'CLIENT' | null;
  client_active: boolean;
};
type Where = Record<string, unknown> & { client_user?: { is_active: boolean } };

const ownRevoked: PairRow = {
  id: PAIR_ID,
  client_user_id: CLIENT_USER_ID,
  stylist_account_id: STYLIST_ACCOUNT_ID,
  status: 'REVOKED',
  revoked_by: 'STYLIST',
  client_active: true,
};

// Evaluates the scalar predicates of the WHERE against the stored rows, so a test fails when the operation
// forgets one of them (ownership, state, who ended the pair, client liveness).
const matches = (row: PairRow, where: Where): boolean =>
  (where.id === undefined || where.id === row.id) &&
  (where.stylist_account_id === undefined ||
    where.stylist_account_id === row.stylist_account_id) &&
  (where.status === undefined || where.status === row.status) &&
  (where.revoked_by === undefined || where.revoked_by === row.revoked_by) &&
  (where.client_user === undefined ||
    where.client_user.is_active === row.client_active);

const mockRestoreScenario = ({
  rows = [ownRevoked] as PairRow[],
  clientActiveCount = 0,
  stylistActiveCount = 0,
  updatedCount = 1,
  postRestoreClientCount = 1,
} = {}) => {
  const counts = [
    clientActiveCount,
    stylistActiveCount,
    postRestoreClientCount,
  ];
  let countCall = 0;
  const findFirst = vi.fn(async (args: { where: Where }) => {
    const row = rows.find(r => matches(r, args.where));
    return row ? { id: row.id, client_user_id: row.client_user_id } : null;
  });
  const count = vi.fn(
    async (_args: { where: Where }) => counts[countCall++] ?? 0
  );
  const updateMany = vi.fn(
    async (_args: { where: Where; data: Record<string, unknown> }) => ({
      count: updatedCount,
    })
  );
  mockDb({
    freeEmailEnrollment: { updateMany: vi.fn(async () => ({ count: 1 })) },
    emailLifecycleAction: {
      create: async () => ({ id: 'receipt', occurredAt: new Date() }),
    },
    clientStylistPair: { findFirst, count, updateMany },
  });
  return { findFirst, count, updateMany };
};

const restore = (plan: PricingPlan = PricingPlanValue.PRO, pairId = PAIR_ID) =>
  restoreRemovedClient_IO({
    stylist_account_id: STYLIST_ACCOUNT_ID,
    stylist_user_id: 'stylist-owner',
    stylist_pricing_plan: plan,
    pair_id: pairId,
  });

describe('restoreRemovedClient_IO', () => {
  it('happy path: guarded updateMany lifts REVOKED to ACTIVE and keeps the relation context', async () => {
    const { updateMany } = mockRestoreScenario();

    const result = await restore();

    expect(result).toEqual({
      success: true,
      data: { success: true, client_user_id: CLIENT_USER_ID },
    });
    expect(updateMany).toHaveBeenCalledTimes(1);
    const args = updateMany.mock.calls[0]?.[0];
    expect(args?.where).toEqual({
      id: PAIR_ID,
      stylist_account_id: STYLIST_ACCOUNT_ID,
      status: 'REVOKED',
      revoked_by: 'STYLIST',
      client_user: { is_active: true },
    });
    expect(args?.data).toEqual({
      status: 'ACTIVE',
      salon_origin_account_id: null,
      paired_at: expect.any(Date),
      revoked_at: null,
      revoked_by: null,
    });
    // The private notes are not touched; the pair comes back as a direct one (as in ACCEPT).
    expect(args?.data).not.toHaveProperty('crm_note');
    expect(args?.data).not.toHaveProperty('important_note');
  });

  it.each([
    ['a foreign pair', { stylist_account_id: 'acc_other' }],
    ['an ACTIVE pair', { status: 'ACTIVE' as const, revoked_by: null }],
    ['a pair the client ended', { revoked_by: 'CLIENT' as const }],
    ['a pair of a deactivated client', { client_active: false }],
  ])('%s is NOT_FOUND with no write', async (_label, override) => {
    const { updateMany, count } = mockRestoreScenario({
      rows: [{ ...ownRevoked, ...override }],
    });

    const result = await restore();

    expect(result.success).toBe(false);
    if (!result.success) {
      expect(result.error).toEqual({
        type: 'PAIR_REQUEST_NOT_FOUND',
        pairId: PAIR_ID,
      });
    }
    expect(count).not.toHaveBeenCalled();
    expect(updateMany).not.toHaveBeenCalled();
  });

  it('a missing pair id is the same NOT_FOUND', async () => {
    mockRestoreScenario();

    const result = await restore(PricingPlanValue.PRO, 'pair_missing');

    expect(result.success).toBe(false);
    if (!result.success) {
      expect(result.error.type).toBe('PAIR_REQUEST_NOT_FOUND');
    }
  });

  it('stylist plan cap reached -> PAIRING_LIMIT_REACHED with the plan', async () => {
    const { updateMany } = mockRestoreScenario({ stylistActiveCount: 2 });

    const result = await restore(PricingPlanValue.FREE);

    expect(result.success).toBe(false);
    if (!result.success) {
      expect(result.error).toEqual({
        type: 'PAIRING_LIMIT_REACHED',
        currentCount: 2,
        limit: 2,
        planType: PricingPlanValue.FREE,
      });
    }
    expect(updateMany).not.toHaveBeenCalled();
  });

  it('client platform cap reached -> PAIRING_LIMIT_REACHED PLATFORM', async () => {
    const { updateMany } = mockRestoreScenario({ clientActiveCount: 3 });

    const result = await restore();

    expect(result.success).toBe(false);
    if (!result.success) {
      expect(result.error.type).toBe('PAIRING_LIMIT_REACHED');
      if (result.error.type === 'PAIRING_LIMIT_REACHED') {
        expect(result.error.planType).toBe('PLATFORM');
      }
    }
    expect(updateMany).not.toHaveBeenCalled();
  });

  it('a lost race (updateMany count 0) is NOT_FOUND', async () => {
    mockRestoreScenario({ updatedCount: 0 });

    const result = await restore();

    expect(result.success).toBe(false);
    if (!result.success) {
      expect(result.error.type).toBe('PAIR_REQUEST_NOT_FOUND');
    }
  });

  it('post-update backstop: a parallel activation over the platform cap rolls back', async () => {
    mockRestoreScenario({ postRestoreClientCount: 4 });

    const result = await restore();

    expect(result.success).toBe(false);
    if (!result.success) {
      expect(result.error.type).toBe('PAIRING_LIMIT_REACHED');
    }
  });

  it('caps count every ACTIVE pair of the right side', async () => {
    const { count } = mockRestoreScenario();

    await restore();

    expect(count.mock.calls[0]?.[0]?.where).toMatchObject({
      client_user_id: CLIENT_USER_ID,
      status: 'ACTIVE',
    });
    expect(count.mock.calls[1]?.[0]?.where).toMatchObject({
      stylist_account_id: STYLIST_ACCOUNT_ID,
      status: 'ACTIVE',
    });
  });
});

describe('getRemovedClients_IO', () => {
  it('queries only own REVOKED-by-STYLIST rows of live clients, newest first, max 50', async () => {
    const revokedAt = new Date('2026-12-01T10:00:00Z');
    const findMany = vi.fn(async () => [
      {
        id: PAIR_ID,
        client_user_id: CLIENT_USER_ID,
        revoked_at: revokedAt,
        crm_note: 'private note',
        client_user: {
          name: 'Kasia',
          avatar_url: 'custom-photo',
          image: 'oauth-photo',
          email: 'private@example.test',
        },
      },
    ]);
    mockDb({ clientStylistPair: { findMany } });

    const result = await getRemovedClients_IO({
      stylist_account_id: STYLIST_ACCOUNT_ID,
    });

    const args = findMany.mock.calls[0] as unknown as [
      { where: unknown; orderBy: unknown; take: number },
    ];
    expect(args[0].where).toEqual({
      stylist_account_id: STYLIST_ACCOUNT_ID,
      status: 'REVOKED',
      revoked_by: 'STYLIST',
      client_user: { is_active: true },
    });
    expect(args[0].orderBy).toEqual([{ revoked_at: 'desc' }, { id: 'desc' }]);
    expect(args[0].take).toBe(50);
    expect(result).toEqual({
      success: true,
      data: {
        clients: [
          {
            pair_id: PAIR_ID,
            client_user_id: CLIENT_USER_ID,
            name: 'Kasia',
            avatar_url: 'custom-photo',
            revoked_at: revokedAt,
          },
        ],
      },
    });
    expect(JSON.stringify(result)).not.toContain('private');
  });
});
