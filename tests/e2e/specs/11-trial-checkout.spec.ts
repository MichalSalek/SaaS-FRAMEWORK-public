// tests/e2e/specs/11-trial-checkout.spec.ts
//
// CRITICAL PATH #11 (plan selection to embedded checkout surface): an authenticated stylist enters the
// paid-plan checkout. The ACCOUNT_CHECKOUT_SESSION API mints a usable checkout (discriminated-union
// body keyed by `mode`), and the /pricing CTAs are wired into the pay funnel. A trial is claimed inside
// the embedded checkout, not via a standalone redirect route.
//
// Scope (mirrors spec 02): Stripe's hosted checkout is out; scripted browsers cannot traverse Stripe's
// own pages (bot detection, MFA) and the payment needs webhooks replayed to the dev backend. Verified:
//   a) ACCOUNT_CHECKOUT_SESSION is reachable and returns a recognised `mode`
//      (checkout_elements with clientSecret, free_selected, hosted_fallback),
//   b) the pricing CTAs carry a plan intent and navigate into the pay funnel,
//   c) the Stripe billing-portal route is reachable for an authed stylist.

import { test, expect, type Page } from '@playwright/test';
import { loginViaDevToken } from '../helpers/auth';
import { apiCall } from '../helpers/api';
import { setPolishProOffer } from '../helpers/pricing';
import { dismissCookieBanner } from '../helpers/ui';
import { E2E_ENV } from '../helpers/env';
import {
  ROUTES_API,
  ROUTES_FRONT,
} from '../../../.shared-kernel/domain/routing/routing.config';
import { PricingPlanValue } from '../../../.shared-kernel/domain/pricing/pricing.config';

test.describe('trial → checkout flow', () => {
  let stylistToken = '';

  test.beforeAll(async () => {
    stylistToken = await fetchStylistToken();
  });

  test('checkout-session API is reachable and returns a usable checkout', async () => {
    // Direct API probe of the live checkout surface (embedded checkout).
    // A healthy backend returns 200 with a discriminated-union body keyed by
    // `mode` (checkout_elements → clientSecret / free_selected / hosted_fallback).
    const result = await apiCall<{
      data?: { mode?: string; clientSecret?: string; url?: string };
      event?: string;
    }>(ROUTES_API.ACCOUNT_CHECKOUT_SESSION, {
      method: 'POST',
      token: stylistToken,
      body: {
        planId: PricingPlanValue.PRO,
        billingPeriod: 'month',
        source: 'e2e-checkout-probe',
      },
    });

    // Accept 200 (checkout minted), 409 (already active), 422 (plan ineligible).
    // Reject 401/403 (auth broken) and 5xx (handler crash).
    expect(
      [200, 409, 422].includes(result.status),
      `checkout-session returned unexpected status ${result.status}. Event: ${result.body?.event}`
    ).toBe(true);
    expect(result.status).not.toBe(401);
    expect(result.status).not.toBe(403);

    // "Usable checkout": a 200 must carry a recognised discriminated-union mode,
    // and an embedded checkout must actually ship a clientSecret (an empty/garbled
    // 200 body would otherwise pass a status-only check while shipping nothing the
    // client can render).
    if (result.status === 200) {
      const mode = result.body?.data?.mode ?? '';
      expect(
        ['checkout_elements', 'free_selected', 'hosted_fallback'].includes(
          mode
        ),
        `checkout-session 200 with unrecognised mode: ${mode}`
      ).toBe(true);
      if (mode === 'checkout_elements') {
        expect(result.body?.data?.clientSecret).toBeTruthy();
      }
    }
  });

  test('stylist can carry a priced Pro plan and annual period into checkout', async ({
    page,
    context,
  }) => {
    await loginViaDevToken(context, E2E_ENV.USERS.STYLIST);
    await setPolishProOffer(page, true);
    await page.goto(ROUTES_FRONT.PRICING);
    await dismissCookieBanner(page);
    await expect(
      page.getByRole('button', { name: 'Twój obecny plan' })
    ).toBeDisabled();
    await page.getByRole('button', { name: /Rocznie/ }).click();

    const offer = proCard(page).getByRole('link');
    await expect(offer).toHaveAttribute(
      'href',
      /planId=PRO&billingPeriod=year/
    );
    // Opening the pay page also submits the plan to the billing provider.
    // This navigation case only needs the handoff and its submitted intent.
    const checkoutPath = (url: URL) =>
      url.pathname.replace(/\/$/, '') === ROUTES_API.ACCOUNT_CHECKOUT_SESSION;
    await page.route(checkoutPath, route =>
      route.fulfill({
        status: 503,
        json: { error: 'Checkout unavailable in this test' },
      })
    );
    const checkoutRequest = page.waitForRequest(
      request =>
        request.method() === 'POST' && checkoutPath(new URL(request.url()))
    );
    await offer.click();
    expect((await checkoutRequest).postDataJSON()).toMatchObject({
      planId: PricingPlanValue.PRO,
      billingPeriod: 'year',
    });
    await expect(page).toHaveURL(
      url =>
        url.pathname.replace(/\/$/, '') === ROUTES_FRONT.USER_ACCOUNT_PAY &&
        url.searchParams.get('planId') === PricingPlanValue.PRO &&
        url.searchParams.get('billingPeriod') === 'year'
    );
  });

  test('stylist cannot start paid checkout when Stripe prices are unavailable', async ({
    page,
    context,
  }) => {
    await loginViaDevToken(context, E2E_ENV.USERS.STYLIST);
    await setPolishProOffer(page, false);
    await page.goto(ROUTES_FRONT.PRICING);
    await dismissCookieBanner(page);
    await expect(
      page.getByRole('button', { name: 'Twój obecny plan' })
    ).toBeDisabled();
    await expect(proCard(page).getByRole('button')).toBeDisabled();
    await expect(proCard(page).getByRole('link')).toHaveCount(0);
  });

  test('stripe portal endpoint is reachable for authenticated stylist', async () => {
    // Secondary probe: the portal route is the post-trial management surface.
    // Accept 200 (portal URL returned) or 404/409 (no active subscription yet).
    const result = await apiCall<{ data?: { url?: string }; event?: string }>(
      ROUTES_API.ACCOUNT_STRIPE_PORTAL,
      { method: 'POST', token: stylistToken, body: {} }
    );

    expect(
      [200, 404, 409, 422].includes(result.status),
      `stripe/portal returned ${result.status}. Event: ${result.body?.event}`
    ).toBe(true);
    // Must not be 401 (unauthenticated) or 5xx.
    expect(result.status).not.toBe(401);
    expect(result.status).toBeLessThan(500);
  });
});

// ---------------------------------------------------------------------------
// Internal helpers
// ---------------------------------------------------------------------------

async function fetchStylistToken(): Promise<string> {
  const { fetchDevLoginToken } = await import('../helpers/auth');
  return fetchDevLoginToken(E2E_ENV.USERS.STYLIST);
}

function proCard(page: Page) {
  return page.getByRole('article').filter({
    has: page.getByRole('heading', { name: 'Pro', exact: true }),
  });
}
