import type { PricingSnapshot } from './pricingSnapshot';

export const tier = (
  monthly: number,
  yearlyMonthly: number,
  yearlyTotal: number
) => ({
  monthly,
  yearlyMonthly,
  yearlyTotal,
});

export const SNAPSHOT_FIXTURE: PricingSnapshot = {
  fetchedAt: '2026-12-07T00:00:00.000Z',
  prices: {
    pln: {
      PRO: tier(7900, 6300, 75600),
      PRO_PLUS: tier(10900, 8700, 104400),
      STUDIO: tier(17900, 14300, 171600),
    },
    eur: {
      PRO: tier(1900, 1500, 18000),
      PRO_PLUS: tier(2900, 2300, 27600),
      STUDIO: tier(4900, 3900, 46800),
    },
    usd: {
      PRO: tier(1900, 1500, 18000),
      PRO_PLUS: tier(2900, 2300, 27600),
      STUDIO: tier(4900, 3900, 46800),
    },
  },
};
