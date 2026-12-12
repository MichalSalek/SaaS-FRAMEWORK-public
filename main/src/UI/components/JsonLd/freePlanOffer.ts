import { SEO_CONFIG } from '@kernel/policies/seo.policy';

// DECISION: the Free plan offer at price 0 is the app-level offer on every entity whose page offers
// the Free plan (for-studios sells paid tiers only and stays offer-less). A zero price cannot drift.
// Google treats `offers.price` as required for a SoftwareApplication rich result, and AI answer
// engines read it as "free to start". Paid prices appear only on /pricing plan entities, read live
// from the pricing API at ISR time (application/pricing/pricingSnapshot.ts), never as a static copy.
// (owner)
export const FREE_PLAN_OFFER_JSONLD = {
  '@type': 'Offer',
  name: 'Free Demo',
  price: '0',
  priceCurrency: 'PLN',
  availability: 'https://schema.org/InStock',
  url: `${SEO_CONFIG.domain}/pricing/`,
} as const;
