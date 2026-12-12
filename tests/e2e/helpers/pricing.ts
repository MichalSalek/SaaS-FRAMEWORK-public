import type { Page } from '@playwright/test';
import { ROUTES_API } from '../../../.shared-kernel/domain/routing/routing.config';
import { PricingPlanValue } from '../../../.shared-kernel/domain/pricing/pricing.config';

// Fix the two external inputs to the pricing UI: the detected market and
// the Stripe quote. The application still resolves the user's real plan.
export async function setPolishProOffer(page: Page, available: boolean) {
  await page.route(`**${ROUTES_API.PRICING_GET_MARKET}*`, route =>
    route.fulfill({
      json: {
        event: 'PRICING_PLANS_FETCHED',
        data: {
          country_code: 'PL',
          currency: 'pln',
          source: 'ip',
          international_billing_enabled: false,
        },
      },
    })
  );
  await page.route(`**${ROUTES_API.PRICING_GET_PLANS}*`, route =>
    route.fulfill({
      json: {
        event: 'PRICING_PLANS_FETCHED',
        data: {
          plans: [
            {
              plan_id: PricingPlanValue.PRO,
              monthly_price: available ? 5000 : null,
              yearly_monthly_price: available ? 4000 : null,
              yearly_total: available ? 48000 : null,
            },
          ],
          currency: 'pln',
          fetched_at: new Date().toISOString(),
          is_fallback: !available,
        },
      },
    })
  );
}
