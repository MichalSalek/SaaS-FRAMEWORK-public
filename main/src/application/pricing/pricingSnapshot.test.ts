import { describe, expect, it } from 'vitest';
import {
  buildPriceFaqValues,
  fillPriceTemplate,
  parsePlansResponse,
} from './pricingSnapshot';
import { SNAPSHOT_FIXTURE, tier } from './pricingSnapshot.fixtures';

const plans = (pro: number) => [
  {
    plan_id: 'FREE',
    monthly_price: 0,
    yearly_monthly_price: 0,
    yearly_total: 0,
  },
  {
    plan_id: 'PRO',
    monthly_price: pro,
    yearly_monthly_price: 6300,
    yearly_total: 75600,
  },
  {
    plan_id: 'PRO_PLUS',
    monthly_price: 10900,
    yearly_monthly_price: 8700,
    yearly_total: 104400,
  },
  {
    plan_id: 'STUDIO',
    monthly_price: 17900,
    yearly_monthly_price: 14300,
    yearly_total: 171600,
  },
  {
    plan_id: 'SCALE',
    monthly_price: null,
    yearly_monthly_price: null,
    yearly_total: null,
  },
];

const response = (currency: string, isFallback = false, pro = 7900) =>
  ({
    data: { plans: plans(pro), currency, is_fallback: isFallback },
  }) as Parameters<typeof parsePlansResponse>[0];

describe('pricing snapshot', () => {
  it('parses a live response into the three paid plans', () => {
    expect(parsePlansResponse(response('pln'), 'pln')?.PRO).toEqual(
      tier(7900, 6300, 75600)
    );
  });

  it('rejects fallback, wrong currency and missing paid prices', () => {
    expect(parsePlansResponse(response('pln', true), 'pln')).toBeNull();
    expect(parsePlansResponse(response('eur'), 'pln')).toBeNull();
    expect(parsePlansResponse(response('pln', false, 0), 'pln')).toBeNull();
  });

  it('fills the price answer with every currency and leaves no placeholder', () => {
    const values = buildPriceFaqValues(SNAPSHOT_FIXTURE, 'pl');
    const text = fillPriceTemplate(
      'Pro {proPln} albo {proPlnYearly} ({proPlnTotal}); {studioEur}, {plusUsd}',
      values
    );
    expect(text).not.toMatch(/\{\w+\}/);
    expect(text.replace(/\s/g, ' ')).toContain('79 PLN');
    expect(text.replace(/\s/g, ' ')).toContain('756 PLN');
    expect(text.replace(/\s/g, ' ')).toContain('49 EUR');
  });
});
