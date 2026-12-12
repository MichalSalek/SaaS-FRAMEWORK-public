import { describe, expect, it } from 'vitest';

import {
  computeNativeChallenge,
  isValidNativeChallenge,
  takeNativeChallenge,
  verifyNativeChallenge,
} from './native-oauth-pkce';

// RFC 7636 appendix B test vector.
const VERIFIER = 'dBjftJeZ4CVP-mB92K27uhbUJU1p1r_wW1gFWFOEjXk';
const CHALLENGE = 'E9Melhoa2OwvFrEMTJguCHaoeK1t8URWbuGJSstw-cM';

describe('computeNativeChallenge', () => {
  it('matches the RFC 7636 S256 vector', () => {
    expect(computeNativeChallenge(VERIFIER)).toBe(CHALLENGE);
  });
});

describe('isValidNativeChallenge', () => {
  it('accepts exactly 43 base64url chars', () => {
    expect(isValidNativeChallenge(CHALLENGE)).toBe(true);
    expect(isValidNativeChallenge(CHALLENGE.slice(1))).toBe(false);
    expect(isValidNativeChallenge(`${CHALLENGE}A`)).toBe(false);
    expect(isValidNativeChallenge(`${CHALLENGE.slice(1)}=`)).toBe(false);
    expect(isValidNativeChallenge(`${CHALLENGE.slice(1)}+`)).toBe(false);
    expect(isValidNativeChallenge(undefined)).toBe(false);
    expect(isValidNativeChallenge(['x'])).toBe(false);
  });
});

describe('verifyNativeChallenge', () => {
  it('accepts the matching verifier only', () => {
    expect(verifyNativeChallenge(VERIFIER, CHALLENGE)).toBe(true);
    expect(verifyNativeChallenge(`${VERIFIER.slice(1)}A`, CHALLENGE)).toBe(
      false
    );
  });

  it('rejects a missing, non-string or malformed verifier', () => {
    expect(verifyNativeChallenge(undefined, CHALLENGE)).toBe(false);
    expect(verifyNativeChallenge(42, CHALLENGE)).toBe(false);
    expect(verifyNativeChallenge('', CHALLENGE)).toBe(false);
    expect(verifyNativeChallenge('short', CHALLENGE)).toBe(false);
    expect(verifyNativeChallenge(`${VERIFIER}!`, CHALLENGE)).toBe(false);
    expect(verifyNativeChallenge('A'.repeat(129), CHALLENGE)).toBe(false);
  });

  it('never matches a stored challenge of the wrong length', () => {
    expect(verifyNativeChallenge(VERIFIER, '')).toBe(false);
    expect(verifyNativeChallenge(VERIFIER, CHALLENGE.slice(1))).toBe(false);
  });
});

describe('takeNativeChallenge', () => {
  it('strips the param from an absolute Location and returns it', () => {
    const { location, challenge } = takeNativeChallenge(
      `https://api.example.test/en/app?nativeAuth=1&nativeChallenge=${CHALLENGE}&role=stylist`
    );
    expect(challenge).toBe(CHALLENGE);
    expect(location).toBe(
      'https://api.example.test/en/app?nativeAuth=1&role=stylist'
    );
  });

  it('strips the param from a relative Location and keeps it relative', () => {
    const { location, challenge } = takeNativeChallenge(
      `/de/app?nativeChallenge=${CHALLENGE}&nativeAuth=1#top`
    );
    expect(challenge).toBe(CHALLENGE);
    expect(location).toBe('/de/app?nativeAuth=1#top');
  });

  it('leaves a Location without the param untouched', () => {
    const input = 'https://api.example.test/de/app?nativeAuth=1';
    expect(takeNativeChallenge(input)).toEqual({
      location: input,
      challenge: null,
    });
  });

  it('keeps an empty or malformed value as a binding (fail closed)', () => {
    expect(takeNativeChallenge('/app?nativeChallenge=').challenge).toBe('');
    expect(takeNativeChallenge('/app?nativeChallenge=%%%').challenge).not.toBe(
      null
    );
  });
});
