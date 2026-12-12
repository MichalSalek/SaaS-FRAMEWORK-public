import { beforeEach, describe, expect, it } from 'vitest';

import {
  base64UrlEncode,
  beginNativeOAuthChallenge,
  buildNativeOAuthChallengeQuery,
  clearNativeOAuthVerifier,
  computeNativeOAuthChallenge,
  generateNativeOAuthVerifier,
  readNativeOAuthVerifier,
} from './native-oauth-verifier';
import { STORAGE_KEYS } from '../client-device-storage/storage-keys.config';

// RFC 7636 appendix B test vector.
const RFC_VERIFIER = 'dBjftJeZ4CVP-mB92K27uhbUJU1p1r_wW1gFWFOEjXk';
const RFC_CHALLENGE = 'E9Melhoa2OwvFrEMTJguCHaoeK1t8URWbuGJSstw-cM';

beforeEach(() => {
  localStorage.clear();
  sessionStorage.clear();
});

describe('computeNativeOAuthChallenge', () => {
  it('matches the RFC 7636 S256 vector', async () => {
    expect(await computeNativeOAuthChallenge(RFC_VERIFIER)).toBe(RFC_CHALLENGE);
  });
});

describe('base64UrlEncode', () => {
  it('uses the URL alphabet and no padding', () => {
    expect(base64UrlEncode(new Uint8Array([0xfb, 0xff, 0xfe]))).toBe('-__-');
    expect(base64UrlEncode(new Uint8Array([1]))).toBe('AQ');
  });
});

describe('generateNativeOAuthVerifier', () => {
  it('is 43 base64url chars (32 random bytes) and differs per call', () => {
    const first = generateNativeOAuthVerifier();
    expect(first).toMatch(/^[A-Za-z0-9_-]{43}$/);
    expect(generateNativeOAuthVerifier()).not.toBe(first);
  });
});

describe('beginNativeOAuthChallenge', () => {
  it('stores the verifier in localStorage and returns the matching challenge', async () => {
    const challenge = await beginNativeOAuthChallenge();
    const stored = localStorage.getItem(STORAGE_KEYS.NATIVE_OAUTH_VERIFIER);
    expect(stored).toMatch(/^[A-Za-z0-9_-]{43}$/);
    expect(challenge).toMatch(/^[A-Za-z0-9_-]{43}$/);
    expect(await computeNativeOAuthChallenge(stored ?? '')).toBe(challenge);
    expect(readNativeOAuthVerifier()).toBe(stored);
  });

  it('a second start replaces the first verifier', async () => {
    await beginNativeOAuthChallenge();
    const first = readNativeOAuthVerifier();
    await beginNativeOAuthChallenge();
    expect(readNativeOAuthVerifier()).not.toBe(first);
  });
});

describe('read / clear', () => {
  it('reads null when nothing is stored or the value is malformed', () => {
    expect(readNativeOAuthVerifier()).toBeNull();
    localStorage.setItem(STORAGE_KEYS.NATIVE_OAUTH_VERIFIER, 'short');
    expect(readNativeOAuthVerifier()).toBeNull();
  });

  it('clear removes the entry', async () => {
    await beginNativeOAuthChallenge();
    clearNativeOAuthVerifier();
    expect(localStorage.getItem(STORAGE_KEYS.NATIVE_OAUTH_VERIFIER)).toBeNull();
  });
});

describe('buildNativeOAuthChallengeQuery', () => {
  it('adds code_challenge and the S256 method', () => {
    expect(buildNativeOAuthChallengeQuery(RFC_CHALLENGE)).toBe(
      `&code_challenge=${RFC_CHALLENGE}&code_challenge_method=S256`
    );
  });
});
