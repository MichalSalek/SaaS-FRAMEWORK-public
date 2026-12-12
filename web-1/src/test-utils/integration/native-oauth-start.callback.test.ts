/**
 * Unit coverage for resolveNativeCallbackURL (D6 locale-prefixed app paths) and for the PKCE
 * gate of the start endpoint (SHA-256 code_challenge). Auth / Better Auth init is stubbed so the
 * handler module can load in Vitest.
 */

import { beforeEach, describe, expect, it, vi } from 'vitest';
import { createMocks } from 'node-mocks-http';
import type { NextApiRequest, NextApiResponse } from 'next';

const h = vi.hoisted(() => ({
  signInSocial: vi.fn(),
}));

vi.mock('@app/auth/better-auth/better-auth.config', () => ({
  auth: { api: { signInSocial: h.signInSocial } },
}));

vi.mock('@app/debugger/error-handler', () => ({
  reportIssueBackend: vi.fn(),
}));

vi.mock('@app/environment/environment.config', async importOriginal => {
  const original = await importOriginal<Record<string, unknown>>();
  return {
    ...original,
    ENV_VARS: {
      ...(original.ENV_VARS as Record<string, unknown>),
      NATIVE_DEEPLINK_ENABLED: true,
    },
  };
});

import nativeOauthStart, {
  resolveNativeCallbackURL,
  resolveNativeErrorFrom,
  withNativeChallenge,
} from '../../pages/api/auth/native-oauth-start/[provider]';
import { ROUTES_FRONT_APP } from '@kernel/domain/routing/routing.config';

const FALLBACK = `${ROUTES_FRONT_APP.APP}?nativeAuth=1`;

describe('resolveNativeCallbackURL', () => {
  it('/en/app → /en/app?nativeAuth=1', () => {
    expect(resolveNativeCallbackURL('/en/app')).toBe('/en/app?nativeAuth=1');
  });

  it('/de/app/onboarding?role=stylist keeps role + marker', () => {
    const raw = resolveNativeCallbackURL('/de/app/onboarding?role=stylist');
    const parsed = new URL(raw, 'https://native.invalid');
    expect(parsed.pathname).toBe('/de/app/onboarding');
    expect(parsed.searchParams.get('role')).toBe('stylist');
    expect(parsed.searchParams.get('nativeAuth')).toBe('1');
  });

  it('/apple → fallback /app?nativeAuth=1', () => {
    expect(resolveNativeCallbackURL('/apple')).toBe(FALLBACK);
  });

  it('//evil and absolute URLs → fallback', () => {
    expect(resolveNativeCallbackURL('//evil')).toBe(FALLBACK);
    expect(resolveNativeCallbackURL('https://evil.example/app')).toBe(FALLBACK);
  });

  it('/fr/app (unknown locale) → fallback', () => {
    expect(resolveNativeCallbackURL('/fr/app')).toBe(FALLBACK);
  });
});

describe('resolveNativeErrorFrom (WS1: a failed native sign-in keeps the target)', () => {
  it('drops only the native marker', () => {
    expect(
      resolveNativeErrorFrom(
        resolveNativeCallbackURL('/en/app/user/support/abc?x=1')
      )
    ).toBe('/en/app/user/support/abc?x=1');
    expect(resolveNativeErrorFrom(resolveNativeCallbackURL('//evil'))).toBe(
      ROUTES_FRONT_APP.APP
    );
  });
});

// RFC 7636 appendix B: verifier dBjftJeZ4CVP-mB92K27uhbUJU1p1r_wW1gFWFOEjXk.
const CHALLENGE = 'E9Melhoa2OwvFrEMTJguCHaoeK1t8URWbuGJSstw-cM';
const PROVIDER_URL = 'https://accounts.example.test/authorize?state=s';

