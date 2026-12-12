import { describe, expect, it } from 'vitest';
import {
  addressLookupStale,
  addressSectionFrom,
  planAddressWrite,
  reconcileAddressWrite,
  type StoredAddress,
} from './account-address-write.helpers';

const stored: StoredAddress = {
  address_street: 'Ul. Długa 1',
  address_city: 'Kraków',
  address_postal_code: '30-001',
  address_country: 'PL',
  latitude: 50.06,
  longitude: 19.94,
};

describe('planAddressWrite', () => {
  it('does not invent Poland when no country is known', () => {
    const plan = planAddressWrite({ address_city: 'East Hartford' }, null);
    expect(plan).toMatchObject({ ok: true, geocode: null });
    if (plan.ok) {
      expect(plan.patch.address_country).not.toBe('Poland');
    }
  });

  it('normalizes a selected country and clears a pin when the country changes', () => {
    const plan = planAddressWrite(
      { address_country: 'Germany' },
      { ...stored, address_city: 'Berlin' }
    );
    expect(plan).toMatchObject({
      ok: true,
      patch: { address_country: 'DE' },
      clearCoordinates: true,
      geocode: { country: 'DE' },
    });
  });
  it('preserves punctuation and apartment numbers in a street address', () => {
    const result = planAddressWrite(
      { address_city: 'Kraków', address_street: ' ul. Długa 12/4 ' },
      stored
    );
    expect(result).toMatchObject({
      ok: true,
      patch: { address_street: 'ul. Długa 12/4' },
    });
  });
  it('refuses a city clear when another writer added a street after preflight', () => {
    const before = { ...stored, address_street: null };
    expect(planAddressWrite({ address_city: null }, before).ok).toBe(true);
    expect(
      reconcileAddressWrite(
        { address_city: null },
        { ...before, address_street: 'Długa 12' },
        null
      )
    ).toEqual({ ok: false });
  });
  it('discards coordinates resolved for an address changed by another writer', () => {
    const query = {
      city: 'Warszawa',
      street: 'Długa 12',
      postal_code: '00-001',
      country: 'PL',
    };
    const fresh = reconcileAddressWrite(
      { address_city: 'Warszawa', address_street: 'Długa 12' },
      { ...stored, address_postal_code: '00-002' },
      { query, latitude: 52.1, longitude: 21.1 }
    );
    expect(fresh.ok).toBe(true);
    if (fresh.ok) {
      expect(fresh.patch.latitude).toBeNull();
      expect(fresh.patch.longitude).toBeNull();
    }
  });
  it('leaves coordinates alone when the payload has no address keys', () => {
    expect(planAddressWrite({}, stored)).toEqual({
      ok: true,
      patch: {},
      geocode: null,
      clearCoordinates: false,
    });
  });

  it('geocodes only when the city remains and the address changed', () => {
    const plan = planAddressWrite(
      { address_city: 'Warszawa', address_street: 'ul. Mokotowska 12' },
      stored
    );
    expect(plan.ok).toBe(true);
    if (!plan.ok) {
      return;
    }
    expect(plan.clearCoordinates).toBe(true);
    expect(plan.geocode).toEqual({
      street: 'ul. Mokotowska 12',
      city: 'Warszawa',
      postal_code: '30-001',
      country: 'PL',
    });
    expect(plan.patch).toEqual({
      address_city: 'Warszawa',
      address_street: 'ul. Mokotowska 12',
    });
  });

  it('retries an unchanged complete address with no point', () => {
    const plan = planAddressWrite(
      {
        address_city: 'Kraków',
        address_country: 'PL',
        address_street: 'Ul. Długa 1',
      },
      { ...stored, latitude: null, longitude: null }
    );
    expect(plan).toMatchObject({
      ok: true,
      geocode: { city: 'Kraków', country: 'PL' },
    });
  });

  it('clears the stale point when a normalized city changes and no geocode succeeds', () => {
    const result = reconcileAddressWrite(
      { address_city: ' warszawa ' },
      stored,
      null
    );
    expect(result).toMatchObject({
      ok: true,
      patch: { address_city: 'Warszawa', latitude: null, longitude: null },
    });
  });

  it('does not treat city casing and whitespace as a different city', () => {
    expect(
      planAddressWrite({ address_city: ' kraków ' }, stored)
    ).toMatchObject({
      ok: true,
      geocode: null,
      clearCoordinates: false,
    });
  });

  it('does not geocode when the merged address is unchanged', () => {
    const plan = planAddressWrite({ address_city: 'Kraków' }, stored);
    expect(plan.ok).toBe(true);
    if (!plan.ok) {
      return;
    }
    expect(plan.geocode).toBeNull();
    expect(plan.clearCoordinates).toBe(false);
  });

  it('clears coordinates when the city is removed and the street is empty', () => {
    const plan = planAddressWrite(
      { address_city: null, address_street: '' },
      stored
    );
    expect(plan).toMatchObject({
      ok: true,
      clearCoordinates: true,
      geocode: null,
      patch: { address_city: null, address_street: null },
    });
  });

  it('refuses a street when no city remains', () => {
    expect(
      planAddressWrite(
        { address_street: 'ul. Mokotowska 12' },
        {
          ...stored,
          address_city: null,
        }
      )
    ).toEqual({ ok: false });
    expect(
      planAddressWrite(
        { address_city: '  ', address_street: 'ul. Mokotowska 12' },
        stored
      )
    ).toEqual({ ok: false });
  });
});

describe('addressLookupStale', () => {
  const target = {
    street: stored.address_street,
    city: 'Warszawa',
    postal_code: stored.address_postal_code,
    country: 'PL',
  };
  it('rejects a delayed lookup after a different newer address was saved', () => {
    expect(
      addressLookupStale(
        stored,
        { ...stored, address_city: 'Gdańsk' },
        target,
        { address_city: 'Warszawa' }
      )
    ).toBe(true);
  });
  it('accepts the fresh point when the same target was saved concurrently', () => {
    const current = {
      ...stored,
      address_city: 'Warszawa',
      latitude: null,
      longitude: null,
    };
    expect(
      addressLookupStale(stored, current, target, { address_city: 'Warszawa' })
    ).toBe(false);
    expect(
      reconcileAddressWrite({ address_city: 'Warszawa' }, current, {
        query: target,
        latitude: 52,
        longitude: 21,
      })
    ).toMatchObject({ ok: true, patch: { latitude: 52, longitude: 21 } });
  });
  it('preserves an independent street edit and discards the old lookup', () => {
    const current = { ...stored, address_street: 'Nowa 2' };
    const input = { address_city: 'Warszawa' };
    expect(addressLookupStale(stored, current, target, input)).toBe(false);
    expect(
      reconcileAddressWrite(input, current, {
        query: target,
        latitude: 52,
        longitude: 21,
      })
    ).toMatchObject({
      ok: true,
      patch: { address_city: 'Warszawa', latitude: null, longitude: null },
    });
  });
  it('does not treat a different point alone as an address conflict', () => {
    expect(
      addressLookupStale(stored, { ...stored, latitude: 51 }, target, {
        address_city: 'Warszawa',
      })
    ).toBe(false);
  });
});

describe('addressSectionFrom', () => {
  it('copies only address keys that the payload actually sent', () => {
    expect(
      addressSectionFrom({
        phone: '+48 500 100 200',
        address_city: null,
        pricing_plan: 'SCALE',
      })
    ).toEqual({ address_city: null });
  });
});
