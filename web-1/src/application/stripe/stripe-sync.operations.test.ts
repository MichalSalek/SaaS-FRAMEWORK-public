/**
 * syncAccountWithStripe — the "customer is gone" reset fires only on Stripe's `resource_missing`.
 * A transient Stripe failure (429, timeout, outage) must leave a paying account untouched.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest';

import { mockDb } from '../../test-utils/mockApiHandler';

const { retrieveMock, listMock, reportMock, reconcileMock } = vi.hoisted(
  () => ({
    retrieveMock: vi.fn(),
    listMock: vi.fn(),
    reportMock: vi.fn(),
    reconcileMock: vi.fn(async (_arg: unknown) => undefined),
  })
);

vi.mock('@app/debugger/error-handler', () => ({
  reportIssueBackend: reportMock,
}));
vi.mock('./adapters/stripe.adapter', () => ({
  getStripe: () => ({
    customers: { retrieve: retrieveMock },
    subscriptions: { list: listMock },
  }),
}));
vi.mock('./webhooks/stripe-webhooks.utils', () => ({
  dispatchCriticalAlert: vi.fn(),
  extractPlanIdFromSubscription: vi.fn(),
}));
vi.mock('@app/interceptors/salon-derived-cleanup.gateway', () => ({
  reconcileSalonDerivedPairings_IO: reconcileMock,
}));

import { syncAccountWithStripe } from './stripe-sync.operations';

const stripeError = (code: string | undefined, statusCode: number): Error =>
  Object.assign(new Error(`stripe ${statusCode}`), { code, statusCode });

describe('syncAccountWithStripe — customer lookup failure', () => {
  const updateMock = vi.fn(async (_arg: unknown) => ({}));

  beforeEach(() => {
    retrieveMock.mockReset();
    listMock.mockReset();
    reportMock.mockClear();
    reconcileMock.mockClear();
    updateMock.mockClear();
    mockDb({
      stylistAccount: {
        findUnique: async () => ({
          account_id: 'acc_1',
          stripe_customer_id: 'cus_1',
          subscription_id: 'sub_1',
          pricing_plan: 'PRO',
          payment_status: 'PAID',
          account_status: 'ACTIVE',
          subscription_status: 'ACTIVE',
          admin_plan_override: false,
        }),
        update: updateMock,
      },
    });
  });

  it.each([
    ['rate limit', stripeError('rate_limit', 429)],
    ['timeout without a Stripe code', new Error('Request timed out')],
    ['Stripe outage', stripeError(undefined, 503)],
  ])('keeps the paying account untouched on a %s', async (_label, error) => {
    retrieveMock.mockRejectedValue(error);

    await syncAccountWithStripe({ accountId: 'acc_1' });

    expect(updateMock).not.toHaveBeenCalled();
    expect(listMock).not.toHaveBeenCalled();
    expect(reportMock).toHaveBeenCalledWith(
      expect.objectContaining({ namespace: 'STRIPE_SYNC_ERROR', mode: 'error' })
    );
  });

  it('resets the account when Stripe says the customer does not exist', async () => {
    retrieveMock.mockRejectedValue(stripeError('resource_missing', 404));

    await syncAccountWithStripe({ accountId: 'acc_1' });

    expect(updateMock).toHaveBeenCalledTimes(1);
    expect(updateMock.mock.calls[0]?.[0]).toMatchObject({
      where: { account_id: 'acc_1' },
      data: { stripe_customer_id: null, pricing_plan: 'FREE' },
    });
  });

  it('resets the account when the customer is marked deleted', async () => {
    retrieveMock.mockResolvedValue({ id: 'cus_1', deleted: true });

    await syncAccountWithStripe({ accountId: 'acc_1' });

    expect(updateMock).toHaveBeenCalledTimes(1);
  });
});