describe('withNativeChallenge', () => {
  it('adds the challenge next to the native marker and keeps the path', () => {
    const url = new URL(
      withNativeChallenge(resolveNativeCallbackURL('/de/app?x=1'), CHALLENGE),
      'https://native.invalid'
    );
    expect(url.pathname).toBe('/de/app');
    expect(url.searchParams.get('x')).toBe('1');
    expect(url.searchParams.get('nativeAuth')).toBe('1');
    expect(url.searchParams.get('nativeChallenge')).toBe(CHALLENGE);
  });

  it('resolveNativeCallbackURL drops a caller-supplied challenge', () => {
    expect(resolveNativeCallbackURL('/app?nativeChallenge=evil')).toBe(
      '/app?nativeAuth=1'
    );
  });
});

describe('native-oauth-start PKCE gate', () => {
  beforeEach(() => {
    h.signInSocial.mockReset();
    h.signInSocial.mockResolvedValue({
      json: async () => ({ url: PROVIDER_URL }),
      headers: { getSetCookie: () => ['state=1; Path=/'] },
    });
  });

  const start = async (query: Record<string, string | string[]>) => {
    const { req, res } = createMocks<NextApiRequest, NextApiResponse>({
      method: 'GET',
      url: '/api/auth/native-oauth-start/google',
      query: { provider: 'google', callbackURL: '/en/app', ...query },
    });
    await nativeOauthStart(req, res);
    return res;
  };

  it('302s to the provider and embeds a valid challenge in the stored callbackURL only', async () => {
    const res = await start({
      code_challenge: CHALLENGE,
      code_challenge_method: 'S256',
    });
    expect(res._getStatusCode()).toBe(302);
    expect(res._getRedirectUrl()).toBe(PROVIDER_URL);
    const body = h.signInSocial.mock.calls[0]?.[0].body;
    const callback = new URL(body.callbackURL, 'https://native.invalid');
    expect(callback.pathname).toBe('/en/app');
    expect(callback.searchParams.get('nativeAuth')).toBe('1');
    expect(callback.searchParams.get('nativeChallenge')).toBe(CHALLENGE);
    expect(body.errorCallbackURL).not.toContain('nativeChallenge');
    expect(body.errorCallbackURL).not.toContain(CHALLENGE);
  });

  it('overrides a challenge smuggled into callbackURL with the validated one', async () => {
    await start({
      callbackURL: '/en/app?nativeChallenge=evil',
      code_challenge: CHALLENGE,
      code_challenge_method: 'S256',
    });
    const body = h.signInSocial.mock.calls[0]?.[0].body;
    const callback = new URL(body.callbackURL, 'https://native.invalid');
    expect(callback.searchParams.getAll('nativeChallenge')).toEqual([
      CHALLENGE,
    ]);
  });

  it.each([
    ['missing challenge', { code_challenge_method: 'S256' }],
    ['missing method', { code_challenge: CHALLENGE }],
    [
      'plain method',
      { code_challenge: CHALLENGE, code_challenge_method: 'plain' },
    ],
    [
      'lowercase method',
      { code_challenge: CHALLENGE, code_challenge_method: 's256' },
    ],
    [
      'challenge too short',
      { code_challenge: CHALLENGE.slice(1), code_challenge_method: 'S256' },
    ],
    [
      'challenge too long',
      { code_challenge: `${CHALLENGE}A`, code_challenge_method: 'S256' },
    ],
    [
      'challenge with a non base64url char',
      {
        code_challenge: `${CHALLENGE.slice(1)}+`,
        code_challenge_method: 'S256',
      },
    ],
    [
      'repeated challenge',
      {
        code_challenge: [CHALLENGE, CHALLENGE],
        code_challenge_method: 'S256',
      },
    ],
    ['nothing at all', {}],
  ])('%s → opaque 404, no Better Auth call', async (_name, query) => {
    const res = await start(query);
    expect(res._getStatusCode()).toBe(404);
    expect(res._getRedirectUrl()).toBe('');
    expect(h.signInSocial).not.toHaveBeenCalled();
  });
});
