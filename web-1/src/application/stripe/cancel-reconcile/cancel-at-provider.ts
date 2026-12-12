import type Stripe from 'stripe';
import { getStripe } from '../adapters/stripe.adapter';
import {
  retryStripeOperation,
  type StripeRetryResult,
} from '../stripe-retry.utils';

export async function cancelAtProvider(
  userId: string,
  accountId: string,
  subscriptionId: string
): Promise<StripeRetryResult<Stripe.Subscription>> {
  let stripe: ReturnType<typeof getStripe>;
  try {
    stripe = getStripe();
  } catch {
    // Local initialization cannot issue a request. Keep the known subscription on the normal recovery path.
    return {
      ok: false,
      attempts: [
        {
          attempt: 1,
          ok: false,
          retryable: false,
          errorCode: 'stripe_client_unavailable',
          errorMessage:
            'Stripe client initialization failed before cancellation',
        },
      ],
    };
  }
  return retryStripeOperation({
    fn: () => stripe.subscriptions.cancel(subscriptionId),
    namespace: 'STRIPE_SUBSCRIPTION_CANCEL_ON_USER_DELETE',
    payload: { userId, accountId, subscriptionId },
  });
}
