/**
 * Stripe webhook: losing the optimistic claim (another transaction already processed the event) is
 * a typed rollback signal, answered with an idempotent 200 and no failure record. Any other error
 * thrown inside the transaction is a real failure (5xx + failure record, so Stripe retries).
 */
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { createMocks } from 'node-mocks-http';
import type { NextApiRequest, NextApiResponse } from 'next';
import { mockDb } from '../mockApiHandler';
import type * as ClaimModuleNs from '@app/stripe/webhooks/stripe-webhook-claim';

type ClaimModule = typeof ClaimModuleNs;

const mocks = vi.hoisted(() => ({
  route: vi.fn(),
  recordFailure: vi.fn(async () => undefined),
}));

vi.mock('@app/stripe/webhooks/stripe-webhook-signature', () => ({
  verifyWebhookRequest: () => ({ proceed: true }),
  constructStripeEvent: async () => ({
    id: 'evt_1',
    type: 'customer.subscription.updated',
    created: 1_800_000_000,
    data: { object: {} },
  }),
}));
vi.mock('@app/stripe/webhooks/stripe-webhook-claim', async importOriginal => ({
  ...(await importOriginal<ClaimModule>()),
  checkIdempotencyAndRecord: vi.fn(async () => true),
  recordHandlerFailure: mocks.recordFailure,
}));
vi.mock('@app/stripe/webhooks/stripe-event-prefetch', () => ({
  prefetchStripeEventContext: vi.fn(async () => ({})),
}));
vi.mock('@app/stripe/webhooks/stripe-event-router', () => ({
  routeStripeEvent: mocks.route,
}));

import stripeWebhook from '../../pages/api/v1/webhooks/stripe/index';

const post = async (): Promise<number> => {
  const { req, res } = createMocks<NextApiRequest, NextApiResponse>({
    method: 'POST',
    url: '/api/v1/webhooks/stripe',
  });
  await stripeWebhook(req, res);
  return res._getStatusCode();
};

describe('stripe webhook claim race', () => {
  beforeEach(() => {
    mocks.route.mockReset();
    mocks.recordFailure.mockClear();
  });

  it('acks a lost claim with 200, never runs the handler and records no failure', async () => {
    const updateMany = vi.fn(async () => ({ count: 0 }));
    mockDb({ stripeEvent: { updateMany } });

    expect(await post()).toBe(200);
    expect(updateMany).toHaveBeenCalledTimes(1);
    expect(mocks.route).not.toHaveBeenCalled();
    expect(mocks.recordFailure).not.toHaveBeenCalled();
  });

  it('answers a handler failure with 5xx and records it for the janitor', async () => {
    mockDb({ stripeEvent: { updateMany: async () => ({ count: 1 }) } });
    mocks.route.mockRejectedValueOnce(new Error('handler exploded'));

    expect(await post()).toBeGreaterThanOrEqual(500);
    expect(mocks.recordFailure).toHaveBeenCalledTimes(1);
  });
});
