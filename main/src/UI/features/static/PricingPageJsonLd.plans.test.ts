import { describe, expect, it } from 'vitest';
import type { IntlMessages } from '../../../types/i18n';
import { buildPricingPlansJsonLd } from './PricingPageJsonLd.plans';
import { SNAPSHOT_FIXTURE as snapshot } from '../../../application/pricing/pricingSnapshot.fixtures';

const messages = {} as IntlMessages;

describe('pricing plan JSON-LD offers', () => {
  it('puts live offers on paid plans only, Free at 0 and Scale without price', () => {
    const entities = buildPricingPlansJsonLd(messages, 'pl', snapshot);
    const byId = (suffix: string) =>
      entities.find(e => String(e['@id']).endsWith(suffix));
    const pro = byId('#plan-pro')?.offers as Array<Record<string, unknown>>;
    expect(pro.map(o => o.priceCurrency)).toEqual(['PLN', 'EUR', 'USD']);
    expect(pro[0]?.price).toBe('79.00');
    expect((byId('#plan-free')?.offers as Record<string, unknown>).price).toBe(
      '0'
    );
    expect(byId('#plan-scale')?.offers).toBeUndefined();
    expect(
      buildPricingPlansJsonLd(messages, 'pl', null).some(
        e => 'offers' in e && e['@id'] !== byId('#plan-free')?.['@id']
      )
    ).toBe(false);
  });
});
