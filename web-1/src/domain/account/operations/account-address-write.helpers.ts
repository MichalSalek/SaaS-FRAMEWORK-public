// A profile save names only the fields the editor changed. Address keys that
// are absent stay as stored, so a phone save cannot wipe a city.

import { VALIDATION_POLICY } from '@kernel/policies/validation.policy';
import { VALIDATION_LENGTHS } from '@kernel/policies/validation.config';
import { normalizeCountryCode } from '@kernel/domain/localization/country.config';

export type AddressSection = {
  address_street?: string | null;
  address_city?: string | null;
  address_postal_code?: string | null;
  address_country?: string | null;
};

export type StoredAddress = {
  address_street: string | null;
  address_city: string | null;
  address_postal_code: string | null;
  address_country: string | null;
  latitude?: number | null;
  longitude?: number | null;
};

export type GeocodeQuery = {
  street: string | null;
  city: string;
  postal_code: string | null;
  country: string;
};

export type GeocodedAddress = {
  query: GeocodeQuery;
  latitude: number;
  longitude: number;
};

/** Revalidate under the owner's row lock; a result for an older address must never replace its pin. */
export function reconcileAddressWrite(
  section: AddressSection,
  current: StoredAddress | null,
  geocoded: GeocodedAddress | null
):
  | { ok: false }
  | {
      ok: true;
      patch: Partial<StoredAddress> & {
        latitude?: number | null;
        longitude?: number | null;
      };
    } {
  const plan = planAddressWrite(section, current);
  if (!plan.ok) {
    return plan;
  }
  const merged = { ...current, ...plan.patch };
  const sameAddress =
    geocoded !== null &&
    (merged.address_street ?? null) === geocoded.query.street &&
    titled(merged.address_city) === geocoded.query.city &&
    (merged.address_postal_code ?? null) === geocoded.query.postal_code &&
    normalizeCountryCode(merged.address_country) === geocoded.query.country;
  return {
    ok: true,
    patch: {
      ...plan.patch,
      ...(plan.clearCoordinates ? { latitude: null, longitude: null } : {}),
      ...(sameAddress && geocoded !== null
        ? { latitude: geocoded.latitude, longitude: geocoded.longitude }
        : {}),
    },
  };
}

export type AddressWritePlan =
  | { ok: false }
  | {
      ok: true;
      patch: Partial<StoredAddress>;
      geocode: GeocodeQuery | null;
      clearCoordinates: boolean;
    };

const ADDRESS_KEYS = [
  'address_street',
  'address_city',
  'address_postal_code',
  'address_country',
] as const;

const hasOwn = (source: object, key: string): boolean =>
  Object.prototype.hasOwnProperty.call(source, key);

const blankToNull = (value: string | null | undefined): string | null => {
  if (value == null) {
    return null;
  }
  const trimmed = value.trim();
  return trimmed === '' ? null : trimmed;
};

const titled = (value: string | null | undefined): string | null => {
  const normalized =
    VALIDATION_POLICY.utils.normalizeStringCapitalizedWords(value);
  return normalized === '' ? null : normalized;
};

