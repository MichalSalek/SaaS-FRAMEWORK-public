/**
 * respondPairRequest_IO ACCEPT under a serialization conflict.
 *
 * The transaction runs through withWriteTx, so a 40001 is retried on the server and the stylist
 * sees the retry succeed. Only a conflict that survives every attempt maps to the retryable 429
 * (PAIRING_TOO_MANY_ACTIVE_SESSIONS). Before this, the first conflict was already a 429.
 */

import { beforeEach, describe, expect, it, vi } from 'vitest';
import { PricingPlanValue } from '@kernel/domain/pricing/pricing.config';
import { respondPairRequest_IO } from './pair-request.operations';
import {
  CLIENT_USER_ID,
  PAIR_ID,
  STYLIST_ACCOUNT_ID,
} from './pair-request.test-fixtures';

const harness = vi.hoisted(() => ({
  transaction: vi.fn(),
  tx: {} as Record<string, unknown>,
}));

vi.mock('@app/db/db.client', () => ({
  DB_CLIENT: { use: { $transaction: harness.transaction } },
}));
vi.mock('@app/pricing/plan-config.cache', () => ({
  getPlanConfig: vi.fn(async () => ({ max_paired_clients: 2 })),
}));
vi.mock('@app/email-handler/lifecycle/email-locale-batch.resolver', () => ({
  batchResolveLocales: vi.fn(async () => new Map()),
}));

// adapter-pg shape of a lost Serializable race: DriverAdapterError with cause.kind, no `.code`.
const serializationConflict = () =>
  Object.assign(new Error('write conflict'), {
    cause: { kind: 'TransactionWriteConflict' },
  });

const accept = () =>
  respondPairRequest_IO({
    stylist_account_id: STYLIST_ACCOUNT_ID,
    stylist_user_id: 'stylist-owner',
    stylist_pricing_plan: PricingPlanValue.PRO,
    pair_id: PAIR_ID,
    action: 'ACCEPT',
  });

describe('respondPairRequest_IO ACCEPT: serialization conflicts', () => {
  beforeEach(() => {
    harness.transaction.mockReset();
    harness.tx = {
      clientStylistPair: {
        findFirst: vi.fn(async () => ({
          id: PAIR_ID,
          client_user_id: CLIENT_USER_ID,
        })),
        count: vi.fn(async () => 0),
        updateMany: vi.fn(async () => ({ count: 1 })),
      },
      freeEmailEnrollment: { updateMany: vi.fn(async () => ({ count: 1 })) },
      emailLifecycleAction: {
        create: vi.fn(async () => ({ id: 'receipt', occurredAt: new Date() })),
      },
    };
  });

  it('retries a 40001 once and succeeds, as a Serializable transaction', async () => {
    harness.transaction
      .mockRejectedValueOnce(serializationConflict())
      .mockImplementation(async (fn: (tx: unknown) => Promise<unknown>) =>
        fn(harness.tx)
      );

    const result = await accept();

    expect(result.success).toBe(true);
    if (result.success) {
      expect(result.data.status).toBe('ACTIVE');
    }
    expect(harness.transaction).toHaveBeenCalledTimes(2);
    for (const call of harness.transaction.mock.calls) {
      expect(call[1]).toEqual({ isolationLevel: 'Serializable' });
    }
  });

  it('maps to 429 PAIRING_TOO_MANY_ACTIVE_SESSIONS only after the attempts are spent', async () => {
    harness.transaction.mockRejectedValue(serializationConflict());

    const result = await accept();

    // withWriteTx default: 3 attempts in total, then the last conflict is rethrown to the operation.
    expect(harness.transaction).toHaveBeenCalledTimes(3);
    expect(result.success).toBe(false);
    if (!result.success) {
      expect(result.error.type).toBe('PAIRING_TOO_MANY_ACTIVE_SESSIONS');
    }
  });

  it('does not retry a non-conflict failure', async () => {
    harness.transaction.mockRejectedValue(new Error('connection reset'));

    const result = await accept();

    expect(harness.transaction).toHaveBeenCalledTimes(1);
    expect(result.success).toBe(false);
    if (!result.success) {
      expect(result.error.type).toBe('DATABASE_ERROR');
    }
  });
});
