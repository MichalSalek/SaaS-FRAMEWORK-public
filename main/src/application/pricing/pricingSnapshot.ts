import { ROUTES_API } from '@kernel/domain/routing/routing.config';
import type { BillingCurrency } from '@kernel/domain/localization/country.config';
import type { PricingPlan } from '@kernel/domain/pricing/pricing.config';
import type { PricingPlanPrice } from '@kernel/models/pricing/pricing.dto';
import { formatMoney } from '@kernel/domain/pricing/money.format';

/**
 * Live price snapshot for the public pricing page HTML and JSON-LD.
 *
 * DECISION: the owner approved amounts in HTML and structured data on 2026-12-07, read live from
 * the pricing API (Stripe stays the only price source). The snapshot is fetched in
 * `getStaticProps` and refreshed by ISR (`revalidate`), so no amount is copied into code or
 * locales. A failed, partial or fallback response yields `null` and the page renders without
 * amounts instead of guessing. (owner)
 */

export const SNAPSHOT_CURRENCIES = ['pln', 'eur', 'usd'] as const;

/** Paid plans with a public list price (Scale is priced on request). */
export const SNAPSHOT_PAID_PLANS = ['PRO', 'PRO_PLUS', 'STUDIO'] as const;

export type SnapshotPaidPlan = (typeof SNAPSHOT_PAID_PLANS)[number];

export type SnapshotPlanPrice = {
  /** Gross monthly price, minor units. */
  monthly: number;
  /** Gross monthly equivalent of the yearly charge, minor units. */
  yearlyMonthly: number;
  /** Gross yearly charge, minor units. */
  yearlyTotal: number;
};

export type PricingSnapshot = {
  fetchedAt: string;
  prices: Record<BillingCurrency, Record<SnapshotPaidPlan, SnapshotPlanPrice>>;
};

type PlansResponse = {
  data?: {
    plans?: PricingPlanPrice[];
    currency?: string;
    is_fallback?: boolean;
    fetched_at?: string;
  };
};

const FETCH_TIMEOUT_MS = 5000;

function toPlanPrice(
  plan: PricingPlanPrice | undefined
): SnapshotPlanPrice | null {
  if (!plan) {
    return null;
  }
  const { monthly_price, yearly_monthly_price, yearly_total } = plan;
  if (
    typeof monthly_price !== 'number' ||
    typeof yearly_monthly_price !== 'number' ||
    typeof yearly_total !== 'number' ||
    monthly_price <= 0
  ) {
    return null;
  }
  return {
    monthly: monthly_price,
    yearlyMonthly: yearly_monthly_price,
    yearlyTotal: yearly_total,
  };
}

/** Pure parser of one currency response; exported for tests. */
export function parsePlansResponse(
  json: PlansResponse,
  currency: BillingCurrency
): Record<SnapshotPaidPlan, SnapshotPlanPrice> | null {
  const data = json.data;
  if (!data || data.currency !== currency || data.is_fallback !== false) {
    return null;
  }
  const byId = new Map<PricingPlan, PricingPlanPrice>(
    (data.plans ?? []).map(plan => [plan.plan_id, plan])
  );
  const result = {} as Record<SnapshotPaidPlan, SnapshotPlanPrice>;
  for (const planId of SNAPSHOT_PAID_PLANS) {
    const price = toPlanPrice(byId.get(planId));
    if (!price) {
      return null;
    }
    result[planId] = price;
  }
  return result;
}

async function fetchCurrency(
  backendUrl: string,
  currency: BillingCurrency
): Promise<{
  prices: Record<SnapshotPaidPlan, SnapshotPlanPrice>;
  fetchedAt: string;
} | null> {
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), FETCH_TIMEOUT_MS);
  try {
    const response = await fetch(
      `${backendUrl}${ROUTES_API.PRICING_GET_PLANS}?currency=${currency}`,
      { method: 'GET', signal: controller.signal }
    );
    if (!response.ok) {
      return null;
    }
    const json = (await response.json()) as PlansResponse;
    const prices = parsePlansResponse(json, currency);
    return prices
      ? { prices, fetchedAt: json.data?.fetched_at ?? new Date().toISOString() }
      : null;
  } catch {
    return null;
  } finally {
    clearTimeout(timeout);
  }
}

/** Server-only: call from getStaticProps. All three currencies or nothing. */
export async function fetchPricingSnapshot(
  backendUrl: string
): Promise<PricingSnapshot | null> {
  const results = await Promise.all(
    SNAPSHOT_CURRENCIES.map(currency => fetchCurrency(backendUrl, currency))
  );
  const [pln, eur, usd] = results;
  if (!pln || !eur || !usd) {
    return null;
  }
  return {
    fetchedAt: pln.fetchedAt,
    prices: { pln: pln.prices, eur: eur.prices, usd: usd.prices },
  };
}

const PLAN_VALUE_PREFIX: Record<SnapshotPaidPlan, string> = {
  PRO: 'pro',
  PRO_PLUS: 'plus',
  STUDIO: 'studio',
};

const CURRENCY_VALUE_SUFFIX: Record<BillingCurrency, string> = {
  pln: 'Pln',
  eur: 'Eur',
  usd: 'Usd',
};

/**
 * ICU values for `static.pricing.faq.aPrice`: `{proPln}`, `{proPlnYearly}`, `{proPlnTotal}` and
 * the same for `plus`/`studio` and `Eur`/`Usd`, formatted with currency codes for the page locale.
 */
export function buildPriceFaqValues(
  snapshot: PricingSnapshot,
  locale: string
): Record<string, string> {
  const values: Record<string, string> = {};
  for (const currency of SNAPSHOT_CURRENCIES) {
    for (const plan of SNAPSHOT_PAID_PLANS) {
      const key = `${PLAN_VALUE_PREFIX[plan]}${CURRENCY_VALUE_SUFFIX[currency]}`;
      const price = snapshot.prices[currency][plan];
      values[key] = formatMoney(price.monthly, currency, locale);
      values[`${key}Yearly`] = formatMoney(
        price.yearlyMonthly,
        currency,
        locale
      );
      values[`${key}Total`] = formatMoney(price.yearlyTotal, currency, locale);
    }
  }
  return values;
}

/** Plain `{name}` substitution for server-built JSON-LD text (no ICU plural/select in aPrice). */
export function fillPriceTemplate(
  template: string,
  values: Record<string, string>
): string {
  return template.replace(
    /\{(\w+)\}/g,
    (match, name: string) => values[name] ?? match
  );
}