// DECISION: geocode changed addresses and explicit complete retries without a point.
// A city or country change clears the old point even when lookup fails; other
// address edits retain it on failure. A street without a city is refused.
export function planAddressWrite(
  section: AddressSection,
  current: StoredAddress | null
): AddressWritePlan {
  const touched = ADDRESS_KEYS.some(key => hasOwn(section, key));
  if (!touched) {
    return { ok: true, patch: {}, geocode: null, clearCoordinates: false };
  }
  const stored: StoredAddress = current ?? {
    address_street: null,
    address_city: null,
    address_postal_code: null,
    address_country: null,
  };
  const nextStreet = hasOwn(section, 'address_street')
    ? blankToNull(section.address_street)
    : stored.address_street;
  const nextCity = hasOwn(section, 'address_city')
    ? titled(section.address_city)
    : stored.address_city;
  const nextPostal = hasOwn(section, 'address_postal_code')
    ? blankToNull(section.address_postal_code) === null
      ? null
      : VALIDATION_POLICY.utils.normalizeStringEliminateWhitespaces(
          section.address_postal_code
        )
    : stored.address_postal_code;
  const nextCountry = hasOwn(section, 'address_country')
    ? normalizeCountryCode(blankToNull(section.address_country))
    : normalizeCountryCode(stored.address_country);

  if (nextStreet && !nextCity) {
    return { ok: false };
  }

  const patch: Partial<StoredAddress> = {};
  if (hasOwn(section, 'address_street')) {
    patch.address_street = nextStreet;
  }
  if (hasOwn(section, 'address_city')) {
    patch.address_city = nextCity;
  }
  if (hasOwn(section, 'address_postal_code')) {
    patch.address_postal_code = nextPostal;
  }
  if (hasOwn(section, 'address_country')) {
    patch.address_country = nextCountry;
  }

  const changed =
    nextStreet !== stored.address_street ||
    nextCity !== titled(stored.address_city) ||
    nextPostal !== stored.address_postal_code ||
    nextCountry !== normalizeCountryCode(stored.address_country);

  if (!nextCity || !nextCountry) {
    return { ok: true, patch, geocode: null, clearCoordinates: true };
  }
  const retryMissingPoint =
    hasOwn(section, 'address_city') &&
    hasOwn(section, 'address_country') &&
    (stored.latitude == null || stored.longitude == null);
  if (!changed && !retryMissingPoint) {
    return { ok: true, patch, geocode: null, clearCoordinates: false };
  }
  return {
    ok: true,
    patch,
    clearCoordinates:
      nextCity !== titled(stored.address_city) ||
      nextCountry !== normalizeCountryCode(stored.address_country),
    geocode: {
      street: nextStreet,
      city: nextCity,
      postal_code: nextPostal,
      country: nextCountry,
    },
  };
}

const readSentString = (
  source: object,
  key: string
): string | null | undefined => {
  if (!hasOwn(source, key)) {
    return undefined;
  }
  const value = Object.getOwnPropertyDescriptor(source, key)?.value as unknown;
  return typeof value === 'string' ? value : null;
};

export function addressSectionFrom(
  source: object | null | undefined
): AddressSection {
  if (source == null) {
    return {};
  }
  const section: AddressSection = {};
  const street = readSentString(source, 'address_street');
  const city = readSentString(source, 'address_city');
  const postal = readSentString(source, 'address_postal_code');
  const country = readSentString(source, 'address_country');
  if (street !== undefined) {
    section.address_street = street;
  }
  if (city !== undefined) {
    section.address_city = city;
  }
  if (postal !== undefined) {
    section.address_postal_code = postal;
  }
  if (country !== undefined) {
    section.address_country = country;
  }
  return section;
}

/** An older lookup may not overwrite a newer edit of the same address field. */
export function addressLookupStale(
  before: StoredAddress | null,
  current: StoredAddress | null,
  query: GeocodeQuery | null,
  section: AddressSection
): boolean {
  if (!query || !before || !current) {
    return false;
  }
  const previous = [
    before.address_street,
    titled(before.address_city),
    before.address_postal_code,
    normalizeCountryCode(before.address_country),
  ];
  const now = [
    current.address_street,
    titled(current.address_city),
    current.address_postal_code,
    normalizeCountryCode(current.address_country),
  ];
  const target = [query.street, query.city, query.postal_code, query.country];
  return ADDRESS_KEYS.some(
    (key, i) =>
      hasOwn(section, key) && now[i] !== previous[i] && now[i] !== target[i]
  );
}

/** Salon addresses require a minimum city length when a street is supplied. */
export function salonAddressCityTooShort(
  section: AddressSection,
  current: StoredAddress,
  patch: Partial<StoredAddress>
): boolean {
  const street =
    'address_street' in patch ? patch.address_street : current.address_street;
  const city =
    'address_city' in patch ? patch.address_city : current.address_city;
  return (
    Object.keys(section).length > 0 &&
    Boolean(street?.trim()) &&
    (city?.trim().length ?? 0) < VALIDATION_LENGTHS.CITY_MIN
  );
}
