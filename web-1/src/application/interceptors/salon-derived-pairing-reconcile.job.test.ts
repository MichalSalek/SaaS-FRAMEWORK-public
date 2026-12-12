import { beforeEach, describe, expect, it, vi } from 'vitest';
import { mockDb } from '../../test-utils/mockApiHandler';

const reconcile = vi.fn();
vi.mock('@domain/pairing/salon-derived-cleanup.operations', () => ({
  reconcileSalonDerivedPairings_IO: (...args: unknown[]) => reconcile(...args),
}));
const report = vi.fn();
vi.mock('@app/debugger/error-handler', () => ({
  reportIssueBackend: (...args: unknown[]) => report(...args),
}));

import {
  reconcileSalonlessDerivedPairings_IO,
  salonDerivedPairingReconcileJob,
} from './salon-derived-pairing-reconcile.job';

const FUTURE = new Date(Date.now() + 30 * 24 * 3_600_000);

const salon = (
  id: string,
  over: Partial<{
    pricing_plan: string;
    subscription_status: string | null;
    payment_status: string;
    account_status: string;
    account_expiration_date: Date | null;
  }> = {}
) => ({
  account_id: id,
  pricing_plan: 'STUDIO',
  subscription_status: 'ACTIVE',
  payment_status: 'PAID',
  account_status: 'ACTIVE',
  account_expiration_date: FUTURE,
  ...over,
});

const origins = (...ids: string[]) =>
  ids.map(id => ({ salon_origin_account_id: id }));

const context = () => ({ signal: new AbortController().signal });

describe('salon-derived pairing reconcile job', () => {
  beforeEach(() => {
    reconcile.mockReset();
    reconcile.mockResolvedValue(undefined);
    report.mockReset();
  });

  it('is a 6 h job that does not wake the database', () => {
    expect(salonDerivedPairingReconcileJob.name).toBe(
      'salon-derived-pairing-reconcile'
    );
    expect(salonDerivedPairingReconcileJob.intervalMs).toBe(6 * 3_600_000);
    expect(salonDerivedPairingReconcileJob.wakesOnTick).toBe(false);
  });

  it('reconciles only origins that are no longer salon-capable, per account', async () => {
    const groupBy = vi.fn(async () =>
      origins('live', 'free', 'canceled', 'expired', 'gone', 'inactive')
    );
    mockDb({
      clientStylistPair: { groupBy },
      stylistAccount: {
        findMany: async () => [
          salon('live'),
          salon('free', { pricing_plan: 'FREE' }),
          salon('canceled', { subscription_status: 'CANCELED' }),
          salon('expired', { account_expiration_date: new Date(1) }),
          salon('inactive', { account_status: 'DELETED' }),
        ],
      },
    });

    const summary = await reconcileSalonlessDerivedPairings_IO();

    expect(groupBy).toHaveBeenCalledWith(
      expect.objectContaining({
        by: ['salon_origin_account_id'],
        where: { status: 'ACTIVE', salon_origin_account_id: { not: null } },
        take: 100,
      })
    );
    // 'gone' has no account row at all: no live salon either.
    expect(reconcile.mock.calls.map(c => c[0])).toEqual([
      { salonAccountId: 'free' },
      { salonAccountId: 'canceled' },
      { salonAccountId: 'expired' },
      { salonAccountId: 'gone' },
      { salonAccountId: 'inactive' },
    ]);
    expect(summary).toEqual({
      scanned: 6,
      reconciled: 5,
      failed: 0,
      capped: false,
    });
  });

  it('is idempotent: a second run over an already clean state does nothing', async () => {
    const groupBy = vi
      .fn()
      .mockResolvedValueOnce(origins('free'))
      .mockResolvedValueOnce([]);
    mockDb({
      clientStylistPair: { groupBy },
      stylistAccount: {
        findMany: async () => [salon('free', { pricing_plan: 'FREE' })],
      },
    });
    await reconcileSalonlessDerivedPairings_IO();
    expect(reconcile).toHaveBeenCalledTimes(1);

    // The operation revoked the rows, so no ACTIVE derived origin is left.
    reconcile.mockClear();
    const second = await reconcileSalonlessDerivedPairings_IO();
    expect(reconcile).not.toHaveBeenCalled();
    expect(second).toEqual({
      scanned: 0,
      reconciled: 0,
      failed: 0,
      capped: false,
    });
  });

  it('pages by keyset cursor and stops on a short page', async () => {
    const full = Array.from({ length: 100 }, (_, i) =>
      String(i).padStart(3, '0')
    );
    const groupBy = vi
      .fn()
      .mockResolvedValueOnce(origins(...full))
      .mockResolvedValueOnce(origins('zzz'));
    mockDb({
      clientStylistPair: { groupBy },
      stylistAccount: {
        findMany: async ({
          where,
        }: {
          where: { account_id: { in: string[] } };
        }) => where.account_id.in.map(id => salon(id)),
      },
    });

    const summary = await reconcileSalonlessDerivedPairings_IO();

    expect(groupBy).toHaveBeenCalledTimes(2);
    expect(groupBy).toHaveBeenLastCalledWith(
      expect.objectContaining({
        where: { status: 'ACTIVE', salon_origin_account_id: { gt: '099' } },
      })
    );
    expect(summary.scanned).toBe(101);
    expect(reconcile).not.toHaveBeenCalled();
  });

  it('stops at the per-run cap and reports it', async () => {
    const ids = Array.from({ length: 100 }, (_, i) => `a${i}`);
    mockDb({
      clientStylistPair: { groupBy: async () => origins(...ids) },
      stylistAccount: { findMany: async () => [] },
    });

    const summary = await reconcileSalonlessDerivedPairings_IO();

    expect(reconcile).toHaveBeenCalledTimes(200);
    expect(summary.capped).toBe(true);
  });

  it('honours the abort signal before touching the next account', async () => {
    const controller = new AbortController();
    reconcile.mockImplementation(async () => {
      controller.abort();
    });
    mockDb({
      clientStylistPair: { groupBy: async () => origins('a', 'b', 'c') },
      stylistAccount: { findMany: async () => [] },
    });

    const summary = await reconcileSalonlessDerivedPairings_IO(
      controller.signal
    );

    expect(reconcile).toHaveBeenCalledTimes(1);
    expect(summary.reconciled).toBe(1);
  });

  it('one failing account does not starve the rest, and fails the run', async () => {
    reconcile.mockImplementation(async (scope: { salonAccountId: string }) => {
      if (scope.salonAccountId === 'bad') {
        throw new Error('Salon-derived pairing reconciliation failed');
      }
    });
    mockDb({
      clientStylistPair: {
        groupBy: async () => origins('bad', 'good'),
      },
      stylistAccount: { findMany: async () => [] },
    });

    await expect(
      salonDerivedPairingReconcileJob.run(context())
    ).rejects.toThrow('salon-derived-pairing-reconcile: 1 account(s) failed');
    expect(reconcile).toHaveBeenCalledTimes(2);
    expect(report).toHaveBeenCalledWith(
      expect.objectContaining({
        namespace: 'salon-derived-reconcile-job',
        mode: 'error',
      })
    );
  });

  it('a clean run with work reports one info line and does not throw', async () => {
    mockDb({
      clientStylistPair: { groupBy: async () => origins('free') },
      stylistAccount: { findMany: async () => [] },
    });
    await expect(
      salonDerivedPairingReconcileJob.run(context())
    ).resolves.toBeUndefined();
    expect(report).toHaveBeenCalledWith(
      expect.objectContaining({ mode: 'info' })
    );
  });
});
