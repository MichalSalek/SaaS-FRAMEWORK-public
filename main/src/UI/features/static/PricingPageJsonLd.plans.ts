import { resolveDefaultOgAsset } from '../../assets/brandAssets';
import { SEO_CONFIG } from '@kernel/policies/seo.policy';
import {
  getPlanDisplayName,
  type PricingPlan,
} from '@kernel/domain/pricing/pricing.config';
import { PLAN_TIER_ORDER } from '@kernel/domain/pricing/pricing-policy';
import type { IntlMessages } from '../../../types/i18n';
import { resolveMsgKey } from '../../../application/i18n/resolve-msg-key';
import { resolvePlanFeatures } from '../../../application/pricing/plan-features.catalog';
import { planFeatureSentence } from './planFeatures.jsonld';
import { FREE_PLAN_OFFER_JSONLD } from '../../components/JsonLd/freePlanOffer';
import {
  SNAPSHOT_CURRENCIES,
  SNAPSHOT_PAID_PLANS,
  type PricingSnapshot,
  type SnapshotPaidPlan,
} from '../../../application/pricing/pricingSnapshot';

/* ─── Shared constants (pricing data SSOT, see PRICING_PACKAGING.md §4) ─── */

const BRAND_REF = { '@type': 'Organization', name: 'Nailfolio' } as const;

// DECISION: plan entities are Service, not Product: Google validates every Product for
// "Product snippets" and requires review or aggregateRating per product, and attaching the
// app-wide aggregateRating to each plan would be misleading markup. A SaaS plan is a service
// and stays a valid `Offer.itemOffered`. Paid plans carry offers only from the live price
// snapshot (Stripe through the pricing API, refreshed by ISR; owner): one Offer per
// currency with monthly and yearly UnitPriceSpecification. Without a snapshot they stay
// price-less rather than guess. Scale is priced on request and never carries a price.

function paidPlanOffers(
  snapshot: PricingSnapshot,
  planId: SnapshotPaidPlan
): Array<Record<string, unknown>> {
  return SNAPSHOT_CURRENCIES.map(currency => {
    const price = snapshot.prices[currency][planId];
    const priceCurrency = currency.toUpperCase();
    return {
      '@type': 'Offer',
      price: (price.monthly / 100).toFixed(2),
      priceCurrency,
      availability: 'https://schema.org/InStock',
      url: `${SEO_CONFIG.domain}/pricing/`,
      priceSpecification: [
        {
          '@type': 'UnitPriceSpecification',
          price: (price.monthly / 100).toFixed(2),
          priceCurrency,
          billingDuration: 'P1M',
          unitCode: 'MON',
          valueAddedTaxIncluded: true,
        },
        {
          '@type': 'UnitPriceSpecification',
          price: (price.yearlyTotal / 100).toFixed(2),
          priceCurrency,
          billingDuration: 'P1Y',
          unitCode: 'ANN',
          valueAddedTaxIncluded: true,
        },
      ],
    };
  });
}

function planOffers(
  snapshot: PricingSnapshot | null,
  planId: PricingPlan
): Record<string, unknown> {
  if (planId === 'FREE') {
    return { offers: FREE_PLAN_OFFER_JSONLD };
  }
  const paid = SNAPSHOT_PAID_PLANS.find(id => id === planId);
  if (snapshot === null || paid === undefined) {
    return {};
  }
  return { offers: paidPlanOffers(snapshot, paid) };
}

/* ─── Service schemas per plan (5 plans, live offers when a snapshot exists) ─── */

const PLAN_MSG_PREFIX: Record<PricingPlan, string> = {
  FREE: 'free',
  PRO: 'pro',
  PRO_PLUS: 'proPlus',
  STUDIO: 'studio',
  SCALE: 'scale',
};

const PLAN_META = PLAN_TIER_ORDER.map(planId => ({
  planId,
  idFragment: `plan-${planId.toLowerCase().replace(/_/g, '-')}`,
  name: `Nailfolio ${getPlanDisplayName(planId)}`,
  msgPrefix: PLAN_MSG_PREFIX[planId],
}));

export function buildPricingPlansJsonLd(
  messages: IntlMessages,
  locale: string | undefined = 'pl',
  priceSnapshot: PricingSnapshot | null = null
): Array<Record<string, unknown>> {
  return PLAN_META.map(plan => ({
    '@context': 'https://schema.org',
    '@type': 'Service',
    '@id': `${SEO_CONFIG.domain}/pricing/#${plan.idFragment}`,
    name: plan.name,
    description: planFeatureSentence(
      messages,
      locale,
      resolvePlanFeatures(plan.planId)
    ),
    image: `${SEO_CONFIG.domain}${resolveDefaultOgAsset(locale)}`,
    brand: BRAND_REF,
    provider: { '@id': `${SEO_CONFIG.domain}/#organization` },
    category: 'SaaS Subscription',
    audience: {
      '@type': 'BusinessAudience',
      audienceType: resolveMsgKey(
        messages,
        `seo.pricing.jsonLd.${plan.msgPrefix}Audience`
      ),
    },
    ...planOffers(priceSnapshot, plan.planId),
  }));
}
